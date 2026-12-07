/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { text } from "@noobot/shared/value";
import { DEFAULT_QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";
import { MESSAGE_EVENT_TYPE } from "./message-event.js";
import {
  compareCanonicalActivityOrder,
  isDurableActivityMessageEvent,
  selectMessageActivityTimeline,
} from "./activity-timeline.js";
import { normalizeSecurityRiskLevel } from "@noobot/security-assessment-protocol";
import {
  TASK_CHECK_TOOL_NAME,
  parseSuccessfulTaskCheckResult,
} from "@noobot/context-protocol/task/check-receipt";
import { decodeToolResultText } from "./tool-result.js";
import { projectToolOperationSummary } from "./tool-presentation.js";

export const THINKING_TOOL_EVENT_LIMIT =
  DEFAULT_QUANTITY_THRESHOLDS.eventProtocol.thinkingToolEventLimit;
export const TOOL_TIMELINE_FACET = Object.freeze({ CALL: "call", RESULT: "resultEvent" });
export const TOOL_CALL_KEY_PREFIX = "call:";

export function selectThinkingToolEventWindow(events, compare) {
  const selected = [];
  for (const event of events) {
    let index = selected.length;
    while (index > 0 && compare(selected[index - 1], event) > 0) index -= 1;
    if (index === 0 && selected.length === THINKING_TOOL_EVENT_LIMIT) continue;
    selected.splice(index, 0, event);
    if (selected.length > THINKING_TOOL_EVENT_LIMIT) selected.shift();
  }
  return selected;
}

export function toolTimelineCallKey(toolCallId) {
  return `${TOOL_CALL_KEY_PREFIX}${toolCallId}`;
}

export function isCommittedToolTimelineFact(fact) {
  return Boolean(text(fact?.eventId));
}

export function compactThinkingTimeline(items) {
  const compactFact = (fact, summary) => ({
    ...(isCommittedToolTimelineFact(fact) ? { eventId: text(fact.eventId) } : {}),
    ...(fact.sequence === undefined ? {} : { sequence: fact.sequence }),
    ...(fact.authorityPosition === undefined ? {} : { authorityPosition: fact.authorityPosition }),
    ...(text(fact.timestamp) ? { timestamp: String(fact.timestamp).trim() } : {}),
    ...(text(fact.sequenceScopeId) ? { sequenceScopeId: String(fact.sequenceScopeId).trim() } : {}),
    ...(text(fact.authority) ? { authority: String(fact.authority).trim() } : {}),
    ...(text(fact.sequenceDomain) ? { sequenceDomain: String(fact.sequenceDomain).trim() } : {}),
    ...(text(fact.sessionId) ? { sessionId: String(fact.sessionId).trim() } : {}),
    ...(text(fact.dialogProcessId) ? { dialogProcessId: String(fact.dialogProcessId).trim() } : {}),
    ...(text(fact.turnScopeId) ? { turnScopeId: String(fact.turnScopeId).trim() } : {}),
    ...(Array.isArray(fact.resourceRefs) && fact.resourceRefs.length
      ? { resourceRefs: fact.resourceRefs }
      : {}),
    ...(Array.isArray(fact.mutationRefs) && fact.mutationRefs.length
      ? { mutationRefs: fact.mutationRefs }
      : {}),
    summary,
  });
  return items.map((item) => ({
    ...requireCanonicalToolTimelineIdentity(item),
    tool: item.tool,
    status: item.status,
    ...(item.resultEvent ? { success: item.success } : {}),
    ...(text(item.riskLevel) ? { riskLevel: String(item.riskLevel).trim() } : {}),
    ...(item.call
      ? {
          call: compactFact(
            item.call,
            projectToolOperationSummary(item.tool, item.args, { result: false }),
          ),
        }
      : {}),
    ...(item.resultEvent
      ? {
          resultEvent: compactFact(
            item.resultEvent,
            projectToolOperationSummary(item.tool, item.result, { result: true }),
          ),
        }
      : {}),
  }));
}

export function selectMessageToolTimeline(message) {
  return message.toolTimeline ?? [];
}

export function selectMessageToolEvents(message) {
  return message.toolEvents ?? [];
}

export function isToolResultMessage(event) {
  return event.eventType === MESSAGE_EVENT_TYPE.TOOL_CALL_END;
}

function mergeThinkingToolWindow(byId, window) {
  for (const event of window) {
    if (!byId.has(event.eventId) || !Object.hasOwn(event, "summary"))
      byId.set(event.eventId, event);
  }
}

export function mergeThinkingToolEventWindows(...windows) {
  if (windows.length === 1) return windows[0];
  const byId = new Map();
  for (const window of windows) mergeThinkingToolWindow(byId, window);
  return selectThinkingToolEventWindow(byId.values(), compareCanonicalActivityOrder);
}

function isSuccessfulTaskCheckEntry(entry) {
  return (
    entry.tool === TASK_CHECK_TOOL_NAME && Boolean(entry.resultEvent) && entry.success === true
  );
}

export function projectTaskCheckReceipt(entry) {
  if (!isSuccessfulTaskCheckEntry(entry)) {
    return null;
  }
  return parseSuccessfulTaskCheckResult(decodeToolResultText(entry.result));
}

export function projectTaskCheckHistoryEntry(entry) {
  if (!Object.hasOwn(entry, "result")) return null;
  const receipt = projectTaskCheckReceipt(entry);
  return receipt === null ? null : { receipt, resultEvent: entry.resultEvent };
}

export function countCanonicalToolTimelineEvents(timeline) {
  return timeline.reduce(
    (count, entry) => count + Number(Boolean(entry.call)) + Number(Boolean(entry.resultEvent)),
    0,
  );
}

const thinkingMember = (kind, id) => JSON.stringify([kind, id]);

function addCommittedToolMember(members, fact) {
  if (isCommittedToolTimelineFact(fact)) members.add(thinkingMember("tool", fact.eventId));
}

export function thinkingDetailEventMember(envelope) {
  if (envelope.protocol.family !== "message.timeline") return null;
  if (isCanonicalToolMessageEvent(envelope))
    return thinkingMember("tool", envelope.identity.eventId);
  return isDurableActivityMessageEvent(envelope)
    ? thinkingMember("activity", envelope.payload.activityId)
    : null;
}

export function thinkingDetailMessageMembers(message) {
  const members = new Set();
  for (const entry of selectMessageToolTimeline(message)) {
    addCommittedToolMember(members, entry.call);
    addCommittedToolMember(members, entry.resultEvent);
  }
  for (const event of selectMessageToolEvents(message))
    members.add(thinkingMember("tool", event.eventId));
  for (const activity of selectMessageActivityTimeline(message)) {
    if (activity.authorityPosition !== null)
      members.add(thinkingMember("activity", activity.activityId));
  }
  return members;
}

export function countCanonicalThinkingDetailEvents(message) {
  return thinkingDetailMessageMembers(message).size;
}

export function toolTimelineEventFacet(envelope) {
  const { eventType } = envelope.payload;
  if (eventType === MESSAGE_EVENT_TYPE.TOOL_CALL_START) return TOOL_TIMELINE_FACET.CALL;
  if (eventType === MESSAGE_EVENT_TYPE.TOOL_CALL_END) return TOOL_TIMELINE_FACET.RESULT;
  return undefined;
}

export function isCanonicalToolMessageEvent(envelope) {
  return toolTimelineEventFacet(envelope) !== undefined;
}

export function isSuccessfulTaskCheckEvent(envelope) {
  const { eventType, tool, success } = envelope.payload;
  return (
    eventType === MESSAGE_EVENT_TYPE.TOOL_CALL_END &&
    tool === TASK_CHECK_TOOL_NAME &&
    success === true
  );
}

export function resolveCanonicalToolTimelineStatus(entry) {
  if (!entry.resultEvent) return "running";
  if (typeof entry.success !== "boolean") {
    throw new TypeError("completed tool timeline entry requires boolean success");
  }
  return entry.success ? "completed" : "failed";
}

export function requireCanonicalToolTimelineIdentity(item) {
  const { key, toolCallId } = item;
  if (typeof toolCallId !== "string" || !toolCallId || key !== toolTimelineCallKey(toolCallId)) {
    throw new TypeError("tool timeline item requires key call:<toolCallId>");
  }
  return { key, toolCallId };
}

function pickPayloadResourceRefs(payload) {
  return payload.resourceRefs?.length ? { resourceRefs: payload.resourceRefs } : {};
}

function pickPayloadMutationRefs(payload) {
  return payload.mutationRefs?.length ? { mutationRefs: payload.mutationRefs } : {};
}

function createToolEventFact(envelope) {
  const { identity, ordering } = envelope;
  return {
    eventId: text(identity.eventId),
    sequence: ordering.sequence,
    ...(ordering.authorityPosition === undefined
      ? {}
      : { authorityPosition: ordering.authorityPosition }),
    sequenceScopeId: text(ordering.scopeId),
    sequenceDomain: text(ordering.domain),
    authority: "authoritative",
    timestamp: text(envelope.occurredAt),
    sessionId: text(identity.sessionId),
    dialogProcessId: text(envelope.payload.dialogProcessId),
    turnScopeId: text(identity.turnScopeId),
    ...pickPayloadResourceRefs(envelope.payload),
    ...pickPayloadMutationRefs(envelope.payload),
  };
}

export function projectThinkingToolEvent(envelope) {
  const { payload } = envelope;
  const result = isToolResultMessage(payload);
  return {
    ...createToolEventFact(envelope),
    eventType: payload.eventType,
    toolCallId: payload.toolCallId,
    tool: payload.tool,
    riskLevel: normalizeSecurityRiskLevel(payload.securityAssessment?.effectiveRiskLevel),
    ...(result ? { result: payload.result, success: payload.success } : { args: payload.args }),
  };
}

export function compactThinkingToolEvent({ args, result, ...event }) {
  const isResult = isToolResultMessage(event);
  return {
    ...event,
    summary: projectToolOperationSummary(event.tool, isResult ? result : args, {
      result: isResult,
    }),
  };
}

export function projectLatestTaskCheck(envelope) {
  if (!isSuccessfulTaskCheckEvent(envelope)) return undefined;
  const { result, success, tool } = envelope.payload;
  const resultEvent = createToolEventFact(envelope);
  return { resultEvent, receipt: projectTaskCheckReceipt({ result, success, tool, resultEvent }) };
}

export function applyCanonicalToolTimelineEvent(timeline, envelope, { indexByKey }) {
  const facet = toolTimelineEventFacet(envelope);
  if (facet === undefined) return timeline;
  const payload = envelope.payload;
  const toolCallId = payload.toolCallId;
  const key = toolTimelineCallKey(toolCallId);
  const indexedPosition = indexByKey.get(key);
  if (
    indexByKey.size !== timeline.length ||
    (indexByKey.has(key) &&
      (!Number.isInteger(indexedPosition) || timeline[indexedPosition]?.key !== key))
  ) {
    throw new TypeError("tool timeline index must match its timeline");
  }
  const index = indexedPosition ?? -1;
  const current = index >= 0 ? timeline[index] : { key, toolCallId };
  const eventFact = createToolEventFact(envelope);
  const riskLevel = normalizeSecurityRiskLevel(payload.securityAssessment?.effectiveRiskLevel);

  const updated =
    facet === TOOL_TIMELINE_FACET.CALL
      ? {
          ...current,
          tool: payload.tool,
          args: payload.args,
          call: eventFact,
          riskLevel,
          status: current.resultEvent ? resolveCanonicalToolTimelineStatus(current) : "running",
        }
      : (() => {
          const entry = {
            ...current,
            tool: payload.tool,
            result: payload.result,
            success: payload.success,
            resultEvent: eventFact,
            riskLevel,
          };
          return { ...entry, status: resolveCanonicalToolTimelineStatus(entry) };
        })();

  if (index >= 0) timeline[index] = updated;
  else {
    timeline.push(updated);
    indexByKey.set(key, timeline.length - 1);
  }
  return timeline;
}

export function reduceCanonicalToolTimeline(timeline, envelope) {
  const next = timeline.map((item) => ({ ...item }));
  const indexByKey = new Map(next.map((item, position) => [item.key, position]));
  return applyCanonicalToolTimelineEvent(next, envelope, { indexByKey });
}
