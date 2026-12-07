/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { text } from "@noobot/shared/value";
import { selectLatestThinkingDetailFacts } from "./thinkingDetailCount.js";
import {
  requireSessionContentProjection,
  selectSessionContentMessages,
} from "@noobot/session-protocol/session-detail";
import { resolveMessageViewKey } from "@noobot/event-protocol/message-event";
import { mergeCanonicalActivityTimelines } from "@noobot/event-protocol/activity-timeline";
import { reduceThinkingDetailContentTimelines } from "@noobot/event-protocol/thinking-detail-content";
import { mergeToolTimelines, preferProjectedTaskCheck } from "../runtime/engine/toolTimeline.js";
import {
  mergeThinkingToolEventWindows,
  selectMessageToolEvents,
} from "@noobot/event-protocol/tool-timeline";

function messageRole(item = {}) {
  return text(item?.role).toLowerCase();
}

function isPersistedFinalAssistant(item = {}) {
  return (
    messageRole(item) === "assistant" &&
    Boolean(resolveMessageViewKey(item)) &&
    text(item?.type).toLowerCase() === "message" &&
    item.turnPlaceholder !== true &&
    item?.pending !== true
  );
}

function messageKey(item = {}) {
  if (Object.hasOwn(item, "rawEvents")) {
    throw new TypeError("[session-detail] rawEvents is retired; use canonical timelines");
  }
  const viewKey = resolveMessageViewKey(item);
  if (!viewKey) {
    throw new TypeError(
      `[session-detail] message without view identity: role=${messageRole(item)}`,
    );
  }
  return `message:${viewKey}`;
}

function selectMessageFacts(previous, incoming) {
  if (isPersistedFinalAssistant(incoming)) return { ...incoming };
  if (isPersistedFinalAssistant(previous)) return { ...previous };
  return { ...previous, ...incoming };
}

function mergeThinkingFacts(merged, previous, incoming) {
  const sameTurn =
    previous.turnScopeId === incoming.turnScopeId &&
    previous.dialogProcessId === incoming.dialogProcessId;
  const observed = sameTurn ? previous : {};
  Object.assign(merged, selectLatestThinkingDetailFacts(observed, incoming));
  if (observed.toolTimeline !== undefined || incoming.toolTimeline !== undefined) {
    merged.toolTimeline = mergeToolTimelines(
      observed.toolTimeline ?? [],
      incoming.toolTimeline ?? [],
    );
  } else delete merged.toolTimeline;
  if (observed.toolEvents !== undefined || incoming.toolEvents !== undefined) {
    merged.toolEvents = mergeThinkingToolEventWindows(
      selectMessageToolEvents(observed),
      selectMessageToolEvents(incoming),
    );
  } else delete merged.toolEvents;
  if (observed.activityTimeline !== undefined || incoming.activityTimeline !== undefined) {
    merged.activityTimeline = mergeCanonicalActivityTimelines(
      observed.activityTimeline ?? [],
      incoming.activityTimeline ?? [],
    );
  } else delete merged.activityTimeline;
  const latestTaskCheck = preferProjectedTaskCheck(
    observed.latestTaskCheck,
    incoming.latestTaskCheck,
  );
  if (latestTaskCheck === undefined) delete merged.latestTaskCheck;
  else merged.latestTaskCheck = latestTaskCheck;
  const liveContent = observed.thinkingContentTimeline;
  const snapshot = incoming.thinkingContentTimeline;
  if (liveContent === undefined && snapshot === undefined) {
    delete merged.thinkingContentTimeline;
    return merged;
  }
  const timeline = reduceThinkingDetailContentTimelines(liveContent ?? [], snapshot ?? []);
  merged.thinkingContentTimeline = timeline;
  if (timeline.length > 0) merged.hasThinkingDetails = true;
  return merged;
}

function mergeMessage(previous = {}, incoming = {}) {
  return mergeThinkingFacts(selectMessageFacts(previous, incoming), previous, incoming);
}

function replaceMessages(baseItems, incomingItems) {
  const observed = new Map();
  for (const item of baseItems) {
    if (
      item.toolTimeline !== undefined ||
      item.toolEvents !== undefined ||
      item.activityTimeline !== undefined ||
      item.thinkingContentTimeline !== undefined ||
      item.latestTaskCheck !== undefined ||
      item.thinkingDetailGeneration !== undefined
    )
      observed.set(messageKey(item), item);
  }
  return incomingItems.map((item) =>
    mergeThinkingFacts({ ...item }, observed.get(messageKey(item)) ?? {}, item),
  );
}

function mergeMessages(baseItems, incomingItems, { replace }) {
  if (replace) return replaceMessages(baseItems, incomingItems);
  const merged = new Map();
  baseItems.forEach((item) => merged.set(messageKey(item), { ...item }));
  incomingItems.forEach((item) => {
    const key = messageKey(item);
    merged.set(key, mergeMessage(merged.get(key), item));
  });
  return [...merged.values()];
}

export function mergeCanonicalSessionDetail(base, incoming, { replaceFields = [] } = {}) {
  const previous = requireSessionContentProjection(base);
  const next = requireSessionContentProjection(incoming);
  const previousSessionId = text(previous.sessionId);
  const nextSessionId = text(next.sessionId);
  const sessionId = nextSessionId || previousSessionId;
  const sameSession = !previousSessionId || !nextSessionId || previousSessionId === nextSessionId;
  const safePrevious = sameSession ? previous : {};
  const replacements = new Set(replaceFields);
  return {
    ...safePrevious,
    ...next,
    sessionId,
    messages: mergeMessages(
      selectSessionContentMessages(safePrevious),
      selectSessionContentMessages(next),
      {
        replace: replacements.has("messages"),
      },
    ),
  };
}
