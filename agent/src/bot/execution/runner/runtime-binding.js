/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { reconcileUnownedTasks } from "../../../runtime/tool-tasks/task-supervisor.js";
import { emitEvent } from "../../../events/index.js";
import {
  bindAssistantMessageEventStream,
  emitMessageEvent,
} from "../../../events/message-event-stream.js";
import { MESSAGE_EVENT_TYPE } from "@noobot/event-protocol/message-event";
import { initializeCurrentTurnMessageEventProjection } from "../../../events/current-turn-message-event-projection.js";
import { applyRuntimeUserMessageAttachments } from "../../../artifacts/index.js";
import { getAgentContextEnvelope } from "../../../context/agent-context-accessor.js";
import { syncLifecycleRuntimeState } from "../../../runtime/lifecycle/state-machine.js";
import { initializeAgentModelHost } from "../../../runtime/model-port-host.js";
import { buildAgentTransportConsumption } from "./agent-transport-consumption.js";
import { bindCurrentTurnPersistence } from "./current-turn-persistence.js";
import { appendUserInterjectionMessage } from "../../../runtime/turn/turn-context-message-appender.js";
import { appendTaskControls, planTaskControls } from "../../../runtime/tool-tasks/task-controls.js";
import { text, isObjectLike } from "@noobot/shared/value";
import { projectWorkflowNodeOwnership } from "@noobot/session-protocol/execution-lifecycle";

function projectUserPresentationMessage({
  currentUserMessage,
  sessionId,
  parentSessionId,
  dialogProcessId,
  parentDialogProcessId,
  turnScopeId,
}) {
  return {
    messageUid: currentUserMessage.messageUid,
    userMessageId: currentUserMessage.userMessageId,
    sessionId,
    parentSessionId,
    dialogProcessId,
    parentDialogProcessId,
    turnScopeId,
    role: "user",
    type: currentUserMessage.type,
    content: currentUserMessage.content,
    attachments: currentUserMessage.attachments.map((attachment) => ({ ...attachment })),
    messageOrigin: currentUserMessage.messageOrigin,
    ts: currentUserMessage.ts,
  };
}

export async function bindAgentDispatchRuntime({
  runtimeAgentContext,
  lifecycle,
  presentationMessageId,
  userMessageAttachments,
  appendAgentMessages,
  commitSummaryCheckpoint,
  userId,
  sessionId,
  parentSessionId,
  dialogProcessId,
  parentDialogProcessId,
  turnScopeId,
  eventListener,
  persistenceScope,
  sessionDir,
  normalizedMessage,
  requestedAttachments,
  canonicalAttachments,
  currentUserMessage,
  resolvedRunConfig,
  pluginActivationScope,
  userInterjectionPort,
  committedTurnResult,
}) {
  const dispatchRuntime = runtimeAgentContext?.bindings?.runtime;
  if (!isObjectLike(dispatchRuntime)) {
    throw new TypeError("agent dispatch binding requires runtimeAgentContext.bindings.runtime");
  }

  dispatchRuntime.eventListener = eventListener;
  dispatchRuntime.systemRuntime.sessionDir = text(sessionDir);
  dispatchRuntime.systemRuntime.pluginActivationScope = pluginActivationScope;
  if (dispatchRuntime.systemRuntime.sessionDir)
    await reconcileUnownedTasks(dispatchRuntime.systemRuntime);
  dispatchRuntime.currentUserMessage = currentUserMessage;
  dispatchRuntime.userInterjectionPort = userInterjectionPort;

  initializeAgentModelHost({
    runtime: dispatchRuntime,
    invocationIdentity: getAgentContextEnvelope(runtimeAgentContext).identity,
  });
  bindAssistantMessageEventStream(dispatchRuntime, {
    presentationMessageId,
    parentSessionId,
    workflowNodeOwnership: projectWorkflowNodeOwnership(lifecycle.origin),
  });
  applyRuntimeUserMessageAttachments(dispatchRuntime, userMessageAttachments);
  syncLifecycleRuntimeState(dispatchRuntime, lifecycle);
  initializeCurrentTurnMessageEventProjection(dispatchRuntime);
  await emitMessageEvent(
    { eventListener, runtime: dispatchRuntime },
    MESSAGE_EVENT_TYPE.TURN_PRESENTATION_COMMITTED,
    {
      presentation: {
        userMessage: projectUserPresentationMessage({
          currentUserMessage,
          sessionId,
          parentSessionId,
          dialogProcessId,
          parentDialogProcessId,
          turnScopeId,
        }),
        assistantMessage: {
          presentationMessageId,
          sessionId,
          parentSessionId,
          dialogProcessId,
          parentDialogProcessId,
          turnScopeId,
          role: "assistant",
          type: "message",
          chatPresentation: true,
          workspaceRootDirectory: dispatchRuntime.workspaceRootDirectory,
          content: "",
          attachments: [],
        },
      },
    },
  );
  emitEvent(
    eventListener,
    "agent_transport_parameters_consumed",
    buildAgentTransportConsumption({
      transportCommand: resolvedRunConfig?.transportCommand,
      identity: {
        sessionId,
        parentSessionId,
        dialogProcessId,
        parentDialogProcessId,
        turnScopeId,
      },
      normalizedMessage,
      requestedAttachments,
      canonicalAttachments,
      currentUserMessage,
      resolvedRunConfig,
      committedTurnResult,
      dispatchRuntime,
    }),
  );
  bindCurrentTurnPersistence({
    dispatchRuntime,
    appendAgentMessages,
    commitSummaryCheckpoint,
    userId,
    sessionId,
    dialogProcessId,
    parentDialogProcessId,
    turnScopeId,
    eventListener,
    persistenceScope,
  });
  dispatchRuntime.consumeUserInterjections = async () => {
    if (!dispatchRuntime.userInterjectionPort) return [];
    return dispatchRuntime.userInterjectionPort.consume(async (interjections) => {
      await dispatchRuntime.withCurrentTurnPersistenceBatch(async () => {
        for (const interjection of interjections) {
          appendUserInterjectionMessage({ runtime: dispatchRuntime, interjection });
          appendTaskControls(
            dispatchRuntime,
            await planTaskControls(dispatchRuntime, { userMessageUid: interjection.messageUid }),
          );
        }
        await dispatchRuntime.persistCurrentTurnMessages();
      });
    });
  };
  dispatchRuntime.sealUserInterjectionQueueIfEmpty = () =>
    dispatchRuntime.userInterjectionPort?.sealIfEmpty?.() !== false;
  return dispatchRuntime;
}
