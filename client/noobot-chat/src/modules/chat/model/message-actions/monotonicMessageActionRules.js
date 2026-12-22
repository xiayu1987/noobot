/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  getMessageRuntimeChannelState,
  isTerminalOutcome,
  isTerminalRunState,
  isTurnTerminalNotice,
} from "../../runtime/sessionRunStateMachine.js";
import {
  areTurnScopeIdsEquivalent,
  findMessageIdentityIndex,
  getMessageRole,
  getMessageTurnScopeId,
} from "../messageIdentity.js";
import { text, isFunction, isObjectLike } from "@noobot/shared/value";
function normalizeText(value = "") {
  return text(value).toLowerCase();
}

function findTurnUserMessage(turnScopeId, messages) {
  if (!turnScopeId) return null;
  return (
    messages.find(
      (item) =>
        isUserMessage(item) && areTurnScopeIdsEquivalent(getMessageTurnScopeId(item), turnScopeId),
    ) || null
  );
}

export function isUserMessage(messageItem = {}) {
  return getMessageRole(messageItem) === "user";
}
export function isMonotonicMessage(messageItem = {}) {
  if (!isObjectLike(messageItem)) return false;
  if (messageItem.isMonotonic === true || messageItem.monotonic === true) return true;
  if (normalizeText(messageItem.monotonicState) === "monotonic") return true;
  if (normalizeText(messageItem.stopState) === "user_stopped") return true;
  const channelState = getMessageRuntimeChannelState(messageItem);
  const state = normalizeText(channelState.state);
  return isTerminalRunState(state) || isTerminalOutcome(messageItem.terminalOutcome);
}
function isPlainUserMessage(messageItem = {}) {
  if (!isUserMessage(messageItem)) return false;
  const type = normalizeText(messageItem.type);
  return !type || type === "message" || type === "user";
}
export function resolveMonotonicUserTarget(messageItem = {}, allMessages = []) {
  if (!isObjectLike(messageItem)) return null;
  if (isUserMessage(messageItem)) return messageItem;
  return findTurnUserMessage(getMessageTurnScopeId(messageItem), allMessages);
}

function isMonotonicSource(messageItem = {}) {
  return isTurnTerminalNotice(messageItem?.turnStatus?.status) || isMonotonicMessage(messageItem);
}

function hasAuthoritativeTerminalFact(messageItem = {}, context = {}) {
  const runtimeState = context?.messageRuntime?.state;
  return Boolean(getMessageTurnScopeId(messageItem)) && isTerminalRunState(runtimeState);
}

function canActOnLatestUser(userMessage, messages, context) {
  if (!isPlainUserMessage(userMessage)) return false;
  const userIndex = findMessageIdentityIndex(userMessage, messages);
  if (userIndex < 0) return false;
  for (let index = userIndex + 1; index < messages.length; index += 1)
    if (isPlainUserMessage(messages[index])) return false;
  const current = messages[userIndex];
  if (isMonotonicSource(current) || hasAuthoritativeTerminalFact(current, context)) return true;
  const scope = getMessageTurnScopeId(current);
  if (!scope) return userIndex === messages.length - 1;
  let hasReply = false;
  for (let index = 0; index < messages.length; index += 1) {
    const candidate = messages[index];
    if (!areTurnScopeIdsEquivalent(getMessageTurnScopeId(candidate), scope)) continue;
    if (index > userIndex) hasReply = true;
    if (!isUserMessage(candidate) && isMonotonicSource(candidate)) return true;
  }
  return !hasReply;
}

export function resolveMonotonicMessageActionProps(context = {}) {
  const messageItem = isObjectLike(context?.messageItem) ? context.messageItem : {};
  const allMessages = Array.isArray(context?.allMessages) ? context.allMessages : [];
  const monotonicUserTarget = resolveMonotonicUserTarget(messageItem, allMessages);
  const canDelete = isFunction(context?.deleteMonotonicMessage);
  const canResend = isFunction(context?.resendMonotonicMessage);
  return {
    visible: (canDelete || canResend) && canActOnLatestUser(messageItem, allMessages, context),
    disabled: context?.sending === true,
    messageItem: monotonicUserTarget || messageItem,
    onDelete: canDelete ? context.deleteMonotonicMessage : null,
    onResend: canResend ? context.resendMonotonicMessage : null,
    translate: isFunction(context?.translate) ? context.translate : (key = "") => key,
  };
}
