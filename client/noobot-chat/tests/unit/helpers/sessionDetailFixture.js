/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  SESSION_COMMAND,
  TURN_RECOVERY_ACTION,
  createTurnLifecycleSnapshot,
} from "@noobot/session-protocol";
import {
  createAvailableSessionDetailEntry,
  createMissingSessionDetailDocument,
  createSessionDetailDocument,
  requireSessionDetailEntry,
} from "@noobot/session-protocol/session-detail";
import {
  SESSION_SUMMARY_AVAILABILITY,
  requireSessionSummaryEntry,
  requireSessionsSummaryPayload,
  SESSIONS_SUMMARY_SCHEMA_VERSION,
} from "@noobot/session-protocol/sessions-summary";
import { SESSION_CALLER } from "@noobot/shared/session-caller";
import { createMessageDeleteResponse } from "@noobot/session-protocol/session-mutation-response";
import { withServerNow } from "@noobot/session-protocol/server-clock";
import { jsonResponse } from "./jsonResponse.js";

const FIXTURE_CREATED_AT = "2026-07-15T10:00:00.000Z";
const FIXTURE_UPDATED_AT = "2026-07-15T10:01:00.000Z";
export const FIXTURE_SERVER_NOW = "2026-07-15T10:02:00.000Z";

export function idleTurnLifecycleSnapshot(sessionId) {
  return createTurnLifecycleSnapshot({
    commandId: `snapshot-${sessionId}`,
    sessionId,
    sequence: 0,
    activeTurnScopeId: "",
    activeTurn: null,
    recentTerminalTurns: [],
    replacedTurns: [],
    unchanged: false,
    recovery: TURN_RECOVERY_ACTION.NONE,
    generatedAt: FIXTURE_UPDATED_AT,
  });
}

export function detailEntryWithLifecycle({
  sessionId,
  title,
  aggregateVersion,
  generation = 10,
  messages,
  turnTimings,
  turnLifecycleSnapshot,
}) {
  return createAvailableSessionDetailEntry({
    sessionId,
    parentSessionId: "",
    caller: SESSION_CALLER.USER,
    createdAt: FIXTURE_CREATED_AT,
    updatedAt: FIXTURE_UPDATED_AT,
    title,
    aggregateVersion,
    generation,
    turnTimings,
    turnLifecycleSnapshot,
    sessionArtifactEvents: [],
    messages,
    stats: {
      messageCount: messages.length,
      displayMessageCount: messages.length,
      injectedMessageCount: 0,
      thinkingMessageCount: messages.filter((message) => message.hasThinkingDetails === true)
        .length,
      toolLogCount: 0,
      displayToolLogCount: 0,
      unassignedToolArtifactCount: 0,
      conflictedToolArtifactCount: 0,
      attachmentCount: 0,
      hasToolDetails: false,
    },
  });
}

export function availableDetailEntry({
  sessionId,
  title,
  aggregateVersion,
  generation = 10,
  messages,
  turnTimings,
}) {
  return detailEntryWithLifecycle({
    sessionId,
    title,
    aggregateVersion,
    generation,
    messages,
    turnTimings,
    turnLifecycleSnapshot: idleTurnLifecycleSnapshot(sessionId),
  });
}

export function unavailableDetailEntry({ sessionId, unavailableReason }) {
  return requireSessionDetailEntry({
    sessionId,
    parentSessionId: "",
    caller: SESSION_CALLER.USER,
    availability: SESSION_SUMMARY_AVAILABILITY.UNAVAILABLE,
    unavailableReason,
  });
}

export function availableDetailDocument(entryInput) {
  return createSessionDetailDocument({
    sessionId: entryInput.sessionId,
    sessions: [availableDetailEntry(entryInput)],
  });
}

export function unavailableDetailDocument(entryInput) {
  return createSessionDetailDocument({
    sessionId: entryInput.sessionId,
    sessions: [unavailableDetailEntry(entryInput)],
  });
}

export function missingDetailDocument({ sessionId }) {
  return createMissingSessionDetailDocument({ sessionId });
}

export function detailResponse(document) {
  return {
    ok: true,
    status: 200,
    json: async () => withServerNow({ ok: true, ...document }, FIXTURE_SERVER_NOW),
  };
}

export function displayWindowFixture(entry) {
  const { availability, sessionArtifactEvents, ...start } = entry;
  return {
    start: {
      ...start,
      snapshotCursor: {
        token: `fixture-${entry.sessionId}-${entry.generation}`,
        scope: "display-snapshot",
      },
      nextCursor: null,
      replayPresentations: [],
    },
    messages: start.messages,
    page: { nextCursor: null },
    newerPage: null,
  };
}

export function displayStartFixture(entry) {
  const { start } = displayWindowFixture(entry);
  return {
    ...start,
    messages: start.messages.map(({ content, ...message }, index) => ({
      ...message,
      sessionId: entry.sessionId,
      messageUid: message.messageUid ?? `fixture-${entry.sessionId}-${index}`,
      contentReference: `fixture-content-${index}`,
      contentPreview: content,
      contentBytes: new TextEncoder().encode(JSON.stringify(content)).length,
    })),
  };
}

export function availableDisplayWindow(input) {
  return displayWindowFixture(availableDetailEntry(input));
}

export function displayStartResponse(entry) {
  return jsonResponse(
    withServerNow({ ok: true, page: displayStartFixture(entry) }, FIXTURE_SERVER_NOW),
  );
}

export function availableSummaryEntry({
  sessionId,
  title,
  aggregateVersion,
  messageCount,
  updatedAt,
}) {
  return requireSessionSummaryEntry({
    sessionId,
    parentSessionId: "",
    caller: SESSION_CALLER.USER,
    createdAt: FIXTURE_CREATED_AT,
    updatedAt,
    aggregateVersion,
    title,
    messageCount,
    lastMessage: null,
    activeTurnScopeId: "",
    availability: SESSION_SUMMARY_AVAILABILITY.AVAILABLE,
  });
}

export function sessionsSummaryResponse({ userId, updatedAt, sessions }) {
  const payload = requireSessionsSummaryPayload({
    schemaVersion: SESSIONS_SUMMARY_SCHEMA_VERSION,
    updatedAt,
    sessions,
  });
  return {
    ok: true,
    status: 200,
    json: async () => withServerNow({ ok: true, userId, ...payload }, FIXTURE_SERVER_NOW),
  };
}

export function messageDeleteResponse({
  commandId,
  sessionId,
  aggregateVersion,
  deletedCount,
  anchorIndex,
  deletedTurnScopeIds,
  deduplicated,
}) {
  const result = { deletedCount, anchorIndex, deletedTurnScopeIds };
  return createMessageDeleteResponse({
    deduplicated,
    sessionId,
    generation: 10,
    displayMessages: [],
    projection: {
      kind: "commit",
      generation: 10,
      receipt: {
        commandId,
        type: SESSION_COMMAND.MESSAGE_DELETE_FROM,
        requestHash: `request:${commandId}`,
        aggregateVersion,
        committedAt: FIXTURE_UPDATED_AT,
        result,
      },
      baseAggregateVersion: aggregateVersion - 1,
      messageSuffix: {
        firstOrdinal: anchorIndex + 1,
        previousMessageCount: anchorIndex + deletedCount,
      },
      metadata: { sessionId, parentSessionId: "", aggregateVersion, updatedAt: FIXTURE_UPDATED_AT },
      lifecycleHead: { sequence: 0, activeTurnScopeId: "" },
      messages: [],
      turns: deletedTurnScopeIds.map((key) => ({ key, value: null })),
      replacements: [],
      timings: [],
    },
  });
}

export function mutationSuccessResponse(response) {
  return jsonResponse({ ok: true, ...response });
}

export function deleteSuccessResponse({
  sessionId,
  turnScopeId,
  aggregateVersion,
  messages,
  deletedCount,
  anchorIndex,
}) {
  return mutationSuccessResponse(
    messageDeleteResponse({
      commandId: `delete:${sessionId}:${turnScopeId}`,
      sessionId,
      title: sessionId,
      aggregateVersion,
      messages,
      deletedCount,
      anchorIndex,
      deletedTurnScopeIds: [turnScopeId],
      deduplicated: false,
    }),
  );
}

export function mutationFailureResponse({ status, error, errorCode, currentVersion }) {
  return jsonResponse({ ok: false, error, errorCode, currentVersion }, { status });
}
