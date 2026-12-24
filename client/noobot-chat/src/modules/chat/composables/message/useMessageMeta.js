/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { computed } from "vue";
import { getMessageTurnScopeId } from "../../model/messageIdentity.js";
import { storeToRefs } from "pinia";
import { useChatStore } from "../../stores/useChatStore.js";
import {
  resolveTurnRuntimeByScope,
  turnRuntimeDisplayState,
} from "../../runtime/run-state-machine/turnRuntimeRegistry.js";
import { STATUS_STEP_STAGE } from "../../runtime/sessionRunStateMachine.js";
import { resolveStatusStepPresentation } from "../../model/messagePresentation.js";
import { text } from "@noobot/shared/value";

export function useMessageMeta({ getMessageItem = () => ({}), getRuntimeView = null } = {}) {
  const { turnRuntimeRegistry } = storeToRefs(useChatStore());
  const messageModelLabel = computed(() => {
    const messageItem = getMessageItem() || {};
    const modelRuns = Array.isArray(messageItem?.modelRuns)
      ? messageItem.modelRuns.filter((runLabel) => text(runLabel))
      : [];
    if (modelRuns.length) return modelRuns.join(" -> ");
    const modelAlias = text(messageItem?.modelAlias);
    const modelName = text(messageItem?.modelName);
    if (modelAlias && modelName) return `${modelAlias} (${modelName})`;
    return modelAlias || modelName || "";
  });

  const statusStepState = computed(() => {
    const messageItem = getMessageItem() || {};
    const turnScopeId = text(messageItem?.statusTurnScopeId) || getMessageTurnScopeId(messageItem);
    const turnRuntime = resolveTurnRuntimeByScope(turnRuntimeRegistry.value, turnScopeId, {
      sessionId: text(messageItem?.sessionId),
    });
    const projectedRuntime =
      typeof getRuntimeView === "function" ? getRuntimeView(messageItem) : null;
    if (projectedRuntime && projectedRuntime.running === true && !projectedRuntime.terminal) {
      return (
        resolveStatusStepPresentation({
          turnRuntime: projectedRuntime,
          runtimeDisplayState: projectedRuntime.displayState,
          projectedState: messageItem?.projectedStatusStepState,
        }).displayState || STATUS_STEP_STAGE.SENDING
      );
    }
    return resolveStatusStepPresentation({
      turnRuntime,
      runtimeDisplayState: turnRuntime ? turnRuntimeDisplayState(turnRuntime) : "",
      projectedState: messageItem?.projectedStatusStepState,
    }).displayState;
  });

  return {
    messageModelLabel,
    statusStepState,
  };
}
