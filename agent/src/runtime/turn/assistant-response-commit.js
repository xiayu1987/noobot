/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { requireCurrentTurnMessagesStore } from "./current-turn-ledger.js";
import { createStateCommitter } from "../tool-execution/state-committer.js";
import { persistModelGeneratedArtifacts } from "../../artifacts/runtime/artifact-service.js";
import { resolveCurrentModelInfo } from "../../models/runtime/current-model-info.js";
import { appendContextMessage } from "@noobot/context-protocol/mutation/context";
import { MESSAGE_TYPE, TOOL_CALL_MESSAGE_TYPE } from "@noobot/session-protocol";
import { createMessageUid } from "@noobot/session-protocol/message-identity";
import {
  buildAssistantModelMessageForToolCalls,
  formatToolCallsForStorage,
} from "./tool-call-message.js";

export async function commitAssistantResponse({
  modelState,
  modelContext,
  loopState,
  modelResponse,
  calls,
  modelMessageId,
  presentationMessageId,
}) {
  const { currentTurnMessages, traces } = loopState;
  const { runtime } = modelState;
  const { dialogProcessId } = modelContext.activeTurnIdentity;
  const { eventListener } = runtime;
  const { content, text, responseReasoning, responseOutput, finishReason, usage } = modelResponse;
  const messageUid = createMessageUid();
  appendContextMessage(
    modelContext,
    buildAssistantModelMessageForToolCalls({
      ai: modelResponse,
      contentText: text,
      toolCalls: calls,
      messageUid,
      modelMessageId,
    }),
    { block: "incremental" },
  );

  const turnMessageStore = requireCurrentTurnMessagesStore(currentTurnMessages);
  const currentModelInfo = resolveCurrentModelInfo(modelState);
  const stateCommitter = createStateCommitter({
    modelContext,
    traces,
    turnMessageStore,
    dialogProcessId,
    runtime,
    agentContext: modelState.agentContext,
  });

  const hasToolCalls = calls.length > 0;
  await stateCommitter.pushAssistantMessage({
    content: text,
    rawModelContent: content,
    modelAdditionalKwargs: responseReasoning ? { reasoning: responseReasoning } : null,
    modelResponseMetadata: {
      ...(responseOutput ? { output: responseOutput } : {}),
      ...(finishReason ? { finishReason } : {}),
      ...(usage ? { usage } : {}),
    },
    type: hasToolCalls ? TOOL_CALL_MESSAGE_TYPE : MESSAGE_TYPE,
    toolCalls: hasToolCalls ? formatToolCallsForStorage(calls) : undefined,
    ...currentModelInfo,
    modelMessageId,
    messageUid,
    presentationMessageId,
    chatPresentation: !hasToolCalls,
    attachments: await persistModelGeneratedArtifacts({
      aiContent: content,
      runtime,
      eventListener,
      dialogProcessId,
      modelMessageId,
    }),
  });

  return { stateCommitter, turnMessageStore, currentModelInfo };
}
