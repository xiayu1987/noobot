/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isFunction } from "@noobot/shared/value";
import { createSessionReaderLifecycle } from "@noobot/session-protocol/session-reader";
import {
  requireMessageDiagnosticPageRequest,
  requirePreparedSessionCommitRequest,
} from "@noobot/session-protocol/session-changes";
import { partitionSnapshotFailure } from "@noobot/session-protocol/partition-journal";
import { withStorageCleanup } from "@noobot/storage-engine/durable-file";
import { releaseUnclaimedJournalSnapshot } from "./session-snapshot-store.js";
import { PartitionSessionMessages } from "./partition-session-messages.js";
import { PartitionSessionStateReader } from "./partition-session-state-reader.js";
import { PartitionMessageRange } from "./partition-message-range.js";
import { PartitionContextReader } from "./partition-context-reader.js";
import { exportPartitionSession } from "./partition-session-export.js";
import {
  readPartitionExecutionSource,
  readPartitionTurnStatePage,
} from "./partition-session-source.js";
import { readPartitionDisplayProjection } from "./partition-display-projection.js";
import { readPartitionSessionAutoTitle } from "./partition-session-title.js";

async function createPartitionSessionReader(
  { journal, userId, sessionDir, sessionId, parentSessionId },
  snapshot,
  release,
) {
  const taskScope = userId === undefined ? null : { userId, sessionDir, sessionId };
  const messages = new PartitionSessionMessages(journal, { sessionId, parentSessionId });
  const state = new PartitionSessionStateReader(journal, { sessionId, parentSessionId });
  const ranges = new PartitionMessageRange(journal, { sessionId, parentSessionId });
  const context = new PartitionContextReader(journal, { sessionId, parentSessionId });
  await messages.assertSnapshotScope({ snapshot });
  const readMessageDiagnosticPage = (options) => {
    requireMessageDiagnosticPageRequest(options);
    return messages.readMessageDiagnosticPage({
      ...options,
      snapshot,
      limit: Math.min(options.limit, snapshot.limits.pageRecords),
    });
  };
  return createSessionReaderLifecycle({
    generation: snapshot.sequence,
    methods: {
      exportSession: () =>
        exportPartitionSession({
          taskScope,
          journal,
          snapshot,
          scope: { sessionId, parentSessionId },
          messages,
          state,
          ranges,
        }),
      prepareRequest: (command) => messages.prepareRequest(snapshot, command),
      readMetadata: async ({ includeAutoTitle = false } = {}) => {
        const facts = await messages.readMetadata({ snapshot });
        if (!includeAutoTitle) return facts;
        const autoTitle = await readPartitionSessionAutoTitle({
          journal,
          snapshot,
          scope: { sessionId, parentSessionId },
        });
        return autoTitle ? { ...facts, autoTitle } : facts;
      },
      readListProjection: () => messages.readListProjection({ snapshot }),
      readDisplaySourceCounts: () => messages.readDisplaySourceCounts({ snapshot }),
      readDisplayResources: (request) => messages.readDisplayResources({ snapshot, request }),
      hasDisplayAttachment: (identity) => messages.hasDisplayAttachment({ snapshot, identity }),
      readDisplayPage: (selection, responseBudget) =>
        messages.readDisplayPage({ snapshot, selection, responseBudget }),
      readDisplayNavigationPosition: (turnScopeId) =>
        messages.readDisplayNavigationPosition({ snapshot, turnScopeId }),
      readDisplayPresentations: (turnScopeIds) =>
        messages.readDisplayPresentations({ snapshot, turnScopeIds }),
      readDisplayProjection: ({ includeThinkingTimeline } = {}) =>
        readPartitionDisplayProjection({
          taskScope,
          journal,
          snapshot,
          scope: { sessionId, parentSessionId },
          messages,
          ranges,
          includeThinkingTimeline,
        }),
      readContextSource: (options) => context.readContextSource(snapshot, options),
      readScopedMetadata: () => state.readScopedMetadata(snapshot),
      readLifecycleHead: () => state.readLifecycleHead(snapshot),
      readExecutionSource: ({ executionLocations } = {}) =>
        readPartitionExecutionSource({
          journal,
          snapshot,
          scope: { sessionId, parentSessionId },
          executionLocations,
        }),
      readLifecycleSource: (options) => state.readLifecycleSource(snapshot, options),
      readTurnStatePage: (turnScopeIds) =>
        readPartitionTurnStatePage({
          journal,
          snapshot,
          scope: { sessionId, parentSessionId },
          turnScopeIds,
        }),
      readTurnState: (turnScopeId) => state.readTurnState(snapshot, turnScopeId),
      readTurnDescriptor: (turnScopeId) => state.readTurnDescriptor(snapshot, turnScopeId),
      readCommand: (commandId) => state.readCommand(snapshot, commandId),
      readMutationProjection: (commandId) => state.readMutationProjection(snapshot, commandId),
      readDialog: (dialogProcessId) => state.readDialog(snapshot, dialogProcessId),
      readDialogTurnPage: (options) => state.readDialogTurnPage(snapshot, options),
      readMessageEntry: (options) => messages.readMessageEntry({ ...options, snapshot }),
      readMessages: (options) => messages.readMessages({ ...options, snapshot }),
      readMessagePage: (options) => ranges.readPage(snapshot, options),
      readDisplaySourcePage: (options) => ranges.readDisplaySourcePage(snapshot, options),
      readMessageTailPage: (options) => ranges.readTailPage(snapshot, options),
      readTurnWithFirstMessage: (turnScopeId, maxBytes) =>
        messages.readTurnWithFirstMessage({ snapshot, turnScopeId, maxBytes }),
      readSessionMessageOrderPage: (options) =>
        messages.readSessionMessageOrderPage({ ...options, snapshot }),
      readMessageSuffixPage: (options) => messages.readMessageSuffixPage({ ...options, snapshot }),
      readTurnPage: (options) => messages.readMaterializedTurnPage({ ...options, snapshot }),
      readScopedTurnMessagePage: (options) =>
        messages.readScopedTurnMessagePage({ ...options, snapshot }),
      readDisplayArtifactPage: (options) =>
        messages.readDisplayArtifactPage({ ...options, snapshot }),
      readThinkingDetailPage: (options) =>
        messages.readThinkingDetailPage({ ...options, snapshot }),
      readTurnMessageEntryPage: (options) => messages.readTurnPage({ ...options, snapshot }),
      readContentPage: (options) => messages.readContentPage({ ...options, snapshot }),
      readMessageContentPage: (options) =>
        messages.readMessageContentPage({ ...options, snapshot }),
      readAttachmentBindingTarget: (options) =>
        messages.readAttachmentBindingTarget({ ...options, snapshot }),
      readPluginArtifact: (identity) => messages.readPluginArtifact({ ...identity, snapshot }),
      readArtifactDirectoryEntry: (key) => messages.readArtifactDirectoryEntry({ key, snapshot }),
      readSessionArtifactPage: (selection, responseBudget) =>
        messages.readSessionArtifactPage({ snapshot, selection, responseBudget }),
      readOutboxPage: (options) => messages.readOutboxPage({ ...options, snapshot }),
      readTaskCalls: (tasks) => messages.readTaskCalls({ snapshot, tasks }),
      readOutboxEvent: (eventId) => messages.readOutboxEvent({ snapshot, eventId }),
      readEventSequence: (domain, scopeId) => state.readEventSequence(snapshot, domain, scopeId),
      readMessageDiagnosticPage,
      readTurnMessageDiagnosticPage: readMessageDiagnosticPage,
      readCheckpoint: (turnScopeId, checkpointId) =>
        messages.readCheckpoint({ snapshot, turnScopeId, checkpointId }),
      readCheckpointState: (turnScopeId) => messages.readCheckpointState({ snapshot, turnScopeId }),
      readCheckpointPage: (options) => messages.readCheckpointPage({ ...options, snapshot }),
      readTurnTiming: (turnScopeId) => messages.readTurnTiming({ snapshot, turnScopeId }),
    },
    release,
  });
}

export function withPartitionSessionRead(options, run) {
  if (!isFunction(run)) throw new TypeError("Session read requires a callback");
  const { journal } = options;
  return journal.withPublicationSnapshot((snapshot) =>
    journal.withRecordReader(snapshot, async () => {
      await using reader = await createPartitionSessionReader(options, snapshot, async () => {});
      return await run(reader);
    }),
  );
}

export async function openPartitionSessionReader(options) {
  const { journal } = options;
  let snapshot;
  const release = async (operation) => {
    try {
      await operation(snapshot);
    } catch (cause) {
      throw partitionSnapshotFailure("release", cause, snapshot);
    }
  };
  try {
    snapshot = await journal.snapshot();
    return await createPartitionSessionReader(options, snapshot, ({ scopeExit }) =>
      release((retained) =>
        scopeExit
          ? releaseUnclaimedJournalSnapshot(journal, retained)
          : journal.releaseSnapshot(retained),
      ),
    );
  } catch (cause) {
    if (cause.code === "SESSION_SNAPSHOT_UNCERTAIN") snapshot = cause.snapshot;
    return withStorageCleanup(
      async () => {
        throw cause;
      },
      async () => {
        if (snapshot)
          await release((retained) => releaseUnclaimedJournalSnapshot(journal, retained));
      },
    );
  }
}

export async function withPartitionSessionReader(
  { journal, userId, sessionDir, sessionId, parentSessionId },
  run,
) {
  if (!isFunction(run)) throw new TypeError("Scoped reader requires a callback");
  const options = { journal, userId, sessionDir, sessionId, parentSessionId };
  return journal.usingSnapshot((snapshot) =>
    journal.withRecordReader(snapshot, async () => {
      await using reader = await createPartitionSessionReader(options, snapshot, async () => {});
      const messages = new PartitionSessionMessages(journal, options);
      await using transaction = createSessionReaderLifecycle({
        generation: reader.generation,
        methods: {
          commitChanges: (request) => messages.commit(requirePreparedSessionCommitRequest(request)),
          readCurrent: async (read) => {
            if (!isFunction(read)) throw new TypeError("Current reader requires a callback");
            return await withPartitionSessionReader(options, (current) => read(current));
          },
        },
        release: async () => {},
      });
      return await run(reader, transaction.commitChanges, transaction.readCurrent);
    }),
  );
}
