/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isCanonicalText, isPlainObject } from "@noobot/shared/value";
import { SESSION_ERROR_CODE } from "../errors.js";
import { isSessionAggregateVersion } from "../command/session-command.js";
import { normalizeTurnTimingRecord } from "../lifecycle/turn-timing.js";
import {
  requireTurnLifecycleSourceSelection,
  validateTurnLifecycleSnapshot,
} from "../turn-lifecycle.js";
import {
  SESSION_SUMMARY_AVAILABILITY,
  collectExactFieldErrors,
  collectSessionSummaryEntryErrors,
} from "./sessions-summary.js";
import { isSessionCaller } from "@noobot/shared/session-caller";
import { collectSessionArtifactEventIdentityErrors } from "./session-artifact-events.js";
import {
  collectSessionDisplayProjectionErrors,
  requireRetainedDisplayRow,
  requireRetainedSessionDisplayPageRequest,
  requireRetainedSessionDisplayPageResponse,
  requireSessionDisplayOlderBoundary,
} from "../session-display-page.js";
import { createMessageReadBudget, messageReadJsonBytes } from "../message-read-budget.js";
import { isCanonicalTurnScopeId } from "../identity/turn-scope-identity.js";

export {
  requireRetainedDisplayRow,
  requireRetainedSessionDisplayPageRequest,
  requireSessionDisplayPageRelease,
  requireSessionDisplayPageTransition,
} from "../session-display-page.js";
export { selectBranchDialogMessages } from "./session-detail-branch-dialogs.js";

export function requireSessionDetailStartRequest(request) {
  if (
    !isPlainObject(request) ||
    !Object.hasOwn(request, "terminalLimit") ||
    !Object.hasOwn(request, "reconcileTurnScopeIds")
  )
    throw detailInvalid("detail start requires an explicit lifecycle selection");
  const { terminalLimit, reconcileTurnScopeIds, navigationTurnScopeId, ...page } = request;
  requireRetainedSessionDisplayPageRequest(page);
  if (page.cursor !== null) throw detailInvalid("detail start cannot continue an existing page");
  if (
    Object.hasOwn(request, "navigationTurnScopeId")
      ? !isCanonicalTurnScopeId(navigationTurnScopeId) || page.direction !== "forward"
      : page.direction !== "backward"
  )
    throw detailInvalid("invalid display navigation turn selection");
  return {
    page,
    navigationTurnScopeId,
    lifecycle: requireTurnLifecycleSourceSelection({ terminalLimit, reconcileTurnScopeIds }),
  };
}

export function resolveSessionDetailNavigationTurn(navigationTurnScopeId, activeTurnScopeId) {
  return navigationTurnScopeId ?? (activeTurnScopeId === "" ? undefined : activeTurnScopeId);
}

export function matchesSessionDetailNavigation(snapshot, navigationTurnScopeId) {
  const anchor = snapshot?.navigation === undefined ? undefined : snapshot.messages[0];
  return (
    anchor?.turnScopeId ===
    resolveSessionDetailNavigationTurn(
      navigationTurnScopeId,
      anchor === undefined || navigationTurnScopeId !== undefined
        ? ""
        : snapshot.turnLifecycleSnapshot.activeTurnScopeId,
    )
  );
}

export function sessionDetailTurnNotFound(turnScopeId) {
  return Object.assign(new Error(`Turn has no display anchor: ${turnScopeId}`), {
    code: SESSION_ERROR_CODE.SESSION_DETAIL_TURN_NOT_FOUND,
    statusCode: 404,
  });
}

function requireDetailDisplayWindow(page, selection, navigation, turnScopeId) {
  if (turnScopeId === undefined) {
    if (navigation !== undefined) throw detailInvalid("unexpected navigation window");
    requireRetainedSessionDisplayPageResponse(page, selection);
    return;
  }
  if (
    !isPlainObject(navigation) ||
    collectExactFieldErrors(navigation, ["rank", "olderCursor"]).length ||
    !Number.isSafeInteger(navigation.rank) ||
    navigation.rank < 0
  )
    throw detailInvalid("invalid navigation window");
  requireRetainedSessionDisplayPageResponse(
    page,
    { ...selection, direction: "forward" },
    navigation.rank,
  );
  requireSessionDisplayOlderBoundary(page, navigation.rank, navigation.olderCursor);
  if (page.messages[0]?.turnScopeId !== turnScopeId)
    throw detailInvalid("navigation window must start at the selected turn");
}

export function requireSessionDetailStartResponse(response, request) {
  const {
    page: selection,
    lifecycle,
    navigationTurnScopeId,
  } = requireSessionDetailStartRequest(request);
  if (!isPlainObject(response)) throw detailInvalid("detail start must be an object");
  const {
    caller,
    createdAt,
    updatedAt,
    title,
    turnTimings,
    turnLifecycleSnapshot,
    replayPresentations,
    navigation,
    ...page
  } = response;
  if (!isSessionCaller(caller) || ![createdAt, updatedAt, title].every(isCanonicalText))
    throw detailInvalid("invalid detail metadata");
  const errors = collectTurnLifecycleSnapshotErrors(response);
  if (errors.length) throw detailInvalid(errors.join(","), errors);
  const target = resolveSessionDetailNavigationTurn(
    navigationTurnScopeId,
    turnLifecycleSnapshot.activeTurnScopeId,
  );
  requireDetailDisplayWindow(page, selection, navigation, target);
  const { unchanged, activeTurn, recentTerminalTurns, replacedTurns } = turnLifecycleSnapshot;
  const requested = new Set(lifecycle.reconcileTurnScopeIds);
  if (activeTurn !== null) requested.add(activeTurn.turnScopeId);
  if (!Array.isArray(replayPresentations) || replayPresentations.length > requested.size)
    throw detailInvalid("invalid replay presentations");
  const seen = new Set();
  for (const row of replayPresentations) {
    if (
      !isPlainObject(row) ||
      row.sessionId !== page.sessionId ||
      row.role !== "assistant" ||
      !requested.has(row.turnScopeId) ||
      seen.has(row.turnScopeId)
    )
      throw detailInvalid("replay presentation owner mismatch");
    requireRetainedDisplayRow(row);
    seen.add(row.turnScopeId);
  }
  if (
    unchanged ||
    recentTerminalTurns.length > lifecycle.terminalLimit ||
    replacedTurns.some((turn) => !requested.has(turn.turnScopeId))
  )
    throw detailInvalid("lifecycle snapshot does not match the detail start selection");
  if (
    !Array.isArray(turnTimings) ||
    turnTimings.length > lifecycle.terminalLimit + Number(activeTurn !== null) ||
    collectTurnTimingErrors(turnTimings).length
  )
    throw detailInvalid("invalid detail turn timings");
  createMessageReadBudget(selection.maxBytes).consume("bytes", messageReadJsonBytes(response));
  return response;
}

const AVAILABLE_DETAIL_ENTRY_FIELDS = Object.freeze([
  "sessionId",
  "parentSessionId",
  "caller",
  "createdAt",
  "updatedAt",
  "title",
  "aggregateVersion",
  "generation",
  "turnTimings",
  "turnLifecycleSnapshot",
  "sessionArtifactEvents",
  "messages",
  "stats",
  "availability",
]);

const DETAIL_DOCUMENT_FIELDS = Object.freeze(["exists", "sessionId", "sessions"]);

function detailInvalid(reason, validationErrors = []) {
  return Object.assign(new TypeError(`session detail payload is invalid: ${reason}`), {
    code: SESSION_ERROR_CODE.SESSION_DETAIL_PAYLOAD_INVALID,
    validationErrors,
  });
}

function collectTurnTimingErrors(turnTimings) {
  if (!Array.isArray(turnTimings)) return ["invalid_turn_timings"];
  const errors = [];
  turnTimings.forEach((record, index) => {
    try {
      normalizeTurnTimingRecord(record);
    } catch (error) {
      if (error?.code !== SESSION_ERROR_CODE.TURN_TIMING_INVALID) throw error;
      errors.push(`invalid_turn_timing_${index}:${error.message}`);
    }
  });
  return errors;
}

function collectTurnLifecycleSnapshotErrors(entry) {
  const validation = validateTurnLifecycleSnapshot(entry.turnLifecycleSnapshot);
  if (!validation.valid) {
    return validation.errors.map((error) => `invalid_turn_lifecycle_snapshot:${error}`);
  }
  return entry.turnLifecycleSnapshot.sessionId === entry.sessionId
    ? []
    : ["snapshot_lifecycle_session_mismatch"];
}

function collectAvailableDetailEntryErrors(entry) {
  const errors = collectExactFieldErrors(entry, AVAILABLE_DETAIL_ENTRY_FIELDS);
  if (!isCanonicalText(entry.sessionId)) errors.push("invalid_session_id");
  if (entry.parentSessionId !== "" && !isCanonicalText(entry.parentSessionId)) {
    errors.push("invalid_parent_session_id");
  }
  if (!isSessionCaller(entry.caller)) errors.push("invalid_caller");
  if (!isCanonicalText(entry.createdAt)) errors.push("invalid_created_at");
  if (!isCanonicalText(entry.updatedAt)) errors.push("invalid_updated_at");
  if (!isCanonicalText(entry.title)) errors.push("invalid_title");
  if (!isSessionAggregateVersion(entry.aggregateVersion)) errors.push("invalid_aggregate_version");
  if (!Number.isSafeInteger(entry.generation) || entry.generation < 1)
    errors.push("invalid_generation");
  errors.push(...collectTurnTimingErrors(entry.turnTimings));
  errors.push(...collectTurnLifecycleSnapshotErrors(entry));
  if (
    collectSessionArtifactEventIdentityErrors(entry.sessionArtifactEvents, entry.sessionId).length
  ) {
    errors.push("invalid_session_artifact_events");
  }
  errors.push(...collectSessionDisplayProjectionErrors(entry.messages, entry.stats));
  return errors;
}

export function collectSessionDetailEntryErrors(entry) {
  if (!isPlainObject(entry)) return ["entry_not_object"];
  if (entry.availability === SESSION_SUMMARY_AVAILABILITY.AVAILABLE) {
    return collectAvailableDetailEntryErrors(entry);
  }
  if (entry.availability === SESSION_SUMMARY_AVAILABILITY.UNAVAILABLE) {
    return collectSessionSummaryEntryErrors(entry);
  }
  return ["invalid_availability"];
}

export function requireSessionDetailEntry(entry) {
  const errors = collectSessionDetailEntryErrors(entry);
  if (errors.length) {
    const subject =
      isPlainObject(entry) && isCanonicalText(entry.sessionId) ? entry.sessionId : "entry";
    throw detailInvalid(`${subject}: ${errors.join(",")}`, errors);
  }
  return entry;
}

export function requireSessionContentProjection(value) {
  if (!isPlainObject(value)) throw detailInvalid("content projection must be an object");
  for (const field of ["sessionSummary", "turnTimings"]) {
    if (Object.hasOwn(value, field)) throw detailInvalid(`content projection carries ${field}`);
  }
  if (Object.hasOwn(value, "messages")) {
    if (!Array.isArray(value.messages) || !value.messages.every(isPlainObject)) {
      throw detailInvalid("content projection messages must be an array of objects");
    }
  }
  return value;
}

export function selectSessionContentMessages(value) {
  const projection = requireSessionContentProjection(value);
  return Object.hasOwn(projection, "messages") ? projection.messages : [];
}

export function createAvailableSessionDetailEntry(displaySummary) {
  if (!isPlainObject(displaySummary)) throw detailInvalid("display summary must be an object");
  return requireSessionDetailEntry({
    sessionId: displaySummary.sessionId,
    parentSessionId: displaySummary.parentSessionId,
    caller: displaySummary.caller,
    createdAt: displaySummary.createdAt,
    updatedAt: displaySummary.updatedAt,
    title: displaySummary.title,
    aggregateVersion: displaySummary.aggregateVersion,
    generation: displaySummary.generation,
    turnTimings: displaySummary.turnTimings,
    turnLifecycleSnapshot: displaySummary.turnLifecycleSnapshot,
    sessionArtifactEvents: displaySummary.sessionArtifactEvents,
    messages: displaySummary.messages,
    stats: displaySummary.stats,
    availability: SESSION_SUMMARY_AVAILABILITY.AVAILABLE,
  });
}

export function isAvailableSessionDetailEntry(entry) {
  return entry.availability === SESSION_SUMMARY_AVAILABILITY.AVAILABLE;
}

export function isSessionDisplaySnapshotCurrent(
  snapshot,
  { sessionId, aggregateVersion, knownGeneration },
) {
  if (
    !isCanonicalText(sessionId) ||
    !isSessionAggregateVersion(aggregateVersion) ||
    (knownGeneration !== null && (!Number.isSafeInteger(knownGeneration) || knownGeneration < 1))
  )
    throw detailInvalid("display snapshot requires an observed session version and generation");
  if (snapshot === null || snapshot === undefined) return false;
  if (
    !isPlainObject(snapshot) ||
    !isSessionAggregateVersion(snapshot.aggregateVersion) ||
    !Number.isSafeInteger(snapshot.generation) ||
    snapshot.generation < 1
  )
    throw detailInvalid("invalid display snapshot identity");
  return (
    snapshot.sessionId === sessionId &&
    snapshot.aggregateVersion >= aggregateVersion &&
    (knownGeneration === null || snapshot.generation >= knownGeneration)
  );
}

export function isSessionDetailEntryCurrent(entry, observed) {
  return isSessionDisplaySnapshotCurrent(
    isPlainObject(entry) && isAvailableSessionDetailEntry(entry) ? entry : null,
    observed,
  );
}

export function requireSessionDetailDocument(document) {
  if (!isPlainObject(document)) throw detailInvalid("document must be an object");
  const fieldErrors = collectExactFieldErrors(document, DETAIL_DOCUMENT_FIELDS);
  if (fieldErrors.length) throw detailInvalid(fieldErrors.join(","), fieldErrors);
  if (typeof document.exists !== "boolean") throw detailInvalid("exists must be boolean");
  if (!isCanonicalText(document.sessionId)) throw detailInvalid("sessionId is required");
  if (!Array.isArray(document.sessions)) throw detailInvalid("sessions must be an array");
  if (!document.exists) {
    if (document.sessions.length) throw detailInvalid("missing session must not carry entries");
    return document;
  }
  const seen = new Set();
  for (const entry of document.sessions) {
    requireSessionDetailEntry(entry);
    if (seen.has(entry.sessionId)) throw detailInvalid(`${entry.sessionId} is duplicated`);
    seen.add(entry.sessionId);
  }
  if (!seen.has(document.sessionId)) throw detailInvalid("main session entry is missing");
  return document;
}

export function createSessionDetailDocument({ sessionId, sessions }) {
  return requireSessionDetailDocument({ exists: true, sessionId, sessions });
}

export function createMissingSessionDetailDocument({ sessionId }) {
  return requireSessionDetailDocument({ exists: false, sessionId, sessions: [] });
}

export function selectMainSessionDetailEntry(document) {
  if (!document.exists) throw detailInvalid("missing session has no main entry");
  return document.sessions.find((entry) => entry.sessionId === document.sessionId);
}

export function selectSessionDetailBlockingEntry(document) {
  const main = selectMainSessionDetailEntry(document);
  if (!isAvailableSessionDetailEntry(main)) return main;
  return document.sessions.find((entry) => !isAvailableSessionDetailEntry(entry)) ?? null;
}
