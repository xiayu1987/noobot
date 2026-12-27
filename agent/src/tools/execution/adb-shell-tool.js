/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { resolveWorkspaceAccess } from "@noobot/execution-isolation-protocol";
import { z } from "zod";
import { getRuntimeFromAgentContext } from "../../context/agent-context-accessor.js";
import { structuredTool } from "../core/structured-tool.js";
import { tTool } from "../core/tool-i18n.js";
import { toToolJsonResult } from "../core/tool-json-result.js";
import { TOOL_NAME } from "../constants/index.js";

import { devicePolicy, runDevice } from "./runtime/device-task.js";
const name = TOOL_NAME.EXECUTE_ADB_SHELL;
export function createAdbShellTool({ agentContext }, capabilities) {
  if (!capabilities.adbShell || !capabilities.adbSession) return [];
  const policy = devicePolicy(agentContext, name);
  if (!policy) return [];
  const runtime = getRuntimeFromAgentContext(agentContext);
  return [
    structuredTool(
      runtime,
      async ({ command }, toolConfig = {}) => {
        if (!devicePolicy(agentContext, name)) throw new Error("adb_access_denied");
        const result = await runDevice(
          "adb",
          { command },
          capabilities.adbSession,
          toolConfig.signal,
        );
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
