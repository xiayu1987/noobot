/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { AIMessage, HumanMessage, SystemMessage, ToolMessage } from "@langchain/core/messages";
import {
  projectContextMessageModelMetadata,
  readContextMessageValue,
  resolveContextMessageRole,
  resolveContextMessageSummarized,
  resolveContextToolCallDeclarationId,
  resolveContextToolResultCallId,
  resolveContextToolCalls,
} from "@noobot/context-protocol/message/codec";
import { MESSAGE_ROLE } from "../../../bot/config/constants.js";
import { orderTaskControlsAfterUserMeta } from "@noobot/context-protocol/policy/injected-message";
import { toLangChainToolCalls } from "../../../models/adapters/langchain/context-message-adapter.js";
import {
  buildHumanMessageContent,
  buildHumanMessagesForUser,
  shouldBuildUserMetaForHistoryMessage,
  isDerivedUserMetaMessage,
} from "./user-meta.js";

function buildAssistantAdditionalKwargs(msg = {}) {
  const metadata = projectContextMessageModelMetadata(msg);
  const reasoning = readContextMessageValue(msg, "modelAdditionalKwargs")?.reasoning;
  return reasoning && typeof reasoning === "object" ? { ...metadata, reasoning } : metadata;
}

function resolveAssistantModelContent(msg = {}) {
  const rawModelContent = readContextMessageValue(msg, "rawModelContent");
  return typeof rawModelContent === "string" || Array.isArray(rawModelContent)
    ? rawModelContent
    : msg.content || "";
}

function indexToolCallDeclarations(toolCalls, byId) {
  for (const toolCall of toolCalls) {
    const id = resolveContextToolCallDeclarationId(toolCall);
    if (id) byId.set(id, toolCall);
  }
}

function prepareHistoryToolCalls(messages) {
  const toolCallsByMessage = new Map();
  const historyToolCallsById = new Map();
  for (const msg of messages) {
    if (resolveContextMessageSummarized(msg)) continue;
    if (resolveContextMessageRole(msg) !== MESSAGE_ROLE.ASSISTANT) continue;
    const toolCalls = toLangChainToolCalls(resolveContextToolCalls(msg));
    toolCallsByMessage.set(msg, toolCalls);
    indexToolCallDeclarations(toolCalls, historyToolCallsById);
  }
  return { toolCallsByMessage, historyToolCallsById };
}

function buildHistoryToolMessages(msg, historyToolCallsById) {
  const toolCallId = resolveContextToolResultCallId(msg);
  const declaration = historyToolCallsById.get(toolCallId);
  if (!declaration) return [];
  const { contextPolicy } = declaration;
  return [
    new ToolMessage({
      tool_call_id: toolCallId,
      content: msg.content,
      additional_kwargs: {
        ...projectContextMessageModelMetadata(msg),
        ...(contextPolicy ? { contextPolicy } : {}),
      },
    }),
  ];
}

export function buildHistoryMessages({ effectiveHistoryMessages = [], runtime = {} } = {}) {
  const history = [];
  const { toolCallsByMessage, historyToolCallsById } =
    prepareHistoryToolCalls(effectiveHistoryMessages);
  for (const msg of effectiveHistoryMessages) {
    if (resolveContextMessageSummarized(msg)) continue;
    if (isDerivedUserMetaMessage(msg)) continue;
    const role = resolveContextMessageRole(msg);
    if (role === MESSAGE_ROLE.SYSTEM) {
      history.push(
        new SystemMessage({
          content: msg.content || "",
          additional_kwargs: projectContextMessageModelMetadata(msg),
        }),
      );
      continue;
    }
    if (role === MESSAGE_ROLE.ASSISTANT) {
      const modelResponseMetadata = readContextMessageValue(msg, "modelResponseMetadata");
      const responseMetadata = Array.isArray(modelResponseMetadata?.output)
        ? { output: modelResponseMetadata.output }
        : {};
      history.push(
        new AIMessage({
          content: resolveAssistantModelContent(msg),
          tool_calls: toolCallsByMessage.get(msg),
          additional_kwargs: buildAssistantAdditionalKwargs(msg),
          response_metadata: responseMetadata,
        }),
      );
      continue;
    }
    if (role === MESSAGE_ROLE.TOOL) {
      history.push(...buildHistoryToolMessages(msg, historyToolCallsById));
      continue;
    }
    if (shouldBuildUserMetaForHistoryMessage(msg)) {
      history.push(...buildHumanMessagesForUser(runtime, msg));
    } else {
      history.push(
        new HumanMessage({
          content: buildHumanMessageContent(msg),
          additional_kwargs: projectContextMessageModelMetadata(msg),
        }),
      );
    }
  }
  return orderTaskControlsAfterUserMeta(history);
}
