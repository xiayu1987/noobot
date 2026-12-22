/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { HumanMessage } from "@langchain/core/messages";
import {
  appendContextMessage,
  writeContextBlocks,
} from "@noobot/context-protocol/mutation/context";
import { createMessageUid } from "@noobot/session-protocol/message-identity";
import { writeContextMessageMetadata } from "@noobot/context-protocol/message/codec";
import {
  CONTEXT_RUNTIME_INJECTED_MESSAGE_TYPES,
  CONTEXT_INJECTED_MESSAGE_TYPE,
  orderTaskControlsAfterUserMeta,
} from "@noobot/context-protocol/policy/injected-message";
import { isCanonicalText, text } from "@noobot/shared/value";
import { requireActiveModelContext } from "../active-model-context.js";
import { buildHumanMessagesForUser } from "../../context/assembly/message-builder/user-meta.js";
import { projectSessionRecordToContextMessage } from "@noobot/context-protocol/message/session-projection";

function requireTurnContextStores({
  turnMessageStore,
  modelContext,
  dialogProcessId,
  turnScopeId,
  internalType,
}) {
  if (!turnMessageStore?.push || !modelContext || !dialogProcessId || !turnScopeId) {
    throw new Error("Turn context message requires canonical Turn identity and message stores");
  }
  if (!internalType) {
    throw new TypeError("Turn context message internalType is required");
  }
}

export function appendTurnRuntimeInjectedMessage({
  messageUid = createMessageUid(),
  taskControlKey = "",
  taskControlUserMessageUid = "",
  runtime = null,
  content = "",
  internalType = "",
} = {}) {
  const turnMessageStore = runtime?.currentTurnMessages;
  const modelContext = requireActiveModelContext(runtime);
  const { dialogProcessId, turnScopeId } = modelContext.activeTurnIdentity;
  const normalizedInternalType = text(internalType);
  if (!CONTEXT_RUNTIME_INJECTED_MESSAGE_TYPES.includes(normalizedInternalType)) {
    throw new TypeError(
      `Turn runtime injection requires a protocol-defined runtime type: ${normalizedInternalType}`,
    );
  }
  requireTurnContextStores({
    turnMessageStore,
    modelContext,
    dialogProcessId,
    turnScopeId,
    internalType: normalizedInternalType,
  });
  const persistedMessage = turnMessageStore.push({
    messageUid,
    role: "user",
    type: "message",
    chatPresentation: false,
    injectedMessage: true,
    injectedMessageType: normalizedInternalType,
    noobotInternalMessageType: normalizedInternalType,
    ...(taskControlKey ? { taskControlKey } : {}),
    ...(taskControlUserMessageUid ? { taskControlUserMessageUid } : {}),
    content: String(content || ""),
    dialogProcessId,
    turnScopeId,
  });
  appendContextMessage(
    modelContext,
    writeContextMessageMetadata(new HumanMessage({ content: persistedMessage.content }), {
      messageUid,
      dialogProcessId,
      turnScopeId,
      noobotInternalMessageType: normalizedInternalType,
      injectedMessage: true,
      injectedMessageType: normalizedInternalType,
      ...(taskControlKey ? { taskControlKey } : {}),
      ...(taskControlUserMessageUid ? { taskControlUserMessageUid } : {}),
    }),
    { block: "incremental" },
  );
  if (taskControlUserMessageUid)
    writeContextBlocks(modelContext, {
      incremental: orderTaskControlsAfterUserMeta(modelContext.messageBlocks.incremental),
    });
  return persistedMessage;
}

export function appendUserInterjectionMessage({ runtime = null, interjection = {} } = {}) {
  const turnMessageStore = runtime?.currentTurnMessages;
  const modelContext = requireActiveModelContext(runtime);
  const { dialogProcessId, turnScopeId } = modelContext.activeTurnIdentity;
  const messageUid = text(interjection?.messageUid);
  const content = text(interjection?.message);
  const { interjectionSequence, receivedAt } = interjection;
  requireTurnContextStores({
    turnMessageStore,
    modelContext,
    dialogProcessId,
    turnScopeId,
    internalType: CONTEXT_INJECTED_MESSAGE_TYPE.USER_INTERJECTION,
  });
  if (!messageUid || !content)
    throw new TypeError("User interjection identity and content are required");
  if (!Number.isInteger(interjectionSequence) || interjectionSequence <= 0)
    throw new TypeError("User interjection sequence must be a positive integer");
  if (!isCanonicalText(receivedAt)) throw new TypeError("User interjection receivedAt is required");
  const existing = turnMessageStore.readByUid(messageUid);
  if (existing) return existing;
  const persistedMessage = turnMessageStore.push({
    messageUid,
    role: "user",
    type: "message",
    chatPresentation: false,
    injectedMessage: true,
    injectedMessageType: CONTEXT_INJECTED_MESSAGE_TYPE.USER_INTERJECTION,
    noobotInternalMessageType: CONTEXT_INJECTED_MESSAGE_TYPE.USER_INTERJECTION,
    content,
    ts: receivedAt,
    interjectionSequence,
    userName: runtime.currentUserMessage?.userName,
    sessionId: runtime.systemRuntime.sessionId,
    parentSessionId: runtime.systemRuntime.parentSessionId,
    parentDialogProcessId: runtime.currentUserMessage?.parentDialogProcessId,
    dialogProcessId,
    turnScopeId,
  });
  for (const message of buildHumanMessagesForUser(
    runtime,
    projectSessionRecordToContextMessage(persistedMessage),
  ))
    appendContextMessage(modelContext, message, { block: "incremental" });
  return persistedMessage;
}
