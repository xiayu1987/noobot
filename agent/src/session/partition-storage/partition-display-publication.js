/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  createSessionDisplayStats,
  describeSessionDisplayMessageRow,
  emptySessionDisplayOrderPage,
  emptySessionDisplayRowCounts,
  emptySessionDisplaySourceCounts,
  encodeSessionDisplayOrderKey,
  readSessionDisplayPage,
  readSessionDisplayPublicationWindow,
  requireSessionDisplayOrderRank,
  requireSessionDisplayStats,
  sessionDisplayNavigationCursors,
  sessionDisplayDependencyDirectory,
  resolveSessionDisplayAssistant,
  sessionDisplayRowOrderKey,
  stageSessionDisplayPublication,
} from "@noobot/session-protocol/session-reader";
import { projectTurnMessage } from "@noobot/session-protocol";
import { partitionJournalError } from "@noobot/session-protocol/partition-journal";
import { messageReadJsonBytes } from "@noobot/session-protocol/message-read-budget";
import {
  readPartitionLifecycleHeader,
  readPartitionTurnState,
} from "@noobot/session-protocol/partition-session-state";
import { countDisplayRowAttachments } from "../session-summary-builders/display-summary-stats.js";
import { requireRetainedJournalSnapshotId } from "./session-snapshot-store.js";
import { PARTITION_MESSAGE_COLLECTIONS } from "@noobot/session-protocol/partition-session-messages";
import { checkMessage, readOwnedTurn, readTurnPosition } from "./partition-message-reader.js";
import { buildLifecycleTurnPresentations } from "../session-summary-builders/turn-artifact-projection.js";
import { bindDisplayThinking, projectDisplayThinkingFacets } from "./partition-display-thinking.js";
import { readPartitionMessagePreview } from "./partition-message-content.js";

const collection = "metadata";
const statisticsKey = "display:statistics";
const orderKey = (prefix) => `display:order:${prefix}`;
const rowKey = (key) => `display:row:${key}`;

export async function readPartitionDisplayNavigationPosition(
  read,
  { journal, snapshot, parentSessionId },
  turnScopeId,
) {
  const scope = {
    sessionId: snapshot.sessionId,
    parentSessionId,
    snapshotId: requireRetainedJournalSnapshotId(journal, snapshot),
    generation: snapshot.sequence,
  };
  const identity = {
    snapshot,
    scope,
    generation: scope.generation,
    turnScopeId,
  };
  const get = async (key) => (await read({ collection, keys: [key] })).get(key)?.value ?? null;
  const firstOrdinals = await Promise.all(
    ["user", "assistants"].map((kind) =>
      sessionDisplayDependencyDirectory({ get }, turnScopeId, kind).first(),
    ),
  );
  const ordinals = firstOrdinals.filter((ordinal) => ordinal !== null);
  let order;
  if (ordinals.length > 0) {
    const owner = await readOwnedTurn(read, turnScopeId);
    if (owner === null)
      throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Missing display navigation owner");
    const { sessionOrdinal } = await readTurnPosition(
      read,
      { ...identity, dialogProcessId: owner.dialogProcessId },
      Math.min(...ordinals),
    );
    order = [0, sessionOrdinal, 0];
  } else {
    order = await readPartitionDisplayPresentationOrder(read, identity, turnScopeId);
    if (order === null) return null;
  }
  const { displayMessageCount: count } = await readPartitionDisplayStatistics(read);
  const rank = await requireSessionDisplayOrderRank((prefix) => get(orderKey(prefix)), {
    count,
    key: encodeSessionDisplayOrderKey(order),
  });
  return sessionDisplayNavigationCursors(scope, { rank, count });
}

export async function readPartitionDisplayPresentationOrder(read, identity, turnScopeId) {
  const header = await readPartitionLifecycleHeader(read);
  const state = await readPartitionTurnState(read, turnScopeId, header, (record, messageUid) =>
    checkMessage(record, { ...identity, messageUid, indexed: true }),
  );
  if (state === null) return null;
  const get = async (key) => (await read({ collection, keys: [key] })).get(key)?.value ?? null;
  const directory = (kind, id) => sessionDisplayDependencyDirectory({ get }, turnScopeId, kind, id);
  const first = await directory("assistant", state.presentationMessageId).first();
  const source = async (ordinal) => {
    if (ordinal === null) return null;
    return await readTurnPosition(
      read,
      { ...identity, turnScopeId, dialogProcessId: state.dialogProcessId },
      ordinal,
    );
  };
  const firstRecord = await source(first);
  let lastUser = null;
  if (firstRecord === null) {
    for await (const ordinal of directory("user").ordinals()) {
      lastUser = await source(ordinal);
      break;
    }
  }
  const [lifecycle = null] = buildLifecycleTurnPresentations({
    activeTurnScopeId: header.activeTurnScopeId === turnScopeId ? turnScopeId : "",
    turns: { [turnScopeId]: state },
  });
  const entry = resolveSessionDisplayAssistant({
    firstSource: firstRecord?.message ?? null,
    latestSource: firstRecord?.message ?? null,
    canonicalSource: null,
    lifecycle,
    lastUser: lastUser?.message ?? null,
  });
  if (entry === null) return null;
  return sessionDisplayRowOrderKey(entry, {
    sourceOrdinal: (message) =>
      message === firstRecord?.message ? firstRecord.sessionOrdinal : lastUser.sessionOrdinal,
  });
}

export async function readPartitionDisplayPresentations(read, context, turnScopeIds) {
  if (!Array.isArray(turnScopeIds) || new Set(turnScopeIds).size !== turnScopeIds.length)
    throw new TypeError("Display presentation lookup requires unique turn IDs");
  const { snapshot, parentSessionId } = context;
  const identity = {
    snapshot,
    scope: { sessionId: snapshot.sessionId, parentSessionId },
    generation: snapshot.sequence,
  };
  const rows = [];
  const rowSource = bindPartitionDisplayRowSource(read, context);
  for (const turnScopeId of turnScopeIds) {
    const order = await readPartitionDisplayPresentationOrder(read, identity, turnScopeId);
    if (order === null) continue;
    const key = rowKey(encodeSessionDisplayOrderKey(order));
    const row = (await read({ collection, keys: [key] })).get(key)?.value;
    if (!row)
      throw partitionJournalError(
        "SESSION_STORAGE_CORRUPT",
        "Missing indexed display presentation",
      );
    const descriptor = await describePartitionDisplayRow(rowSource, row);
    const message = await descriptor.read();
    if (message.role !== "assistant" || message.turnScopeId !== turnScopeId)
      throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Display presentation owner mismatch");
    rows.push({ order, message });
  }
  return rows;
}

export function seedPartitionDisplayPublication() {
  const statistics = createSessionDisplayStats({
    messageCount: 0,
    ...emptySessionDisplaySourceCounts(),
    ...emptySessionDisplayRowCounts(),
    displayToolLogCount: 0,
    unassignedToolArtifactCount: 0,
    conflictedToolArtifactCount: 0,
  });
  return [
    { collection, key: statisticsKey, owner: null, value: statistics },
    { collection, key: orderKey(""), owner: null, value: emptySessionDisplayOrderPage() },
  ];
}

export async function readPartitionDisplayStatistics(read) {
  const entry = (await read({ collection, keys: [statisticsKey] })).get(statisticsKey);
  try {
    return requireSessionDisplayStats(entry?.value);
  } catch (cause) {
    throw Object.assign(partitionJournalError("SESSION_STORAGE_CORRUPT", cause.message), { cause });
  }
}

export function stagePartitionDisplayPublication(
  plan,
  { changes, sourceStatistics, artifactAttachmentDelta },
) {
  return stageSessionDisplayPublication(
    {
      getStatistics: () => plan.get(collection, statisticsKey),
      setStatistics: (value) => plan.set(collection, statisticsKey, value),
      hasAnyRows: (keys) => plan.hasAny(collection, keys.map(rowKey)),
      getRow: (key) => plan.get(collection, rowKey(key)),
      setRow: (key, value) => plan.set(collection, rowKey(key), value),
      removeRow: (key) => plan.remove(collection, rowKey(key)),
      order: {
        get: (prefix) => plan.get(collection, orderKey(prefix)),
        set: (prefix, value) => plan.set(collection, orderKey(prefix), value),
        remove: (prefix) => plan.remove(collection, orderKey(prefix)),
      },
    },
    {
      changes,
      sourceStatistics,
      countAttachments: countDisplayRowAttachments,
      artifactAttachmentDelta,
    },
  );
}

function bindDisplayTurnState(read, identity) {
  let header;
  const states = new Map();
  return (turnScopeId) => {
    if (!states.has(turnScopeId)) {
      header ??= readPartitionLifecycleHeader(read);
      states.set(
        turnScopeId,
        header.then((value) =>
          readPartitionTurnState(read, turnScopeId, value, (record, messageUid) =>
            checkMessage(record, { ...identity, messageUid, indexed: true }),
          ),
        ),
      );
    }
    return states.get(turnScopeId);
  };
}

async function describePartitionDisplayRow(
  { read, identity, readTurnState, readThinkingFacets },
  row,
) {
  if (row.turnPlaceholder === true) {
    const message = {
      ...row,
      sessionId: identity.scope.sessionId,
      ...(row.role === "assistant" ? await readThinkingFacets(row.turnScopeId) : {}),
    };
    return { jsonBytes: messageReadJsonBytes(message), read: () => message };
  }
  const { messageUid, sessionOrdinal } = row;
  const stored = (
    await read({ collection: PARTITION_MESSAGE_COLLECTIONS.messages, keys: [messageUid] })
  ).get(messageUid);
  const record = checkMessage(stored?.value, {
    ...identity,
    messageUid,
    indexed: true,
  });
  if (record.sessionOrdinal !== sessionOrdinal)
    throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Display message position mismatch");
  const { message } = record;
  const { content: contentPreview } = await readPartitionMessagePreview(read, record);
  return describeSessionDisplayMessageRow(row, {
    message:
      message.role === "assistant"
        ? projectTurnMessage(message, await readTurnState(message.turnScopeId))
        : message,
    ...(message.role === "assistant" ? await readThinkingFacets(message.turnScopeId) : {}),
    contentPreview,
    contentReference: record.contentVersion,
    contentBytes: record.contentBytes,
  });
}

function bindPartitionDisplayRowSource(
  read,
  { journal, snapshot, parentSessionId, aggregateVersion },
) {
  const scope = {
    sessionId: snapshot.sessionId,
    parentSessionId,
    snapshotId: requireRetainedJournalSnapshotId(journal, snapshot),
    generation: snapshot.sequence,
    aggregateVersion,
  };
  const get = async (key) => (await read({ collection, keys: [key] })).get(key)?.value ?? null;
  const identity = { snapshot, scope, generation: scope.generation };
  const readTurnState = bindDisplayTurnState(read, identity);
  const readThinking = bindDisplayThinking(journal, scope, snapshot);
  const thinkingDetails = new Map();
  const readThinkingFacets = (turnScopeId) => {
    if (!thinkingDetails.has(turnScopeId)) {
      const timeline = sessionDisplayDependencyDirectory({ get }, turnScopeId, "timeline");
      thinkingDetails.set(
        turnScopeId,
        Promise.all([timeline.first(), readThinking(turnScopeId)]).then(([ordinal, thinking]) =>
          projectDisplayThinkingFacets(ordinal !== null, thinking),
        ),
      );
    }
    return thinkingDetails.get(turnScopeId);
  };
  return { read, identity, readTurnState, readThinkingFacets };
}

export function readPartitionDisplayPublicationPage(
  read,
  context,
  selection,
  { measurePage, projectMessages } = {},
) {
  const rowSource = bindPartitionDisplayRowSource(read, context);
  const { scope } = rowSource.identity;
  const get = async (key) => (await read({ collection, keys: [key] })).get(key)?.value ?? null;
  let statistics;
  return readSessionDisplayPage(scope, selection, {
    measurePage,
    async readStatistics(retained) {
      statistics = await readPartitionDisplayStatistics(read);
      return { ...retained, stats: statistics };
    },
    async readWindow(retained, bounds) {
      const { messages } = await readSessionDisplayPublicationWindow(
        {
          getStatistics: () => statistics,
          getRow: (key) => get(rowKey(key)),
          async describeRow(row) {
            const descriptor = await describePartitionDisplayRow(rowSource, row);
            if (!projectMessages || !row.attachments?.length) return descriptor;
            const [message] = await projectMessages([await descriptor.read()]);
            return { jsonBytes: messageReadJsonBytes(message), read: () => message };
          },
          order: { get: (prefix) => get(orderKey(prefix)) },
        },
        bounds,
      );
      return { ...retained, after: bounds.after, messages };
    },
  });
}
