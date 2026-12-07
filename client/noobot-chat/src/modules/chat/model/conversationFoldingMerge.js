/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { mergeAttachments } from "./dialogProcessChain.js";
import { getMessageTransferEnvelopes } from "./transferEnvelopes.js";
import { getMessageRole } from "./messageIdentity.js";
import { mergeToolTimelines, preferProjectedTaskCheck } from "../runtime/engine/toolTimeline.js";
import {
  mergeThinkingToolEventWindows,
  selectMessageToolEvents,
  selectMessageToolTimeline,
} from "@noobot/event-protocol/tool-timeline";
import {
  mergeCanonicalActivityTimelines,
  selectMessageActivityTimeline,
} from "@noobot/event-protocol/activity-timeline";
import { mergeMessagePresentationFacets } from "./messagePresentation.js";
import { selectLatestThinkingDetailFacts } from "./thinkingDetailCount.js";
import { getMessageAttachments, normalizeArray } from "./messageAttachmentsProjection.js";
import { resolveMessageTurnScopeMergeKey } from "./conversationFoldingIdentity.js";
import {
  reduceThinkingDetailContentTimelines,
  selectThinkingDetailContentTimeline,
} from "@noobot/event-protocol/thinking-detail-content";
import { text } from "@noobot/shared/value";

function mergeFoldedContent(previousMessage, currentMessage) {
  const previousContent = text(previousMessage?.content);
  const currentContent = text(currentMessage?.content);
  previousMessage.content =
    previousContent && previousContent === currentContent
      ? previousContent
      : [previousContent, currentContent].filter(Boolean).join("\n\n");
  if (currentMessage?.chatPresentation === true) {
    previousMessage.chatPresentation = true;
  }
  const currentType = text(currentMessage?.type);
  if (currentType && currentType !== "tool_call") {
    previousMessage.type = currentType;
  }
}

function mergeFoldedTimelines(previousMessage, currentMessage) {
  previousMessage.tool_calls = [
    ...normalizeArray(previousMessage?.tool_calls),
    ...normalizeArray(currentMessage?.tool_calls),
  ];
  previousMessage.toolTimeline = mergeToolTimelines(
    selectMessageToolTimeline(previousMessage),
    selectMessageToolTimeline(currentMessage),
  );
  previousMessage.toolEvents = mergeThinkingToolEventWindows(
    selectMessageToolEvents(previousMessage),
    selectMessageToolEvents(currentMessage),
  );
  if (currentMessage.latestTaskCheck !== undefined)
    previousMessage.latestTaskCheck = preferProjectedTaskCheck(
      previousMessage.latestTaskCheck,
      currentMessage.latestTaskCheck,
    );
  previousMessage.activityTimeline = mergeCanonicalActivityTimelines(
    selectMessageActivityTimeline(previousMessage),
    selectMessageActivityTimeline(currentMessage),
  );
  previousMessage.thinkingContentTimeline = reduceThinkingDetailContentTimelines(
    selectThinkingDetailContentTimeline(previousMessage),
    selectThinkingDetailContentTimeline(currentMessage),
  );
  previousMessage.hasThinkingDetails =
    previousMessage.hasThinkingDetails === true || currentMessage.hasThinkingDetails === true;
  Object.assign(
    previousMessage,
    selectLatestThinkingDetailFacts(previousMessage, currentMessage),
    mergeMessagePresentationFacets(previousMessage, currentMessage),
  );
  if (currentMessage.pending === true) previousMessage.pending = true;
}

function mergeFoldedArtifacts(previousMessage, currentMessage) {
  const currentAttachments = normalizeArray(currentMessage?.attachments);
  if (currentAttachments.length) {
    previousMessage.attachments = mergeAttachments(
      normalizeArray(previousMessage?.attachments),
      currentAttachments,
    );
  }
  const currentTransferEnvelopes = getMessageTransferEnvelopes(currentMessage);
  if (currentTransferEnvelopes.length) {
    previousMessage.transferEnvelopes = [
      ...normalizeArray(previousMessage?.transferEnvelopes),
      ...currentTransferEnvelopes,
    ];
  }
  previousMessage.attachments = getMessageAttachments(previousMessage);
  previousMessage.ts = currentMessage.ts;
}

function mergeFoldedModelIdentity(previousMessage, currentMessage) {
  if (text(currentMessage?.modelAlias)) {
    previousMessage.modelAlias = text(currentMessage.modelAlias);
  }
  if (text(currentMessage?.modelName)) {
    previousMessage.modelName = text(currentMessage.modelName);
  }
  previousMessage.modelRuns = Array.from(
    new Set(
      [
        ...normalizeArray(previousMessage?.modelRuns),
        ...normalizeArray(currentMessage?.modelRuns),
      ].filter(Boolean),
    ),
  );
}

function mergeFoldedAssistantMessage(previousMessage, currentMessage) {
  mergeFoldedContent(previousMessage, currentMessage);
  mergeFoldedTimelines(previousMessage, currentMessage);
  mergeFoldedArtifacts(previousMessage, currentMessage);
  mergeFoldedModelIdentity(previousMessage, currentMessage);
}

function createEmptyTurnArtifacts() {
  return { envelopes: [], attachments: [], toolTimeline: [] };
}

function collectTurnArtifacts(sourceMessages = []) {
  const turnArtifacts = new Map();
  for (const message of sourceMessages) {
    const key = resolveMessageTurnScopeMergeKey(message);
    if (!key) continue;
    const isAssistant = getMessageRole(message) === "assistant";
    const envelopes = isAssistant ? getMessageTransferEnvelopes(message) : [];
    const attachments = isAssistant ? getMessageAttachments(message) : [];
    const existing = turnArtifacts.get(key) || createEmptyTurnArtifacts();
    turnArtifacts.set(key, {
      envelopes: envelopes.length ? [...existing.envelopes, ...envelopes] : existing.envelopes,
      attachments: attachments.length
        ? mergeAttachments(existing.attachments, attachments)
        : existing.attachments,
      toolTimeline: message.toolTimeline?.length
        ? mergeToolTimelines(existing.toolTimeline, message.toolTimeline)
        : existing.toolTimeline,
    });
  }
  return turnArtifacts;
}

function applyTurnArtifacts(mergedMessages = [], turnArtifacts = new Map()) {
  for (const message of mergedMessages) {
    const key = resolveMessageTurnScopeMergeKey(message);
    const artifacts = turnArtifacts.get(key) || createEmptyTurnArtifacts();
    if (getMessageRole(message) !== "assistant") continue;
    if (artifacts.envelopes.length) {
      message.transferEnvelopes = artifacts.envelopes;
    }
    if (artifacts.attachments.length) {
      message.attachments = mergeAttachments(
        normalizeArray(message.attachments),
        artifacts.attachments,
      );
    }
    if (artifacts.toolTimeline.length) {
      message.toolTimeline = mergeToolTimelines(
        selectMessageToolTimeline(message),
        artifacts.toolTimeline,
      );
    }
    message.attachments = getMessageAttachments(message);
  }
}

export { applyTurnArtifacts, collectTurnArtifacts, mergeFoldedAssistantMessage };
