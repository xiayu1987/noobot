/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { MESSAGE_EVENT_TYPE } from "@noobot/event-protocol/message-event";
import {
  applyCanonicalToolTimelineEvent,
  isToolResultMessage,
  projectTaskCheckHistoryEntry,
  requireCanonicalToolTimelineIdentity,
  resolveCanonicalToolTimelineStatus,
  selectMessageToolEvents,
  selectMessageToolTimeline,
} from "@noobot/event-protocol/tool-timeline";
import { compareTimelineFacts, preferTimelineFact } from "./timelineFact.js";
import { projectToolOperationSummary } from "@noobot/event-protocol/tool-presentation";
import { normalizeSecurityRiskLevel } from "@noobot/security-assessment-protocol";
import { createWeakArrayIndex } from "@noobot/timeline-runtime";
import { LINK_SNAPSHOT_KIND } from "@noobot/path-resolver/resource-link";
import { text } from "@noobot/shared/value";

const toolTimelineIndex = createWeakArrayIndex({
  keyOf: (entry) => requireCanonicalToolTimelineIdentity(entry).key,
});

function stringifyToolDetail(value) {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value.trim();
  return JSON.stringify(value, null, 2);
}

function projectToolLog(fact, source, isResult, detailValue) {
  const event = isResult ? "tool_result" : "tool_call";
  const failed = isResult && source.success === false;
  const summary =
    detailValue === undefined
      ? (fact.summary ?? "")
      : projectToolOperationSummary(source.tool, detailValue, { result: isResult });
  return {
    eventId: text(fact.eventId),
    event,
    type: event,
    eventType: isResult ? MESSAGE_EVENT_TYPE.TOOL_CALL_END : MESSAGE_EVENT_TYPE.TOOL_CALL_START,
    category: "tool",
    toolCallId: text(source.toolCallId),
    tool: text(source.tool),
    riskLevel: normalizeSecurityRiskLevel(source.riskLevel),
    text: summary,
    ...(isResult
      ? {
          result: detailValue,
          success: source.success,
          status: failed ? "failed" : "completed",
        }
      : { args: detailValue }),
    presentation: {
      tone: isResult ? (failed ? "error" : "success") : "primary",
    },
    detailValue,
    sequence: Number(fact.sequence || 0),
    sequenceScopeId: text(fact.sequenceScopeId),
    authority: text(fact.authority),
    sequenceDomain: text(fact.sequenceDomain),
    timestamp: text(fact.timestamp),
    authorityPosition: fact.authorityPosition,
  };
}

function projectToolTimelineLogs(timeline) {
  const events = [];
  for (const entry of timeline) {
    if (entry?.call) {
      events.push({ entry, facet: entry.call, isResult: false, detail: entry.args });
    }
    if (entry?.resultEvent) {
      resolveCanonicalToolTimelineStatus(entry);
      events.push({ entry, facet: entry.resultEvent, isResult: true, detail: entry.result });
    }
  }
  events.sort((left, right) => compareTimelineFacts(left.facet, right.facet));
  return events.map(({ entry, facet, isResult, detail }) =>
    projectToolLog(facet, entry, isResult, detail),
  );
}

export function reduceToolTimeline(timeline, envelope) {
  return applyCanonicalToolTimelineEvent(timeline, envelope, {
    indexByKey: toolTimelineIndex.indexFor(timeline),
  });
}

export function selectToolTimelineLogs(message = {}, { includeDetail = true } = {}) {
  const logs = projectToolTimelineLogs(selectMessageToolTimeline(message));
  return includeDetail ? logs.map(withToolDetailText) : logs;
}

function withToolDetailText(log) {
  return { ...log, detailText: stringifyToolDetail(log.detailValue) };
}

function indexToolDetails(detailMessage, events) {
  const missing = new Set();
  for (const event of events) {
    if (Object.hasOwn(event, "summary")) missing.add(event.eventId);
  }
  const details = new Map();
  if (missing.size === 0) return details;
  for (const event of selectMessageToolEvents(detailMessage)) {
    if (missing.delete(event.eventId))
      details.set(event.eventId, isToolResultMessage(event) ? event.result : event.args);
    if (missing.size === 0) break;
  }
  return details;
}

export function selectThinkingToolEvents(message, detailMessage) {
  const events = selectMessageToolEvents(message);
  const details = detailMessage === undefined ? undefined : indexToolDetails(detailMessage, events);
  return events.map((event) => {
    const isResult = isToolResultMessage(event);
    const detail = Object.hasOwn(event, "summary")
      ? details?.get(event.eventId)
      : isResult
        ? event.result
        : event.args;
    return projectToolLog(event, event, isResult, detail);
  });
}

export function selectCompletedToolArtifacts(message = {}) {
  const completedEntries = selectMessageToolTimeline(message).filter((item) => item?.resultEvent);
  const mutationMaps = {
    all: new Map(),
    write: new Map(),
    patch: new Map(),
  };
  completedEntries.forEach((item) => {
    const tool = text(item?.tool);
    for (const ref of item.resultEvent.mutationRefs ?? []) {
      mutationMaps.all.set(ref.mutationId, ref);
      if (tool === "write_file") mutationMaps.write.set(ref.mutationId, ref);
      if (tool === "patch_file") mutationMaps.patch.set(ref.mutationId, ref);
    }
  });
  return {
    resultCount: completedEntries.length,
    mutations: [...mutationMaps.all.values()],
    writeMutations: [...mutationMaps.write.values()],
    patchMutations: [...mutationMaps.patch.values()],
  };
}

export function selectToolTimelineCount(message = {}) {
  return selectMessageToolTimeline(message).length;
}

export function selectToolLinkSnapshots(message, messageIndex) {
  return selectMessageToolTimeline(message).flatMap((entry) => {
    const resultEvent = entry?.resultEvent;
    if (!resultEvent) return [];
    return [
      ...(resultEvent.mutationRefs ?? []).map((ref) => ({
        kind: LINK_SNAPSHOT_KIND.MUTATION,
        ref,
        messageIndex,
      })),
      ...(resultEvent.resourceRefs ?? [])
        .filter((ref) => ref.source === "attachment" && ref.origin !== undefined)
        .map((ref) => ({ kind: LINK_SNAPSHOT_KIND.ATTACHMENT, ref, messageIndex })),
    ];
  });
}

export function selectLatestTaskCheckReceipt({ latestTaskCheck } = {}) {
  if (latestTaskCheck === undefined) return null;
  return { ...latestTaskCheck.receipt, timestamp: latestTaskCheck.resultEvent.timestamp };
}

export function preferProjectedTaskCheck(previous, candidate) {
  if (!previous || !candidate) return previous ?? candidate;
  return compareTimelineFacts(previous.resultEvent, candidate.resultEvent) > 0
    ? previous
    : candidate;
}

export function selectTaskCheckReceipts(message = {}) {
  const checks = [];
  for (const entry of selectMessageToolTimeline(message)) {
    const check = projectTaskCheckHistoryEntry(entry);
    if (check !== null) checks.push(check);
  }
  return checks
    .sort((left, right) => compareTimelineFacts(left.resultEvent, right.resultEvent))
    .map(({ receipt, resultEvent }) => ({ ...receipt, timestamp: resultEvent.timestamp }));
}

function mergeToolFacet(target, previous, candidate, { facet, fields }) {
  const fact = preferTimelineFact(previous[facet], candidate[facet]);
  if (!fact) return;
  const source = fact === candidate[facet] ? candidate : previous;
  const other = source === candidate ? previous : candidate;
  const sameEvent = fact.eventId && fact.eventId === other[facet]?.eventId;
  target[facet] = fact;
  for (const field of fields) {
    if (Object.hasOwn(source, field)) target[field] = source[field];
    else if (sameEvent && Object.hasOwn(other, field)) target[field] = other[field];
    else delete target[field];
  }
}

export function mergeToolTimelines(...timelines) {
  const merged = new Map();
  for (const candidate of timelines.flat()) {
    const { key } = requireCanonicalToolTimelineIdentity(candidate);
    const previous = merged.get(key);
    if (!previous) {
      merged.set(key, candidate);
      continue;
    }
    const entry = { ...previous, ...candidate };
    mergeToolFacet(entry, previous, candidate, { facet: "call", fields: ["args"] });
    mergeToolFacet(entry, previous, candidate, {
      facet: "resultEvent",
      fields: ["result", "success"],
    });
    entry.status = resolveCanonicalToolTimelineStatus(entry);
    merged.set(key, entry);
  }
  return [...merged.values()].sort((left, right) =>
    compareTimelineFacts(left.call || left.resultEvent, right.call || right.resultEvent),
  );
}
