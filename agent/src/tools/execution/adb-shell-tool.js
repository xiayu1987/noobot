/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { resolveWorkspaceAccess } from "@noobot/execution-isolation-protocol";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { ADB_EXECUTION_TIME, TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { rm, writeFile } from "node:fs/promises";
import path from "@noobot/path-resolver";
import { isSandboxExecutionView, resolveToolExecutionPolicy } from "../../config/index.js";
import { getRuntimeFromAgentContext } from "../../context/agent-context-accessor.js";
import { isSuperUserAgentContext } from "../../shared/utils/super-user.js";
import { structuredTool } from "../core/structured-tool.js";
import { tTool } from "../core/tool-i18n.js";
import { toToolJsonResult } from "../core/tool-json-result.js";
import { TOOL_NAME } from "../constants/index.js";
import { bridgeDirectory, enqueueExecution, readBridgeStatus } from "./runtime/android-bridge.js";

const name = TOOL_NAME.EXECUTE_ADB_SHELL;
function authorizedPolicy(agentContext) {
  const runtime = getRuntimeFromAgentContext(agentContext);
  const policy = resolveToolExecutionPolicy({ toolName: name, globalConfig: runtime.globalConfig });
  return isSuperUserAgentContext(agentContext) && !isSandboxExecutionView(policy.view)
    ? policy
    : null;
}

async function waitForResult(task, session, signal) {
  const timing = TIME_THRESHOLDS.androidExecution;
  const until = task.expiresAt + ADB_EXECUTION_TIME.commandMs + timing.bridgeMs;
  while (Date.now() < until) {
    signal?.throwIfAborted();
    const result = await task.inspect();
    if (result) {
      const state = result.exitCode === 0 && !result.error ? "completed" : "failed";
      return { ...result, id: task.id, state };
    }
    const status = await readBridgeStatus();
    if (status.adbSession !== session || !status.adbReady) break;
    await delay(timing.monitorMs, undefined, { signal });
  }
  return { id: task.id, state: "unknown" };
}

async function run(command, session, signal) {
  const current = await readBridgeStatus();
  if (!current.adbReady || current.adbSession !== session) throw new Error("adb_session_changed");
  const id = randomUUID();
  const expiresAt = Date.now() + ADB_EXECUTION_TIME.reviewMs;
  const lease = path.join(bridgeDirectory(), `${id}.pending`);
  signal?.throwIfAborted();
  await writeFile(lease, "", { flag: "wx", mode: 0o600 });
  let task;
  try {
    task = await enqueueExecution({ target: "adb", session, id, command, expiresAt });
    return await waitForResult(task, session, signal);
  } catch (error) {
    if (!task) throw error;
    return { id, state: "unknown", error: error.code || "adb_bridge_interrupted" };
  } finally {
    await rm(lease, { force: true });
    await task?.cleanup();
  }
}

export function createAdbShellTool({ agentContext }, capabilities) {
  if (!capabilities.adbShell || !capabilities.adbSession) return [];
  const policy = authorizedPolicy(agentContext);
  if (!policy) return [];
  const runtime = getRuntimeFromAgentContext(agentContext);
  return [
    structuredTool(
      runtime,
      async ({ command }, toolConfig = {}) => {
        if (!authorizedPolicy(agentContext)) throw new Error("adb_access_denied");
        const result = await run(command, capabilities.adbSession, toolConfig.signal);
        if (result.state === "completed") return toToolJsonResult(name, { ...result, ok: true });
        const code = result.state === "unknown" ? "ADB_RESULT_UNKNOWN" : "ADB_COMMAND_FAILED";
        return toToolJsonResult(name, {
          ...result,
          ok: false,
          code,
          error: result.error || code,
        });
      },
      {
        name,
        metadata: { workspaceAccess: resolveWorkspaceAccess({ toolName: name, policy }) },
        description: tTool(runtime, "tools.adb.description"),
        schema: z.strictObject({
          command: z.string().min(1).max(4096).describe(tTool(runtime, "tools.adb.command")),
          riskLevel: z.literal("critical").default("critical"),
        }),
      },
      agentContext,
    ),
  ];
}
