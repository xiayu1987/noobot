/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";
import { TURN_SNAPSHOT_TERMINAL_LIMIT } from "@noobot/session-protocol/turn-lifecycle";
import { sessionDisplayNextCursor } from "@noobot/session-protocol/session-reader";
import { resolveMessageViewKey } from "@noobot/event-protocol/message-event";
import {
  isSessionPageSnapshotExpired,
  isStaleMessageContentReference,
} from "@noobot/session-protocol/message-read-budget";
import { shallowReactive, shallowRef } from "vue";
import { createDisplaySnapshotLifetime } from "./sessionDisplaySnapshotLifetime.js";

async function readRetainedContent(readContent, sessionId, row, canRead) {
  const chunks = [];
  let byteOffset = 0;
  if (!canRead()) return undefined;
  do {
    const { bytes, nextByteOffset, hasMore } = await readContent({
      sessionId,
      row,
      byteOffset,
      maxBytes: LENGTH_THRESHOLDS.sessionStorage.messageReadBytes,
    });
    if (!canRead()) return undefined;
    if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0)
      throw new TypeError("Message content page must advance its byte offset");
    if (
      nextByteOffset !== byteOffset + bytes.byteLength ||
      hasMore !== nextByteOffset < row.contentBytes ||
      nextByteOffset > row.contentBytes
    )
      throw new TypeError("Message content exceeds its retained byte count");
    byteOffset = nextByteOffset;
    chunks.push(bytes);
  } while (byteOffset < row.contentBytes);
  const contentBytes = new Uint8Array(row.contentBytes);
  let offset = 0;
  for (const bytes of chunks) {
    contentBytes.set(bytes, offset);
    offset += bytes.byteLength;
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(contentBytes));
}

function needsReleaseBeforeReplacement(owner, sessionId, accountId) {
  return (
    owner !== null &&
    owner.snapshotFailure !== null &&
    !owner.cursorReleased &&
    owner.start.sessionId === sessionId &&
    owner.access.accountId === accountId
  );
}

function selection(sessionId, cursor, direction) {
  return {
    sessionId,
    direction,
    cursor,
    limit: QUANTITY_THRESHOLDS.sessionStorage.messageReadPageSize,
    maxBytes: LENGTH_THRESHOLDS.sessionStorage.messageReadBytes,
  };
}

function detailStartSelection(sessionId, reconcileTurnScopeIds, navigationTurnScopeId) {
  const hasNavigation = navigationTurnScopeId !== undefined;
  return {
    ...selection(sessionId, null, hasNavigation ? "forward" : "backward"),
    terminalLimit: TURN_SNAPSHOT_TERMINAL_LIMIT.DEFAULT,
    reconcileTurnScopeIds,
    ...(hasNavigation ? { navigationTurnScopeId } : {}),
  };
}

function requireDistinctHistory(previous, page) {
  const keys = new Set(previous.messages.map(resolveMessageViewKey));
  for (const row of page.messages) {
    const key = resolveMessageViewKey(row);
    if (keys.has(key)) throw new TypeError("Display continuation repeated a history row");
    keys.add(key);
  }
}

function extendSnapshotWindow(owner, page, serverNow, direction) {
  requireDistinctHistory(owner, page);
  const replayByKey = new Map(
    owner.start.replayPresentations.map((row) => [resolveMessageViewKey(row), row]),
  );
  const rows = page.messages.map((row) => replayByKey.get(resolveMessageViewKey(row)) ?? row);
  if (direction === "backward") {
    owner.messages = [...rows, ...owner.messages];
    owner.page = page;
  } else {
    owner.messages = [...owner.messages, ...rows];
    owner.newerPage = page;
  }
  owner.serverNow = serverNow;
  return owner;
}

async function rejectSnapshot(retire, candidate, error) {
  try {
    await retire(candidate);
  } catch (releaseError) {
    throw new AggregateError(
      [error, releaseError],
      "Display snapshot admission and release failed",
    );
  }
  throw error;
}

export function createSessionDisplayWindow({ onRetirementFailure }) {
  const active = shallowRef(null);
  let revision = 0;
  const { trackRead, releaseSnapshot, invalidateSnapshot, deferRetirement, retire, drainRetired } =
    createDisplaySnapshotLifetime();
  const refreshes = new Set();

  function readMessageContent(row) {
    const current = active.value;
    if (
      current === null ||
      (!current.messages.includes(row) && !current.start.replayPresentations.includes(row))
    )
      throw new TypeError("Message does not belong to the current display window");
    if (row.turnPlaceholder === true) return Promise.resolve(row.content);
    const owner = current;
    if (owner.contents.has(row)) return owner.contents.get(row);
    let staleReference = false;
    const canRead = () => {
      if (active.value !== owner) return false;
      if (owner.snapshotFailure !== null) throw owner.snapshotFailure;
      return true;
    };
    const request = trackRead(owner, () =>
      readRetainedContent(owner.access.readContent, owner.start.sessionId, row, canRead),
    ).catch((error) => {
      if (!canRead()) return undefined;
      staleReference = isStaleMessageContentReference(error);
      if (staleReference) return invalidateSnapshot(owner, error);
      throw error;
    });
    owner.contents.set(row, request);
    request.catch(() => {
      if (!staleReference) owner.contents.delete(row);
    });
    return request;
  }

  async function readResources(owner, read) {
    if (active.value !== owner) return null;
    if (owner.snapshotFailure !== null) throw owner.snapshotFailure;
    const result = await trackRead(owner, () => read(owner.start)).catch((error) => {
      if (active.value !== owner) return null;
      if (isSessionPageSnapshotExpired(error)) return invalidateSnapshot(owner, error);
      throw error;
    });
    if (active.value !== owner) return null;
    if (owner.snapshotFailure !== null) throw owner.snapshotFailure;
    return result;
  }

  function refresh({
    sessionId,
    reconcileTurnScopeIds,
    navigationTurnScopeId,
    commitSnapshot,
    access,
  }) {
    const requestRevision = ++revision;
    const pending = Promise.resolve()
      .then(() => {
        if (requestRevision !== revision) return null;
        return refreshOwner(
          { sessionId, reconcileTurnScopeIds, navigationTurnScopeId, commitSnapshot, access },
          requestRevision,
        );
      })
      .finally(() => refreshes.delete(pending));
    refreshes.add(pending);
    return pending;
  }

  async function refreshOwner(
    { sessionId, reconcileTurnScopeIds, navigationTurnScopeId, commitSnapshot, access },
    requestRevision,
  ) {
    const invalidated = active.value;
    if (needsReleaseBeforeReplacement(invalidated, sessionId, access.accountId)) {
      await releaseSnapshot(invalidated);
      if (requestRevision !== revision) return null;
    }
    const request = detailStartSelection(sessionId, reconcileTurnScopeIds, navigationTurnScopeId);
    const { page, serverNow } = await access.start(request);
    const candidate = createSnapshotOwner(page, access);
    let replacement;
    let publish = null;
    try {
      if (requestRevision === revision) {
        replacement = prepareSnapshotWindow(candidate, serverNow);
        publish = commitSnapshot(replacement);
      }
    } catch (error) {
      return rejectSnapshot(retire, candidate, error);
    }
    if (publish === null) {
      await retire(candidate);
      return null;
    }
    const previous = active.value;
    active.value = replacement;
    deferRetirement(previous);
    try {
      publish();
    } finally {
      void drainRetired().catch(onRetirementFailure);
    }
    return replacement;
  }

  function loadPage(direction) {
    const previous = active.value;
    if (previous === null) return Promise.resolve(null);
    if (previous.snapshotFailure !== null) return Promise.reject(previous.snapshotFailure);
    if (previous.pending !== null)
      return previous.pendingDirection === direction ? previous.pending : Promise.resolve(null);
    const boundary = direction === "backward" ? previous.page : previous.newerPage;
    if (boundary === null) return Promise.resolve(null);
    const cursor = sessionDisplayNextCursor(boundary, direction);
    if (cursor === null) return Promise.resolve(null);
    previous.pendingDirection = direction;
    previous.pending = (async () => {
      try {
        const { page, serverNow } = await trackRead(previous, () =>
          previous.access.readPage(selection(boundary.sessionId, cursor, direction), boundary),
        );
        if (active.value !== previous) return null;
        if (previous.snapshotFailure !== null) throw previous.snapshotFailure;
        return extendSnapshotWindow(previous, page, serverNow, direction);
      } catch (error) {
        if (active.value !== previous) return null;
        if (previous.snapshotFailure !== null) throw previous.snapshotFailure;
        return invalidateSnapshot(previous, error);
      }
    })().finally(() => {
      previous.pending = null;
    });
    return previous.pending;
  }

  async function dispose() {
    revision += 1;
    deferRetirement(active.value);
    active.value = null;
    await Promise.allSettled(refreshes);
    await drainRetired();
  }

  return {
    refresh,
    loadOlder: () => loadPage("backward"),
    loadNewer: () => loadPage("forward"),
    readMessageContent,
    readResources,
    dispose,
    getCurrent: () => active.value,
  };
}

function createSnapshotOwner(start, access) {
  return {
    start,
    access,
    reads: new Set(),
    pending: null,
    snapshotFailure: null,
    releasing: null,
    cursorReleased: false,
  };
}

function prepareSnapshotWindow(owner, serverNow) {
  const { start: page } = owner;
  const replayByKey = new Map(
    page.replayPresentations.map((row) => [resolveMessageViewKey(row), row]),
  );
  return shallowReactive({
    ...owner,
    page,
    newerPage: page.navigation === undefined ? null : page,
    messages: page.messages.map((row) => replayByKey.get(resolveMessageViewKey(row)) ?? row),
    serverNow,
    contents: new Map(),
  });
}
