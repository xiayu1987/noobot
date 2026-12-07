/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { requireTurnPartitionIdentity } from "@noobot/session-protocol/turn-partition-identity";
import { requireCanonicalTurnScopeId } from "@noobot/session-protocol/turn-scope-identity";
import { createTurnArtifactRevision } from "@noobot/session-protocol/turn-lookup-key";
import {
  collectCanonicalActivityVersions,
  compareCanonicalActivityOrder,
  selectMessageActivityTimeline,
} from "./activity-timeline.js";
import {
  countCanonicalThinkingDetailEvents,
  requireCanonicalToolTimelineIdentity,
  selectMessageToolTimeline,
} from "./tool-timeline.js";
import {
  isThinkingDetailInjectedMessage,
  mergeThinkingDetailContentFragments,
  projectThinkingDetailContentFragment,
} from "./thinking-detail-content.js";

function mergeToolTimeline(messages, selectToolTimeline) {
  const timelineByKey = new Map();
  for (const message of messages) {
    for (const item of selectToolTimeline(message)) {
      const { key } = requireCanonicalToolTimelineIdentity(item);
      const previous = timelineByKey.get(key);
      timelineByKey.set(key, previous === undefined ? item : { ...previous, ...item });
    }
  }
  return [...timelineByKey.values()];
}

function* activityFacts(messages) {
  for (const message of messages) yield* selectMessageActivityTimeline(message);
}

export function projectThinkingEventTimeline(
  roundMessages,
  selectToolTimeline = selectMessageToolTimeline,
) {
  const toolTimeline = mergeToolTimeline(roundMessages, selectToolTimeline);
  const activityTimeline = collectCanonicalActivityVersions(activityFacts(roundMessages)).sort(
    compareCanonicalActivityOrder,
  );
  return { toolTimeline, activityTimeline };
}

export function projectThinkingTimeline(messages, { turnScopeId, after = 0, activities = [] }) {
  const scope = requireCanonicalTurnScopeId(turnScopeId);
  const roundMessages = messages.filter((message) => message.turnScopeId === scope);
  const toolTimeline = mergeToolTimeline(roundMessages, selectMessageToolTimeline);
  const { activityTimeline, thinkingContentTimeline } = mergeThinkingDetailContentFragments([
    projectThinkingDetailContentFragment({
      messages: roundMessages,
      activityTimeline: [...roundMessages.flatMap(selectMessageActivityTimeline), ...activities],
      after,
    }),
  ]);
  return { roundMessages, toolTimeline, activityTimeline, thinkingContentTimeline };
}

function hasThinkingTimeline(message) {
  return (
    Array.isArray(message.toolTimeline) ||
    Array.isArray(message.activityTimeline) ||
    Array.isArray(message.thinkingContentTimeline)
  );
}

export function buildThinkingDetailPayload(turn, { after = 0 } = {}) {
  if (turn === null) return { exists: false };
  const { presentationMessageId } = requireTurnPartitionIdentity(turn.messages, turn.lifecycle);
  const { roundMessages, toolTimeline, activityTimeline, thinkingContentTimeline } =
    projectThinkingTimeline(turn.messages, {
      turnScopeId: turn.turnScopeId,
      after,
      activities: turn.activityTimeline,
    });
  const injectedMessages = roundMessages.filter(isThinkingDetailInjectedMessage);
  const detailMessages = roundMessages.filter(
    (message) => isThinkingDetailInjectedMessage(message) || hasThinkingTimeline(message),
  );
  return {
    exists: true,
    sessionId: turn.sessionId,
    revision: createTurnArtifactRevision(turn),
    messageItem: {
      sessionId: turn.sessionId,
      turnScopeId: turn.turnScopeId,
      dialogProcessId: turn.dialogProcessId,
      presentationMessageId,
      toolTimeline,
      toolEvents: turn.toolEvents,
      activityTimeline,
      thinkingContentTimeline,
      hasThinkingDetails:
        toolTimeline.length > 0 ||
        activityTimeline.length > 0 ||
        thinkingContentTimeline.length > 0,
    },
    counts: {
      executionLogCount: countCanonicalThinkingDetailEvents({ toolTimeline }),
      injectedMessageCount: injectedMessages.length,
      thinkingContentCount: thinkingContentTimeline.length,
      messageCount: detailMessages.length,
    },
  };
}

export function buildThinkingDetailPagePayload(page, selection) {
  if (page.exists === false) return { exists: false };
  const after = selection.cursor === null ? 0 : selection.cursor.after;
  const detail = buildThinkingDetailPayload(
    {
      ...page,
      contentRevision: JSON.stringify([page.sessionId, page.generation, after]),
    },
    { after },
  );
  return {
    ...detail,
    messageItem: {
      ...detail.messageItem,
      thinkingDetailCount: page.thinkingDetailCount,
      thinkingDetailGeneration: page.generation,
      hasThinkingDetails: page.thinkingDetailCount > 0 || detail.messageItem.hasThinkingDetails,
    },
    page: {
      generation: page.generation,
      messageCount: page.messageCount,
      thinkingDetailCount: page.thinkingDetailCount,
      presentationMessageId: detail.messageItem.presentationMessageId,
      after,
      count: page.messages.length,
      nextCursor: page.nextCursor,
    },
  };
}
