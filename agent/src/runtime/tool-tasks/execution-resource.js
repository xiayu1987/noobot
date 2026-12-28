/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  processResourceMatches,
  ownedWindowsJob,
  terminateProcessTreeResource,
} from "@noobot/platform-compatibility/process";
import { requireBackgroundTaskResource } from "@noobot/session-protocol";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import {
  isDockerExecutionRunning,
  terminateDockerExecution,
} from "../../tools/execution/script-tool/docker-runner.js";

export async function executionResourceMatches(source) {
  const resource = requireBackgroundTaskResource(source);
  if (!resource) return false;
  if (resource.kind === "docker-exec")
    return (await isDockerExecutionRunning(resource)) || processResourceMatches(resource.process);
  return ownedWindowsJob(resource)?.active() ?? processResourceMatches(resource);
}

export async function terminateExecutionResource(source) {
  const resource = requireBackgroundTaskResource(source);
  if (!resource) throw new TypeError("Execution termination requires a resource identity");
  const stopProcess = () =>
    terminateProcessTreeResource(resource.kind === "docker-exec" ? resource.process : resource, {
      graceMs: TIME_THRESHOLDS.tools.processForceKillGraceMs,
      settleMs: TIME_THRESHOLDS.tools.processSettleGraceMs,
      controlTimeoutMs: TIME_THRESHOLDS.tools.processControlTimeoutMs,
    });
  if (resource.kind !== "docker-exec") return stopProcess();
  const results = await Promise.allSettled([terminateDockerExecution(resource), stopProcess()]);
  const failures = results.filter((result) => result.status === "rejected");
  if (failures.length)
    throw new AggregateError(
      failures.map((result) => result.reason),
      "Execution resource cleanup failed",
    );
  if (await executionResourceMatches(resource))
    throw new Error("Execution resource is still running after cleanup");
  return results[1].value;
}
