/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { appendCapabilityLog } from "../attachment-log-utils.js";
import { ensureHarnessBucket } from "../bucket-utils.js";
import { WORKFLOW_PARAMS } from "../../../../core/workflow-params.js";
import {
  createWorkflowDecisionDetail,
  requireWorkflowExecution,
} from "../../../../core/workflow-lifecycle-contract.js";
import { text, isObjectLike, requireFunctionDependencies } from "@noobot/shared/value";

const WORKFLOW_EVENTS = WORKFLOW_PARAMS.workflow.events;

function requireWorkflowLogs(ctx, domain) {
  const holder = ensureHarnessBucket(ctx);
  const logs = holder?.bucket.logs[domain];
  if (!Array.isArray(logs)) throw new TypeError(`invalid_workflow_log_domain:${domain}`);
  return logs;
}

function resolveEventErrorCode(eventName = "") {
  const normalized = text(eventName);
  if (!normalized) return "";
  if (normalized.endsWith("_failed") || normalized.endsWith("_error")) {
    return normalized.toUpperCase();
  }
  return "";
}

function resolveThrownErrorCode(error = null) {
  if (!isObjectLike(error)) return "";
  const code = text(error?.code || error?.name);
  if (!code) return "";
  return code
    .replaceAll(/[^a-zA-Z0-9]+/g, "_")
    .replaceAll(/^_+|_+$/g, "")
    .toUpperCase();
}

function resolveWorkflowExecutionMetrics(logs, startCursor) {
  let retryCount = 0;
  let errorCode = "";
  for (let index = startCursor; index < logs.length; index += 1) {
    const eventName = text(logs[index]?.event);
    if (!eventName) continue;
    if (eventName === WORKFLOW_EVENTS.reasoningRetryScheduled) {
      retryCount += 1;
      continue;
    }
    if (!errorCode) errorCode = resolveEventErrorCode(eventName);
  }
  return { retryCount, errorCode };
}

export async function runWorkflowLifecycle(ctx, { domain, point, mode, resolveDecision, execute }) {
  requireFunctionDependencies("runWorkflowLifecycle", { resolveDecision, execute });
  const logs = requireWorkflowLogs(ctx, domain);
  const startedAt = Date.now();
  const logCursor = logs.length;
  const decision = resolveDecision();
  const decisionDetail = createWorkflowDecisionDetail(decision);
  const contextDetail = { point, mode };
  appendCapabilityLog(ctx, {
    domain,
    event: WORKFLOW_EVENTS.priorityDecision,
    detail: { ...contextDetail, ...decisionDetail },
  });
  let execution = null;
  let caughtError = null;
  let metrics;
  try {
    execution = requireWorkflowExecution(await execute(decision));
  } catch (error) {
    caughtError = error;
    throw error;
  } finally {
    metrics = resolveWorkflowExecutionMetrics(logs, logCursor);
    appendCapabilityLog(ctx, {
      domain,
      event: WORKFLOW_EVENTS.executionResult,
      detail: {
        ...contextDetail,
        category: decisionDetail.category,
        chosenAction: decisionDetail.chosenAction,
        chosenReason: decisionDetail.chosenReason,
        chosenReasonLabel: decisionDetail.chosenReasonLabel,
        ...(execution === null
          ? { executionCompleted: false }
          : { ...execution, executionCompleted: true }),
        durationMs: Date.now() - startedAt,
        retryCount: metrics.retryCount,
        errorCode: metrics.errorCode || resolveThrownErrorCode(caughtError) || undefined,
      },
    });
  }
  return { decision, execution, metrics };
}
