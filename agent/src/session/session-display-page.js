/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  SESSION_DISPLAY_SNAPSHOT_SCOPE,
  sessionDisplayContinuationHandle,
  requireRetainedSessionDisplayPageRequest,
  requireRetainedSessionDisplayPageResponse,
  requireSessionDisplayPageRelease,
  requireSessionDisplayResourceRequest,
  requireSessionDisplayResourceResponse,
} from "@noobot/session-protocol/session-reader";
import {
  requireRetainedDisplayArtifactPageRelease,
  requireRetainedDisplayArtifactPageRequest,
  requireRetainedDisplayArtifactPageResponse,
  requireSessionPageReleaseResult,
  messageReadJsonBytes,
} from "@noobot/session-protocol/message-read-budget";
import {
  requireSessionDetailStartRequest,
  requireSessionDetailStartResponse,
  resolveSessionDetailNavigationTurn,
  sessionDetailTurnNotFound,
} from "@noobot/session-protocol/session-detail";
import { TURN_RECOVERY_ACTION } from "@noobot/session-protocol/turn-lifecycle";
import {
  requireRetainedSessionArtifactPageRequest,
  requireRetainedSessionArtifactPageResponse,
  requireRetainedSessionArtifactPageRelease,
} from "@noobot/session-protocol/session-artifact-events";
import { resolveSessionTitle } from "@noobot/session-protocol";
import { createSessionTurnLifecycleSnapshot } from "./session-turn-read-model.js";

export async function readRetainedSessionDisplayResources({ pageSnapshots, identity, request }) {
  requireSessionDisplayResourceRequest(request);
  const result = await pageSnapshots.borrow({
    identity: snapshotIdentity(identity, request.sessionId),
    snapshotScope: SESSION_DISPLAY_SNAPSHOT_SCOPE,
    snapshotCursor: request.snapshotCursor,
    cursor: null,
    read: async (reader) => ({
      resources: await reader.readDisplayResources(request),
      nextCursor: null,
    }),
    validate: (page) => requireSessionDisplayResourceResponse(page.resources, request),
  });
  return result.resources;
}

function snapshotIdentity(identity, sessionId) {
  return [...identity, "display", sessionId];
}

function sessionArtifactIdentity(identity, sessionId) {
  return [...identity, "session-artifacts", sessionId];
}

export function readRetainedSessionArtifactPage({
  pageSnapshots,
  identity,
  open,
  request,
  readFileMetadata,
}) {
  const { sessionId, cursor, ...selection } = requireRetainedSessionArtifactPageRequest(request);
  return pageSnapshots.read({
    identity: sessionArtifactIdentity(identity, sessionId),
    cursor,
    open,
    read: (reader, storageCursor, encodeCursor) =>
      reader.readSessionArtifactPage(
        { ...selection, cursor: storageCursor },
        {
          readFileMetadata,
          measurePage: (page) =>
            messageReadJsonBytes({ ...page, nextCursor: encodeCursor(page.nextCursor) }),
        },
      ),
    validate: (page) => requireRetainedSessionArtifactPageResponse(page, request),
  });
}

export function releaseRetainedSessionArtifactPage({ pageSnapshots, identity, request }) {
  const { sessionId, cursor } = requireRetainedSessionArtifactPageRelease(request);
  return pageSnapshots.releaseCursor({
    identity: sessionArtifactIdentity(identity, sessionId),
    cursor,
  });
}

export async function readRetainedSessionDisplayPage({
  pageSnapshots,
  identity,
  open,
  request,
  projectMessages,
}) {
  const { sessionId, direction, cursor, limit, maxBytes } =
    requireRetainedSessionDisplayPageRequest(request);
  const snapshotCursor = sessionDisplayContinuationHandle(cursor);
  const selection = {
    identity: snapshotIdentity(identity, sessionId),
    snapshotScope: SESSION_DISPLAY_SNAPSHOT_SCOPE,
    snapshotCursor,
    cursor,
    open,
    read: (reader, storageCursor, encodeCursor, snapshotCursor) =>
      reader.readDisplayPage(
        { direction, cursor: storageCursor, limit, maxBytes },
        {
          projectMessages,
          measurePage: (page) =>
            messageReadJsonBytes({
              ...page,
              nextCursor: encodeCursor(page.nextCursor),
              snapshotCursor,
            }),
        },
      ),
    validate: (page) => requireRetainedSessionDisplayPageResponse(page, request),
  };
  return snapshotCursor === null ? pageSnapshots.read(selection) : pageSnapshots.borrow(selection);
}

export function readRetainedSessionDetailStart({
  pageSnapshots,
  identity,
  open,
  request,
  projectMessages,
}) {
  const {
    page: selection,
    lifecycle,
    navigationTurnScopeId,
  } = requireSessionDetailStartRequest(request);
  return pageSnapshots.read({
    identity: snapshotIdentity(identity, selection.sessionId),
    snapshotScope: SESSION_DISPLAY_SNAPSHOT_SCOPE,
    cursor: null,
    open,
    async read(reader, storageCursor, encodeCursor, snapshotCursor) {
      if (storageCursor !== null) throw new TypeError("Detail start requires a new snapshot");
      const source = await reader.readLifecycleSource(lifecycle);
      const { activeTurnScopeId } = source.turnLifecycle;
      const target = resolveSessionDetailNavigationTurn(navigationTurnScopeId, activeTurnScopeId);
      let cursor = null;
      let navigation;
      if (target !== undefined) {
        const position = await reader.readDisplayNavigationPosition(target);
        if (position === null) throw sessionDetailTurnNotFound(target);
        ({ cursor } = position);
        navigation = { rank: cursor?.after ?? 0, olderCursor: encodeCursor(position.olderCursor) };
      }
      const metadata = await reader.readMetadata({ includeAutoTitle: true });
      const turnScopeIds = new Set(lifecycle.reconcileTurnScopeIds);
      if (activeTurnScopeId !== "") turnScopeIds.add(activeTurnScopeId);
      const presentations = await reader.readDisplayPresentations([...turnScopeIds]);
      const messages = presentations.map(({ message }) => message);
      const detail = {
        ...(navigation === undefined ? {} : { navigation }),
        replayPresentations: projectMessages ? await projectMessages(messages) : messages,
        caller: metadata.caller,
        createdAt: metadata.createdAt,
        updatedAt: metadata.updatedAt,
        title: resolveSessionTitle(metadata),
        turnTimings: source.turnTimings,
        turnLifecycleSnapshot: createSessionTurnLifecycleSnapshot({
          session: source,
          messageTurnScopeIds: source.messageTurnScopeIds,
          commandId: `session-summary:${source.sessionId}:${source.turnLifecycle.sequence}`,
          knownSequence: 0,
          terminalLimit: lifecycle.terminalLimit,
          recovery: TURN_RECOVERY_ACTION.NONE,
          generatedAt: metadata.updatedAt,
        }),
      };
      const page = await reader.readDisplayPage(
        {
          cursor,
          direction: navigation === undefined ? "backward" : "forward",
          limit: selection.limit,
          maxBytes: selection.maxBytes,
        },
        {
          projectMessages,
          measurePage: (page) =>
            messageReadJsonBytes({
              ...page,
              ...detail,
              snapshotCursor,
              nextCursor: encodeCursor(page.nextCursor),
            }),
        },
      );
      if (
        metadata.sessionId !== page.sessionId ||
        metadata.parentSessionId !== page.parentSessionId ||
        source.sessionId !== page.sessionId ||
        metadata.aggregateVersion !== page.aggregateVersion ||
        source.aggregateVersion !== page.aggregateVersion ||
        source.generation !== page.generation ||
        reader.generation !== page.generation
      )
        throw new TypeError("Detail sources do not belong to the retained display snapshot");
      return { ...page, ...detail };
    },
    validate: (page) => requireSessionDetailStartResponse(page, request),
  });
}

export function releaseRetainedSessionDisplayPage({ pageSnapshots, identity, request }) {
  const { sessionId, cursor } = requireSessionDisplayPageRelease(request);
  return pageSnapshots.releaseSnapshot({ identity: snapshotIdentity(identity, sessionId), cursor });
}

function artifactSnapshotIdentity(identity, { sessionId, dialogProcessId, turnScopeId }) {
  return [...identity, "display-artifacts", sessionId, dialogProcessId, turnScopeId];
}

export async function readRetainedDisplayArtifactPage({ pageSnapshots, identity, open, request }) {
  const { dialogProcessId, turnScopeId, cursor, limit, maxBytes } =
    requireRetainedDisplayArtifactPageRequest(request);
  return pageSnapshots.read({
    identity: artifactSnapshotIdentity(identity, request),
    cursor,
    open,
    async read(reader, storageCursor) {
      const page = await reader.readDisplayArtifactPage({
        lookupKey: { dialogProcessId, turnScopeId },
        cursor: storageCursor,
        limit,
        maxBytes,
      });
      if (page !== null && page.generation !== reader.generation)
        throw new TypeError("Display artifact page does not belong to the retained snapshot");
      return page;
    },
    validate: (page) => requireRetainedDisplayArtifactPageResponse(page, request),
  });
}

export async function releaseRetainedDisplayArtifactPage({ pageSnapshots, identity, request }) {
  const { cursor } = requireRetainedDisplayArtifactPageRelease(request);
  return requireSessionPageReleaseResult(
    await pageSnapshots.releaseCursor({
      identity: artifactSnapshotIdentity(identity, request),
      cursor,
    }),
  );
}
