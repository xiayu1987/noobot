/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isCanonicalText, isPlainObject } from "@noobot/shared/value";
import { SESSION_ERROR_CODE } from "../errors.js";
import {
  createMessageReadBudget,
  decodeSessionPageSnapshotCursor,
  messageReadJsonBytes,
  requirePageBounds,
  requireSessionMessagePagePosition,
  sessionPageCursorConflict,
} from "../message-read-budget.js";

function requireArtifactRequestFields(request, fields) {
  if (
    !isPlainObject(request) ||
    Reflect.ownKeys(request).length !== fields.length ||
    !fields.every((field) => Object.hasOwn(request, field)) ||
    !isCanonicalText(request.sessionId)
  )
    throw new TypeError("Invalid retained session artifact page selection");
  return request;
}

export function requireRetainedSessionArtifactPageRequest(request) {
  requireArtifactRequestFields(request, ["sessionId", "cursor", "limit", "maxBytes"]);
  const after =
    request.cursor === null ? 0 : decodeSessionPageSnapshotCursor(request.cursor).cursor.after;
  if (!Number.isSafeInteger(request.maxBytes))
    throw new TypeError("Session artifact pages require an explicit byte budget");
  requirePageBounds({ after, limit: request.limit, maxBytes: request.maxBytes });
  return request;
}

export function requireRetainedSessionArtifactPageRelease(request) {
  requireArtifactRequestFields(request, ["sessionId", "cursor"]);
  decodeSessionPageSnapshotCursor(request.cursor);
  return request;
}

function requireArtifactPageIdentity(page, request) {
  if (
    !isPlainObject(page) ||
    page.sessionId !== request.sessionId ||
    (page.parentSessionId !== "" && !isCanonicalText(page.parentSessionId)) ||
    !Number.isSafeInteger(page.generation) ||
    page.generation < 1 ||
    !Array.isArray(page.events) ||
    page.events.length > request.limit
  )
    throw new TypeError("Invalid retained session artifact identity");
}

function requireArtifactPageRange(page, request, after) {
  if (
    page.after !== after ||
    !Number.isSafeInteger(page.scannedThrough) ||
    !Number.isSafeInteger(page.committedThrough) ||
    page.committedThrough < 0 ||
    page.scannedThrough < after ||
    page.scannedThrough > page.committedThrough ||
    page.scannedThrough - after > request.limit ||
    (page.scannedThrough === after && page.committedThrough !== after) ||
    (page.nextCursor === null) !== (page.scannedThrough === page.committedThrough)
  )
    throw new TypeError("Invalid retained session artifact page");
}

function requireArtifactPageEvents(page, after) {
  let ordinal = after;
  for (const event of page.events) {
    if (
      !isPlainObject(event) ||
      !Number.isSafeInteger(event.ordinal) ||
      event.ordinal <= ordinal ||
      event.ordinal > page.scannedThrough ||
      event.envelope?.ordering?.authorityPosition !== event.ordinal
    )
      throw new TypeError("Invalid committed artifact position");
    ordinal = event.ordinal;
  }
  const errors = collectSessionArtifactEventIdentityErrors(
    page.events.map((event) => event.envelope),
    page.sessionId,
  );
  if (errors.length) throw sessionArtifactEventsError(errors);
}

export function requireRetainedSessionArtifactPageResponse(page, request) {
  requireRetainedSessionArtifactPageRequest(request);
  const previous = request.cursor === null ? null : decodeSessionPageSnapshotCursor(request.cursor);
  const after = previous === null ? 0 : previous.cursor.after;
  requireArtifactPageIdentity(page, request);
  requireArtifactPageRange(page, request, after);
  requireArtifactPageEvents(page, after);
  if (page.nextCursor !== null) {
    const next = decodeSessionPageSnapshotCursor(page.nextCursor);
    if (
      next.cursor.after !== page.scannedThrough ||
      (previous !== null &&
        (next.token !== previous.token || next.cursor.scope !== previous.cursor.scope))
    )
      throw new TypeError("Invalid session artifact continuation");
  }
  createMessageReadBudget(request.maxBytes).consume("bytes", messageReadJsonBytes(page));
  return page;
}

export function requireSessionArtifactPageTransition(page, request, previous) {
  requireRetainedSessionArtifactPageResponse(page, request);
  if (request.cursor === null && previous === null) return page;
  if (request.cursor === null || !isPlainObject(previous) || previous.nextCursor === null)
    throw new TypeError("Session artifact continuation requires its previous page");
  const current = decodeSessionPageSnapshotCursor(request.cursor);
  const expected = decodeSessionPageSnapshotCursor(previous.nextCursor);
  if (
    current.token !== expected.token ||
    current.cursor.scope !== expected.cursor.scope ||
    current.cursor.after !== expected.cursor.after ||
    page.after !== previous.scannedThrough ||
    page.generation !== previous.generation ||
    page.parentSessionId !== previous.parentSessionId ||
    page.committedThrough !== previous.committedThrough
  )
    throw new TypeError("Session artifact continuation changed its retained snapshot");
  return page;
}

export function requireSessionArtifactPageSelection(scope, selection) {
  if (
    !isPlainObject(scope) ||
    !isCanonicalText(scope.sessionId) ||
    (scope.parentSessionId !== "" && !isCanonicalText(scope.parentSessionId)) ||
    !isCanonicalText(scope.snapshotId) ||
    !Number.isSafeInteger(scope.generation) ||
    scope.generation < 1 ||
    !isPlainObject(selection) ||
    Object.keys(selection).length !== 3 ||
    !["cursor", "limit", "maxBytes"].every((field) => Object.hasOwn(selection, field))
  )
    throw new TypeError("Artifact page requires a retained snapshot and explicit read bounds");
  const position = requireSessionMessagePagePosition(
    [
      scope.sessionId,
      scope.parentSessionId,
      scope.snapshotId,
      scope.generation,
      "session-artifacts",
    ],
    selection.cursor,
  );
  const budget = requirePageBounds({
    after: position.after,
    limit: selection.limit,
    maxBytes: selection.maxBytes,
  });
  return { position, budget };
}

export function createSessionArtifactEventPage(scope, selection, tail) {
  const { position, budget } = requireSessionArtifactPageSelection(scope, selection);
  if (!Number.isSafeInteger(tail) || tail < 0)
    throw new TypeError("Artifact page requires a committed event tail");
  if (position.after > tail || (position.after > 0 && position.after === tail))
    throw sessionPageCursorConflict("Artifact cursor is outside its committed range");
  const page = {
    sessionId: scope.sessionId,
    parentSessionId: scope.parentSessionId,
    generation: scope.generation,
    events: [],
    after: position.after,
    scannedThrough: position.after,
    committedThrough: tail,
    nextCursor: null,
  };
  budget.consume("bytes", messageReadJsonBytes(page));
  return { page, position, budget };
}

export function collectSessionArtifactEventIdentityErrors(events, sessionId) {
  if (!isCanonicalText(sessionId)) return ["invalid_session_id"];
  if (!Array.isArray(events)) return ["session_artifact_events_not_array"];
  const errors = [];
  const seen = new Set();
  for (const [index, event] of events.entries()) {
    if (!isPlainObject(event) || !isPlainObject(event.identity)) {
      errors.push(`invalid_artifact_event_identity:${index}`);
      continue;
    }
    const { eventId, sessionId: owner } = event.identity;
    if (!isCanonicalText(eventId)) errors.push(`invalid_artifact_event_id:${index}`);
    if (owner !== sessionId) errors.push(`artifact_event_session_mismatch:${index}`);
    if (seen.has(eventId)) errors.push(`duplicate_artifact_event_id:${index}`);
    seen.add(eventId);
  }
  return errors;
}

export function sessionArtifactEventsError(errors) {
  return Object.assign(new TypeError(`invalid session artifact events: ${errors.join(",")}`), {
    code: SESSION_ERROR_CODE.SESSION_ARTIFACT_EVENTS_INVALID,
    protocolErrors: errors,
  });
}
