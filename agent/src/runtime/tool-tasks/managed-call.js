/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { taskDescription, taskQueryCommand } from "./task-presentation.js";
import { EventEmitter } from "node:events";
import { AGENT_RUN_EVENT, emitEvent } from "../../events/index.js";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { BACKGROUND_TASK_STATE as state } from "@noobot/session-protocol";
import { SCRIPT_TERMINATION } from "@noobot/execution-isolation-protocol";
import { tEngine } from "../i18n-adapter.js";
import { superviseExecution } from "./task-supervisor.js";
import { executionResourceMatches, terminateExecutionResource } from "./execution-resource.js";
import { RUNTIME_CONTEXT_INPUT_FIELDS } from "../runtime-context-factory.js";

function createManagedExecutionRuntime(runtime, signal) {
  return {
    ...Object.fromEntries(RUNTIME_CONTEXT_INPUT_FIELDS.map((field) => [field, runtime[field]])),
    runConfig: { ...runtime.runConfig },
    systemRuntime: {
      ...runtime.systemRuntime,
      messageEventStream: { ...runtime.systemRuntime.messageEventStream },
    },
    abortSignal: signal,
    hookManager: runtime.hookManager,
    activeMessageContext: null,
    projectCurrentTurnMessageEvent: runtime.projectCurrentTurnMessageEvent,
  };
}

async function outcome(settlement, resource) {
  const { toolResultText, resourceRefs, mutationRefs, transferEnvelopes, success } =
    settlement.result;
  const output = JSON.parse(toolResultText);
  let status = success ? state.SUCCEEDED : state.FAILED;
  if (output.termination === SCRIPT_TERMINATION.ABORTED) status = state.CANCELLED;
  if (output.termination === SCRIPT_TERMINATION.TIMEOUT) status = state.FAILED;
  if (settlement.status === "rejected" && settlement.result.failureReason === "aborted") {
    if (resource && (await executionResourceMatches(resource))) {
      await terminateExecutionResource(resource);
    }
    status = state.CANCELLED;
  }
  return { status, settlement, result: { output, resourceRefs, mutationRefs, transferEnvelopes } };
}

export async function deliverManagedCall(options, settle, budget = TIME_THRESHOLDS.tools) {
  const { runtime, call, abortSignal } = options;
  const releasePluginLease = runtime.systemRuntime.pluginActivationScope?.retain();
  let leaseTransferred = false;
  const scope = { ...runtime.systemRuntime, toolCallId: call.id, toolName: call.name };
  const { title, purpose } = taskDescription(call.name, call.args);
  scope.taskPurpose = purpose;
  scope.taskTitle = title;
  const events = new EventEmitter();
  events.on("error", (error) => process.emitWarning(error));
  const controller = new AbortController();
  const executionRuntime = createManagedExecutionRuntime(runtime, controller.signal);
  const managedExecution = {
    signal: controller.signal,
    backgrounded: false,
  };
  const cancel = () => controller.abort(abortSignal?.reason);
  try {
    abortSignal?.throwIfAborted();
    abortSignal?.addEventListener("abort", cancel, { once: true });
    abortSignal?.throwIfAborted();
    const delivery = await superviseExecution({
      scope,
      events,
      foregroundMs: budget.foregroundWaitMs,
      overdueMs: budget.backgroundOverdueMs,
      execution: {
        owner: runtime.botManager?.taskOwner,
        release: releasePluginLease,
        accept() {
          managedExecution.backgrounded = true;
          delete executionRuntime.projectCurrentTurnMessageEvent;
        },
        start({ onResource, onOutput, onProgress } = {}) {
          let stop;
          managedExecution.registerControl = (fn) => {
            stop = fn;
          };
          managedExecution.onOutput = onOutput;
          managedExecution.onProgress = onProgress;
          const ready = Promise.withResolvers();
          let executionResource;

          managedExecution.begin = ready.resolve;
          managedExecution.registerResource = (resource, cwd) => {
            executionResource = resource;
            onResource?.(resource, cwd);
            ready.resolve(resource);
          };
          const completion = Promise.resolve()
            .then(() =>
              settle({
                ...options,
                runtime: executionRuntime,
                agentContext: {
                  ...options.agentContext,
                  bindings: { ...options.agentContext?.bindings, runtime: executionRuntime },
                },
                abortSignal: controller.signal,
                managedExecution,
              }),
            )
            .then((settlement) => outcome(settlement, executionResource));
          leaseTransferred = true;
          return {
            completion,
            ready: ready.promise,
            cancel: (force) => (managedExecution.backgrounded && stop ? stop(force) : cancel()),
          };
        },
      },
    });
    if (delivery.kind === "completed") return delivery.outcome.settlement;
    await emitEvent(runtime.eventListener, AGENT_RUN_EVENT.TASK_HANDOFF, {
      sessionId: delivery.task.sessionId,
      task: delivery.task,
    });
    return {
      status: "fulfilled",
      error: null,
      result: {
        call,
        delivery,
        resourceRefs: [],
        mutationRefs: [],
        transferEnvelopes: [],
        toolResultText: JSON.stringify({
          toolName: call.name,
          kind: delivery.kind,
          taskId: delivery.taskId,
          acceptedAt: delivery.acceptedAt,
          message: tEngine(runtime, "managedCallTransferred"),
          query: taskQueryCommand(runtime, delivery.taskId),
        }),
      },
    };
  } finally {
    if (!leaseTransferred) releasePluginLease?.();
    abortSignal?.removeEventListener("abort", cancel);
  }
}
