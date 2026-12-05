/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isCanonicalText, isPlainObject } from "@noobot/shared/value";
import { SESSION_ERROR_CODE } from "../errors.js";
import { partitionEntityKey } from "../partition-entity-key.js";
import { readDirectoryOrdinals, updateOrdinalDirectory } from "../ordinal-directory.js";
import {
  createMessageReadBudget,
  decodeSessionPageSnapshotCursor,
  messageReadJsonBytes,
  requirePageBounds,
  sessionPageCursorConflict,
} from "../message-read-budget.js";

export const SESSION_ARTIFACT_DIRECTORY_COLLECTION = "pluginArtifacts";
export const SESSION_FILE_ARTIFACT_FAMILY = "session.file-artifact";

export function sessionArtifactOrdinalDirectory({ get, getMany, set, remove }, turnScopeId) {
  const key = (prefix) => `artifact:ordinals:${JSON.stringify([turnScopeId, prefix])}`;
  const decode = (prefix, page) => (prefix === "" && page === null ? { ordinals: [] } : page);
  const read = async (prefix) => decode(prefix, await get("metadata", key(prefix)));
  return {
    ordinals: (bounds) => readDirectoryOrdinals(read, bounds),
    update: (ordinal, present) =>
      updateOrdinalDirectory(
        {
          async getMany(prefixes) {
            const keys = prefixes.map(key);
            const pages = await getMany("metadata", keys);
            return new Map(
              prefixes.map((prefix, i) => [prefix, decode(prefix, pages.get(keys[i]))]),
            );
          },
          set(prefix, page) {
            if (prefix === "" && page.ordinals?.length === 0) remove("metadata", key(prefix));
            else set("metadata", key(prefix), page);
          },
          remove: (prefix) => remove("metadata", key(prefix)),
        },
        ordinal,
        present,
      ),
  };
}

function requireArtifactDirectoryPosition(after) {
  if (!Number.isSafeInteger(after) || after < 1)
    throw new TypeError("Invalid session artifact directory position");
  return after;
}

function decodeArtifactPageCursor(cursor) {
  const decoded = decodeSessionPageSnapshotCursor(cursor);
  requireArtifactDirectoryPosition(decoded.cursor.after);
  return decoded;
}

const pageFields = ["cursor", "limit", "maxBytes"];

function artifactPageFields(selection, fields = pageFields) {
  return Object.hasOwn(selection, "artifactKey") ? [...fields, "artifactKey"] : fields;
}

function requireArtifactPageBounds(selection) {
  if (Object.hasOwn(selection, "artifactKey")) {
    if (
      !isCanonicalText(selection.artifactKey) ||
      selection.cursor !== null ||
      selection.limit !== 1
    )
      throw new TypeError(
        "Exact artifact lookup requires a canonical key, null cursor and limit 1",
      );
    partitionEntityKey(SESSION_ARTIFACT_DIRECTORY_COLLECTION, selection.artifactKey);
  }
  if (!Number.isSafeInteger(selection.maxBytes))
    throw new TypeError("Session artifact pages require an explicit byte budget");
  return requirePageBounds({ after: 0, limit: selection.limit, maxBytes: selection.maxBytes });
}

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
  requireArtifactRequestFields(
    request,
    isPlainObject(request) ? artifactPageFields(request, ["sessionId", ...pageFields]) : [],
  );
  requireArtifactPageBounds(request);
  if (request.cursor !== null) decodeArtifactPageCursor(request.cursor);
  return request;
}

export function requireRetainedSessionArtifactPageRelease(request) {
  requireArtifactRequestFields(request, ["sessionId", "cursor"]);
  decodeArtifactPageCursor(request.cursor);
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

function requireArtifactFileMetadata(event) {
  if (event.envelope.protocol?.family !== SESSION_FILE_ARTIFACT_FAMILY) {
    if (Object.hasOwn(event, "file"))
      throw new TypeError("Only file artifacts carry file metadata");
    return;
  }
  const file = event.file;
  if (
    !isPlainObject(file) ||
    Reflect.ownKeys(file).length !== 3 ||
    !isCanonicalText(file.name) ||
    !isCanonicalText(file.mimeType) ||
    !Number.isSafeInteger(file.size) ||
    file.size < 0
  )
    throw new TypeError("Invalid session artifact file metadata");
}

function requireArtifactPageEvents(page) {
  let after = page.after ?? 0;
  for (const event of page.events) {
    if (
      !isPlainObject(event) ||
      !Number.isSafeInteger(event.ordinal) ||
      event.ordinal <= after ||
      event.envelope?.ordering?.authorityPosition !== event.ordinal
    )
      throw new TypeError("Invalid committed artifact position");
    after = event.ordinal;
    requireArtifactFileMetadata(event);
  }
  const errors = collectSessionArtifactEventIdentityErrors(
    page.events.map((event) => event.envelope),
    page.sessionId,
  );
  if (errors.length) throw sessionArtifactEventsError(errors);
}

export function requireRetainedSessionArtifactPageResponse(page, request) {
  requireRetainedSessionArtifactPageRequest(request);
  const previous = request.cursor === null ? null : decodeArtifactPageCursor(request.cursor);
  const after = previous === null ? null : previous.cursor.after;
  requireArtifactPageIdentity(page, request);
  if (page.after !== after) throw new TypeError("Invalid retained session artifact position");
  requireArtifactPageEvents(page);
  if (page.nextCursor !== null) {
    if (Object.hasOwn(request, "artifactKey"))
      throw new TypeError("Exact artifact lookup cannot continue");
    if (page.events.length === 0)
      throw new TypeError("An empty session artifact page cannot continue");
    const next = decodeArtifactPageCursor(page.nextCursor);
    if (
      next.cursor.after !== page.events.at(-1).ordinal ||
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
  const current = decodeArtifactPageCursor(request.cursor);
  const expected = decodeArtifactPageCursor(previous.nextCursor);
  if (
    current.token !== expected.token ||
    current.cursor.scope !== expected.cursor.scope ||
    current.cursor.after !== expected.cursor.after ||
    page.generation !== previous.generation ||
    page.parentSessionId !== previous.parentSessionId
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
    Reflect.ownKeys(selection).length !== artifactPageFields(selection).length ||
    !pageFields.every((field) => Object.hasOwn(selection, field))
  )
    throw new TypeError("Artifact page requires a retained snapshot and explicit read bounds");
  const cursorScope = JSON.stringify([
    scope.sessionId,
    scope.parentSessionId,
    scope.snapshotId,
    scope.generation,
    "session-artifact-directory",
  ]);
  if (selection.cursor !== null && selection.cursor?.scope !== cursorScope)
    throw sessionPageCursorConflict("Artifact cursor belongs to a different directory snapshot");
  const position = {
    scope: cursorScope,
    after:
      selection.cursor === null ? null : requireArtifactDirectoryPosition(selection.cursor.after),
  };
  const budget = requireArtifactPageBounds(selection);
  return { position, budget };
}

export function createSessionArtifactDirectoryPage(scope, selection) {
  const { position, budget } = requireSessionArtifactPageSelection(scope, selection);
  const page = {
    sessionId: scope.sessionId,
    parentSessionId: scope.parentSessionId,
    generation: scope.generation,
    events: [],
    after: position.after,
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
