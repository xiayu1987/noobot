/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { randomUUID } from "node:crypto";
import {
  advanceWorkflowInstance,
  createWorkflowInstance,
  releaseWorkflowInstance,
  resolveWorkflowUpstreamActionSteps,
} from "../../workflow/adapter.js";
import { isWorkflowAbortError, throwIfWorkflowAborted } from "../hooks/runtime.js";
import { resolveSemanticNodeForPendingStep, runNodeAgent } from "../hooks/node-agent.js";
import { buildWorkflowUpstreamAttachmentResults } from "../hooks/node-upstream-messages.js";
import {
  resolveSubSessionFinalOutput,
  stripHarnessReviewAppendix,
  truncateWorkflowResultText,
} from "../hooks/persistence.js";
import { WORKFLOW_NODE_STATUS } from "./node-state-repository.js";
import {
  commitAndPublishWorkflowNodeState,
  resolveCommittedChildTerminal,
  CHILD_TERMINAL_RECEIPT_INVALID_CODE,
  settleUnstartedWorkflowNodes,
} from "./node-state-commit.js";
import { isCanonicalText, text } from "@noobot/shared/value";

function resolveStepItemRefs(item) {
  const { step, subSession, nodeIdentity } = item;
  return {
    step,
    subSession,
    workflowRunId: nodeIdentity.workflowRunId,
    nodeExecutionId: nodeIdentity.nodeExecutionId,
    commandId: nodeIdentity.commandId,
    turnScopeId: nodeIdentity.turnScopeId,
    nodeSessionId: nodeIdentity.nodeSessionId,
    actionNodeStateId: step.actionNodeStateId,
    stepId: step.stepId,
    stepIndex: step.stepIndex,
    transferEnvelopes: item.transferEnvelopes,
  };
}

function buildNodeAgentRunRecord({ item, snapshot, transitions, parallelWave }) {
  const refs = resolveStepItemRefs(item);
  return {
    transition: transitions,
    step: item.step,
    workflowRunId: refs.workflowRunId,
    nodeExecutionId: refs.nodeExecutionId,
    commandId: refs.commandId,
    turnScopeId: refs.turnScopeId,
    nodeSessionId: refs.nodeSessionId,
    actionNodeStateId: refs.actionNodeStateId,
    stepId: refs.stepId,
    stepIndex: refs.stepIndex,
    nodeResultText: truncateWorkflowResultText(
      stripHarnessReviewAppendix(resolveSubSessionFinalOutput(refs.subSession)),
      4000,
    ),
    nodeResultTransferEnvelopes: refs.transferEnvelopes,
    upstreamNodeResults: item.upstreamNodeResults,
    parallelWave,
    waveOrder: item.order,
    pendingStepCount: snapshot.pendingStepCount,
  };
}

function rememberCompletedStepResult({ completedStepResults, item, semantic, transitions }) {
  const refs = resolveStepItemRefs(item);
  const semanticNode = resolveSemanticNodeForPendingStep({ semantic, pendingStep: refs.step });
  completedStepResults.set(refs.stepId, {
    transition: transitions,
    nodeTask: semanticNode.task,
    nodeSessionId: refs.nodeSessionId,
    transferEnvelopes: refs.transferEnvelopes,
  });
}

function commitWaveNodeState({ repository, node, ctx, ...fields }) {
  return commitAndPublishWorkflowNodeState({
    repository,
    ctx,
    transition: {
      workflowRunId: node.workflowRunId,
      nodeExecutionId: node.nodeExecutionId,
      expectedRevision: node.revision,
      ...fields,
    },
  });
}

function buildChildTerminalError(childTerminal = {}) {
  if (childTerminal.nodeStatus === WORKFLOW_NODE_STATUS.FAILED) {
    const { failure } = childTerminal.lifecycle;
    const error = new Error(failure.message);
    error.code = failure.code;
    error.failure = failure;
    return error;
  }
  if (childTerminal.nodeStatus === WORKFLOW_NODE_STATUS.STOPPED) {
    const error = new Error(`child execution reached ${childTerminal.lifecycle.state}`);
    error.name = "AbortError";
    error.code = "WORKFLOW_CHILD_TERMINAL_FAILURE";
    return error;
  }
  return null;
}

function toChildTerminalFailure({ nodeStatus, lifecycle }) {
  if (nodeStatus === WORKFLOW_NODE_STATUS.FAILED) {
    return {
      source: "child_execution",
      code: lifecycle.failure.code,
      message: lifecycle.failure.message,
    };
  }
  if (nodeStatus === WORKFLOW_NODE_STATUS.STOPPED) {
    return {
      source: "child_execution",
      code: "WORKFLOW_CHILD_STOPPED",
      message: `child execution reached ${lifecycle.state}`,
    };
  }
  return undefined;
}

async function commitWaveChildTerminal({ repository, node, ctx, childTerminal }) {
  await commitWaveNodeState({
    repository,
    node,
    ctx,
    status: childTerminal.nodeStatus,
    failure: toChildTerminalFailure(childTerminal),
  });
  const terminalError = buildChildTerminalError(childTerminal);
  if (terminalError) throw terminalError;
}

const UNCODED_NODE_FAILURE_CODE = "WORKFLOW_NODE_EXECUTION_FAILED";

function toWaveNodeFailure(error) {
  return {
    source: error.code === CHILD_TERMINAL_RECEIPT_INVALID_CODE ? "workflow" : "workflow_node_agent",
    code: isCanonicalText(error.code) ? error.code : UNCODED_NODE_FAILURE_CODE,
    message: error.message,
  };
}

async function commitWaveNodeFailure({ error, repository, node, ctx, signal }) {
  const stopped = isWorkflowAbortError(error, signal);
  await commitWaveNodeState({
    repository,
    node,
    ctx,
    status: stopped ? WORKFLOW_NODE_STATUS.STOPPED : WORKFLOW_NODE_STATUS.FAILED,
    failure: toWaveNodeFailure(error),
  });
}

async function runWaveStep({
  step,
  idx,
  hookManager,
  options,
  ctx,
  signal,
  semantic,
  instanceId,
  completedStepResults,
  repository,
  transitions,
} = {}) {
  throwIfWorkflowAborted(signal);
  const upstreamActionSteps = resolveWorkflowUpstreamActionSteps({
    instanceId,
    stepId: step.stepId,
  });
  const upstreamNodeResults = buildWorkflowUpstreamAttachmentResults({
    upstreamActionSteps,
    completedStepResults,
  });
  const current = await repository.getNodeById({ workflowRunId: instanceId, nodeId: step.nodeId });
  throwIfWorkflowAborted(signal);
  const { node: nodeIdentity } = await commitWaveNodeState({
    repository,
    node: current,
    ctx,
    status: WORKFLOW_NODE_STATUS.RUNNING,
    nodeSessionId: randomUUID(),
  });
  let action;
  let childTerminal;
  try {
    action = await runNodeAgent({
      hookManager,
      options,
      ctx,
      signal,
      pendingStep: step,
      semantic,
      nodeIdentity,
      transition: transitions + idx + 1,
      upstreamNodeResults,
    });
    throwIfWorkflowAborted(signal);
    childTerminal = resolveCommittedChildTerminal(
      action.subSession,
      nodeIdentity.activeChildExecutionId,
    );
  } catch (error) {
    await commitWaveNodeFailure({ error, repository, node: nodeIdentity, ctx, signal });
    throw error;
  }
  await commitWaveChildTerminal({ repository, node: nodeIdentity, ctx, childTerminal });
  return {
    step,
    action: action.action,
    subSession: action.subSession,
    transferEnvelopes: action.transferEnvelopes,
    nodeIdentity,
    upstreamNodeResults,
    order: idx,
  };
}

async function runWave(steps, input) {
  const settled = await Promise.allSettled(
    steps.map((step, idx) => runWaveStep({ ...input, step, idx })),
  );
  const rejected = settled.find((item) => item.status === "rejected");
  if (rejected) throw rejected.reason;
  return settled.map((item) => item.value).sort((a, b) => b.step.index - a.step.index);
}

export async function runWorkflowExecution({
  hookManager,
  options,
  ctx,
  signal,
  semantic,
  workflowRunId,
}) {
  const instanceId = text(workflowRunId);
  if (!instanceId) throw new Error("workflowRunId is required");
  throwIfWorkflowAborted(signal);
  let snapshot = createWorkflowInstance({
    instanceId,
    semantic,
    options,
    meta: {
      userId: ctx.userId,
      sessionId: ctx.sessionId,
      dialogProcessId: ctx.dialogProcessId,
    },
  });
  const {
    maxAutoTransitions: maxTransitions,
    maxParallelNodeAgents,
    parallelNodeExecution: parallelEnabled,
    workflowNodeStateRepository: repository,
  } = options;
  const nodeAgentRuns = [];
  const completedStepResults = new Map();
  const concurrency = parallelEnabled ? maxParallelNodeAgents : 1;
  let parallelWave = 0;
  let transitions = 0;

  try {
    while (!snapshot.completed && transitions < maxTransitions) {
      throwIfWorkflowAborted(signal);
      parallelWave += Number(parallelEnabled);
      const waveSteps = snapshot.pendingSteps.slice(
        0,
        Math.min(concurrency, maxTransitions - transitions),
      );
      const actionQueue = await runWave(waveSteps, {
        hookManager,
        options,
        ctx,
        signal,
        semantic,
        instanceId,
        completedStepResults,
        repository,
        transitions,
      });
      throwIfWorkflowAborted(signal);
      for (const item of actionQueue) {
        throwIfWorkflowAborted(signal);
        if (snapshot.completed) break;
        snapshot = advanceWorkflowInstance({
          instanceId,
          action: { type: item.action.type, stepId: item.step.stepId },
        });
        transitions += 1;
        nodeAgentRuns.push(buildNodeAgentRunRecord({ item, snapshot, transitions, parallelWave }));
        rememberCompletedStepResult({
          completedStepResults,
          item,
          semantic,
          transitions,
        });
      }
    }
    throwIfWorkflowAborted(signal);
    const execution = {
      started: true,
      autoTransitions: transitions,
      completed: snapshot.completed,
      pendingStepCount: snapshot.pendingStepCount,
      actionRecords: snapshot.actionRecords,
      nodeAgentRuns,
    };
    return {
      execution,
      nodeAgentRuns,
      nodeStateSnapshot: await repository.getSnapshot({ workflowRunId: instanceId }),
    };
  } catch (error) {
    await settleUnstartedWorkflowNodes({
      repository,
      workflowRunId: instanceId,
      ctx,
      status: isWorkflowAbortError(error, signal)
        ? WORKFLOW_NODE_STATUS.STOPPED
        : WORKFLOW_NODE_STATUS.SKIPPED,
    });
    throw error;
  } finally {
    releaseWorkflowInstance({ instanceId });
  }
}
