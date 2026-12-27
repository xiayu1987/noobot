/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { storeToRefs } from "pinia";
import { useChatStore } from "../stores/useChatStore.js";
import { useLocale } from "../../../shared/i18n/useLocale.js";
import {
  AGENT_COMMAND,
  createInteractionResponseCommand,
  selectAgentCommandIdentity,
} from "@noobot/agent-transport-protocol";
import { logThinkingReplayDebug } from "../../debug/loggers/thinkingReplayDebugLogger.js";
import { text, isCanonicalText, requireFunctionDependencies } from "@noobot/shared/value";

export function useAgentInteraction({ encryptPayloadBySessionId, sendJson }) {
  requireFunctionDependencies("useAgentInteraction", { encryptPayloadBySessionId, sendJson });
  const { translate } = useLocale();
  const chatStore = useChatStore();
  const {
    pendingInteractionRequest,
    pendingInteractionRequests,
    interactionSubmitting,
    activeSessionId,
  } = storeToRefs(chatStore);

  function logQueueChange(removed) {
    logThinkingReplayDebug("frontend.interaction.queueChanged", {
      sessionId: text(activeSessionId.value),
      removed,
      pendingCount: pendingInteractionRequests.value.length,
    });
  }

  function settleInteractions(matches) {
    const removed = chatStore.settleInteractions(matches);
    if (removed) logQueueChange(removed);
    return removed > 0;
  }

  function clearPendingInteraction(target) {
    if (Object.hasOwn(target, "requestId")) {
      if (!isCanonicalText(target.requestId)) throw new TypeError("Invalid interaction requestId");
      return settleInteractions((item) => item.requestId === target.requestId);
    }
    const { channelSessionId, turnScopeIds } = target;
    if (!isCanonicalText(channelSessionId)) throw new TypeError("Invalid interaction channel");
    if (!Object.hasOwn(target, "turnScopeIds"))
      return settleInteractions((item) => item.channelSessionId === channelSessionId);
    if (!Array.isArray(turnScopeIds) || !turnScopeIds.every((id) => isCanonicalText(id)))
      throw new TypeError("Invalid interaction turnScopeIds");
    const turns = new Set(turnScopeIds);
    return settleInteractions(
      (item) => item.channelSessionId === channelSessionId && turns.has(item.turnScopeId),
    );
  }

  function clearPendingInteractionIfObsolete({ requestId }) {
    return clearPendingInteraction({ requestId });
  }

  function setPendingInteractionRequest(request, { fromPendingSnapshot = false } = {}) {
    if (!isCanonicalText(request?.requestId) || !isCanonicalText(request?.channelSessionId)) {
      throw new TypeError("Interaction requires requestId and channelSessionId");
    }
    if (chatStore.hasInteractionSubmission(request.requestId)) {
      if (!fromPendingSnapshot) return;
      chatStore.clearInteractionSubmission(request.requestId);
    }
    logThinkingReplayDebug("frontend.interaction.requestMaterialization", {
      sessionId: text(request?.sessionId),
      channelSessionId: text(request?.channelSessionId),
      dialogProcessId: text(request?.dialogProcessId),
      turnScopeId: text(request?.turnScopeId),
      requestId: request.requestId,
      source: "authoritative-replay-or-stream",
    });
    const queue = pendingInteractionRequests.value;
    const index = queue.findIndex((item) => item.requestId === request.requestId);
    if (index < 0) queue.push(request);
    else queue[index] = request;
  }

  function submitInteractionResponse(response = {}) {
    const request = pendingInteractionRequest.value;
    if (interactionSubmitting.value || !request?.requestId) {
      throw new Error(translate("infra.interactionChannelUnavailable"));
    }
    interactionSubmitting.value = true;
    try {
      const requireEncryption = request?.requireEncryption === true;
      const sessionId = text(request?.sessionId);
      if (requireEncryption && !sessionId) {
        throw new Error(translate("infra.interactionChannelUnavailable"));
      }
      const responsePayload = requireEncryption
        ? { encrypted: true, payload: encryptPayloadBySessionId(response, sessionId) }
        : response;
      sendJson(
        createInteractionResponseCommand({
          identity: selectAgentCommandIdentity(AGENT_COMMAND.INTERACTION_RESPONSE, request),
          interaction: { requestId: request.requestId, response: responsePayload },
        }),
      );
      if (chatStore.recordInteractionSubmission(request)) logQueueChange(1);
    } finally {
      interactionSubmitting.value = false;
    }
  }

  return {
    pendingInteractionRequest,
    pendingInteractionRequests,
    interactionSubmitting,
    clearPendingInteraction,
    clearPendingInteractionIfObsolete,
    setPendingInteractionRequest,
    submitInteractionResponse,
  };
}
