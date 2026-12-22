/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { emitEvent } from "../../events/index.js";
import { HELP_TOOL_NAME } from "../../tools/collaboration/help-tool.js";
import {
  isManagedCall,
  startToolCallInTurn,
  settleStartedToolCallInTurn,
} from "../tool-execution/tool-runner.js";
import { runAgentRuntimeHook } from "../../extensions/hooks/index.js";
import { HOOK_PHASE_STATUS, HOOK_POINT } from "@noobot/hook-protocol";
import { buildHookContext } from "../hooks/hook-context-builder.js";
import { getSystemRuntimeFromRuntime } from "../../context/agent-context-accessor.js";
import { text } from "@noobot/shared/value";

function updateToolFailureState({ modelState, toolCallResult }) {
  if (toolCallResult.delivery?.kind === "accepted") return;
  const systemRuntime = getSystemRuntimeFromRuntime(modelState.runtime);
  const toolName = text(toolCallResult?.call?.name);
  if (!toolName) return;
  const nextFailureCount = toolCallResult?.success
    ? 0
    : systemRuntime.toolConsecutiveFailureCount + 1;
  systemRuntime.toolConsecutiveFailureCount = nextFailureCount;
}

export async function processToolResults({
  modelState,
  loopState,
  turn,
  calls,
  toolMap,
  stateCommitter,
}) {
  const { errorLogger } = loopState;
  const { runtime } = modelState;
  const { eventListener } = runtime;
  const systemRuntime = getSystemRuntimeFromRuntime(runtime);
  emitEvent(eventListener, "tool_calls_detected", { turn, count: calls.length });
  await runAgentRuntimeHook({
    runtime,
    point: HOOK_POINT.AGENT.BEFORE_TOOL_CALLS,
    context: buildHookContext(HOOK_POINT.AGENT.BEFORE_TOOL_CALLS, runtime, {
      phase: "tool_calls",
      status: HOOK_PHASE_STATUS.RUNNING,
      turn,
      toolCallCount: calls.length,
      calls,
      agentContext: modelState.agentContext,
    }),
  });

  const starts = await runtime.withCurrentTurnPersistenceBatch(() =>
    Promise.allSettled(
      calls.map(async (call) => {
        const tool = toolMap.get(call.name);
        return startToolCallInTurn({
          call,
          tool,
          turn,
          executionScope: "primary",
          errorLogger,
          runtime,
          agentContext: modelState.agentContext,
          abortSignal: runtime.abortSignal,
        });
      }),
    ),
  );
  const startErrors = starts
    .filter((entry) => entry.status === "rejected")
    .map((entry) => entry.reason);
  if (startErrors.length === 1) throw startErrors[0];
  if (startErrors.length > 1) {
    const [first] = startErrors;
    const sharedFailure =
      first instanceof Error &&
      first.code &&
      startErrors.every((error) => error?.code === first.code && error.message === first.message);
    const failure = new AggregateError(
      startErrors,
      sharedFailure ? first.message : "tool call start failed",
      { cause: first },
    );
    if (sharedFailure) failure.code = first.code;
    throw failure;
  }

  const settleBatch = () =>
    Promise.allSettled(starts.map(({ value }) => settleStartedToolCallInTurn(value)));

  const delivered = starts.some(({ value }) => isManagedCall(value)) ? await settleBatch() : null;
  const settlementErrors = [];
  const toolCallSettlements = [];
  const toolCallResults = [];
  await runtime.withCurrentTurnPersistenceBatch(async () => {
    const completed = delivered ?? (await settleBatch());
    for (const [resultIndex, entry] of completed.entries()) {
      if (entry.status === "rejected") {
        settlementErrors.push(entry.reason);
        continue;
      }
      const settlement = entry.value;
      const toolCallResult = settlement.result;
      toolCallSettlements.push(settlement);
      toolCallResults.push(toolCallResult);
      const call = calls[resultIndex];
      if (!call) throw new Error("tool result has no authoritative call in its execution batch");
      await stateCommitter.pushToolResult({
        call,
        toolResultText: String(toolCallResult?.toolResultText || ""),
        transferEnvelopes: toolCallResult.transferEnvelopes,
        resourceRefs: toolCallResult.resourceRefs,
        mutationRefs: toolCallResult.mutationRefs,
      });
      updateToolFailureState({ modelState, toolCallResult });
    }
  });
  if (settlementErrors.length > 0) {
    settlementErrors.push(
      ...toolCallSettlements
        .filter((entry) => entry.status === "rejected")
        .map((entry) => entry.error),
    );
  }
  if (settlementErrors.length === 1) throw settlementErrors[0];
  if (settlementErrors.length > 1)
    throw new AggregateError(settlementErrors, "tool call settlement failed");

  const hasHelpCall = toolCallResults.some((result) => text(result?.call?.name) === HELP_TOOL_NAME);

  await runtime.consumeUserInterjections();

  const rejectedSettlement = toolCallSettlements.find(
    (settlement) => settlement.status === "rejected",
  );
  if (rejectedSettlement) throw rejectedSettlement.error;

  if (hasHelpCall) {
    systemRuntime.toolConsecutiveFailureCount = 0;
  }
  await runAgentRuntimeHook({
    runtime,
    point: HOOK_POINT.AGENT.AFTER_TOOL_CALLS,
    context: buildHookContext(HOOK_POINT.AGENT.AFTER_TOOL_CALLS, runtime, {
      phase: "tool_calls",
      status: HOOK_PHASE_STATUS.SUCCESS,
      turn,
      toolCallCount: calls.length,
      calls,
      toolCallResults,
      hasHelpCall,
      agentContext: modelState.agentContext,
    }),
  });

  return {
    toolCallResults,
    hasHelpCall,
  };
}
