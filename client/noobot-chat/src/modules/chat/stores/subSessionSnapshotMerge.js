/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { resolveMessageViewKey } from "@noobot/event-protocol/message-event";
import { logWorkflowDiagnostics } from "../../debug/loggers/workflowDiagnosticsLogger.js";
import { text } from "@noobot/shared/value";
import { createMessageEventState } from "../model/messageEventState.js";

export function summarizeSubSessionMessage(message = {}) {
  return {
    messageUid: text(message?.messageUid),
    presentationMessageId: text(message?.presentationMessageId),
    role: text(message?.role),
    type: text(message?.type),
    pending: message?.pending,
    contentLength: String(message?.content || "").length,
  };
}

function pickRealtimeFinalContentFacet(realtime = {}) {
  if (!(realtime.messageEventState.finalContentSequence > 0)) return {};
  return {
    content: realtime.content,
    eventName: realtime.eventName,
    eventId: realtime.eventId,
    revision: realtime.revision,
    sequence: realtime.sequence,
    sequenceDomain: realtime.sequenceDomain,
    sequenceScopeId: realtime.sequenceScopeId,
    firstSequence: realtime.firstSequence,
    updatedAt: realtime.updatedAt,
  };
}

function mergePersistedSubSessionMessage(realtime = {}, snapshot = {}) {
  const merged = {
    ...realtime,
    ...snapshot,
    ...pickRealtimeFinalContentFacet(realtime),
  };
  logWorkflowDiagnostics("frontend.workflowSubSession.messageMergeEvaluated", () => ({
    turnScopeId: merged.turnScopeId,
    viewKey: resolveMessageViewKey(merged),
    snapshotPending: snapshot?.pending,
    realtimePending: realtime?.pending,
    mergedPending: merged?.pending,
    snapshotType: text(snapshot?.type),
    realtimeType: text(realtime?.type),
    snapshotContentLength: String(snapshot?.content || "").length,
    realtimeContentLength: String(realtime?.content || "").length,
    snapshotPresentationMessageId: text(snapshot?.presentationMessageId),
    realtimePresentationMessageId: text(realtime?.presentationMessageId),
  }));
  return merged;
}

function buildRealtimeIndexByIdentity(realtimeMessages) {
  const realtimeIndexByIdentity = new Map();
  realtimeMessages.forEach((message, index) => {
    const identity = resolveMessageViewKey(message);
    if (identity && !realtimeIndexByIdentity.has(identity)) {
      realtimeIndexByIdentity.set(identity, index);
    }
  });
  return realtimeIndexByIdentity;
}

export function mergeSnapshotWithRealtimeMessages({ snapshotMessages, realtimeMessages }) {
  const realtimeIndexByIdentity = buildRealtimeIndexByIdentity(realtimeMessages);
  const claimedRealtimeIndexes = new Set();
  const messages = snapshotMessages.map((snapshot) => {
    const realtimeIndex = realtimeIndexByIdentity.get(resolveMessageViewKey(snapshot));
    if (realtimeIndex === undefined) {
      return { ...snapshot, messageEventState: createMessageEventState() };
    }
    claimedRealtimeIndexes.add(realtimeIndex);
    return mergePersistedSubSessionMessage(realtimeMessages[realtimeIndex], snapshot);
  });
  realtimeMessages.forEach((realtime, index) => {
    if (!claimedRealtimeIndexes.has(index)) messages.push(realtime);
  });
  return messages;
}

export function dedupeSubSessionMessagesByIdentity(messages = []) {
  const deduplicatedMessages = [];
  const deduplicatedIndexByIdentity = new Map();
  for (const message of messages) {
    const identity = resolveMessageViewKey(message);
    const index = deduplicatedIndexByIdentity.get(identity);
    if (index === undefined) {
      if (identity) deduplicatedIndexByIdentity.set(identity, deduplicatedMessages.length);
      deduplicatedMessages.push(message);
      continue;
    }
    const previous = deduplicatedMessages[index];
    deduplicatedMessages[index] = mergePersistedSubSessionMessage(previous, message);
  }
  return deduplicatedMessages;
}
