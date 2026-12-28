/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { mkdir } from "node:fs/promises";
import { randomUUID } from "node:crypto";

import { bindScriptPlan } from "./runtime/script-plan.js";
import { resolveSessionGeneratedDataRoot } from "../../session/session-generated-data.js";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { filePath as path, TOOL_PATH_CONTRACTS, PATH_CAPABILITIES } from "@noobot/path-resolver";
import { resolveAuthorizedUserWorkspaceFilePath } from "../core/check-tool-input.js";
import { resolveAgentRuntimePathContext } from "../../context/runtime-path-context.js";
import { structuredTool } from "../core/structured-tool.js";
import { assertSessionFilePublisher } from "../core/session-file-publication.js";
import { z } from "zod";
import { taskPurposeSchema } from "./task-purpose.js";
import {
  resolveSandboxProviderExecutable,
  resolveToolExecutionPolicy,
} from "../../config/index.js";
import {
  resolveToolExecutionAuthorization,
  WORKSPACE_ACCESS,
} from "@noobot/execution-isolation-protocol";
import {
  getBasePathFromAgentContext,
  getRuntimeFromAgentContext,
} from "../../context/agent-context-accessor.js";
import { isSuperUserAgentContext } from "../../shared/utils/super-user.js";
import { tTool } from "../core/tool-i18n.js";
import {
  EXECUTE_SCRIPT_TOOL_NAME,
  SANDBOX_PROVIDER_NAME,
  SCRIPT_OUTPUT_CAPTURE,
} from "./script-tool/constants.js";
import {
  classifyToolExecutionRisk,
  SECURITY_EVIDENCE_SOURCE,
} from "@noobot/security-assessment-protocol";
import { confirmToolOperation, createRiskLevelSchema } from "./tool-risk.js";
import { run, runFileBacked, hasCommand } from "./script-tool/process-exec.js";
import { missingCommandError } from "./script-tool/script-errors.js";
import { toolExecResult } from "./script-tool/result-format.js";
import {
  buildExecutionWorkspaceMeta,
  buildScriptExecutionMeta,
  toolFileBackedExecResult,
} from "./script-tool/workspace-meta.js";
import { runDockerCommand } from "./script-tool/docker-runner.js";
import { buildScriptToolDescription } from "./script-tool/description.js";
import { text, isObjectLike } from "@noobot/shared/value";
import { planScriptOutputs } from "./script-tool/output-files.js";

export { buildExecutionWorkspaceMeta, buildScriptExecutionMeta };

function resolveExecutionControls({ configurable, signal }) {
  const managed = configurable?.managedExecution;
  if (!managed)
    return { timeout: TIME_THRESHOLDS.tools.inlineExecutionDeadlineMs, abortSignal: signal };
  return {
    timeout: TIME_THRESHOLDS.tools.managedExecutionDeadlineMs,
    abortSignal: managed.signal,
    onBegin: managed.begin,
    onResource: managed.registerResource,
    onControl: managed.registerControl,
    onOutput: managed.onOutput,
  };
}

async function requireSandboxExecutable(provider, runtime) {
  const executable = resolveSandboxProviderExecutable(provider);
  if (!(await hasCommand(executable)))
    throw missingCommandError(SANDBOX_PROVIDER_NAME.DOCKER, executable, runtime);
}

export function createScriptTool({ agentContext, executionCapabilities }) {
  const runtime = getRuntimeFromAgentContext(agentContext);
  const basePath = getBasePathFromAgentContext(agentContext);
  const { globalConfig } = runtime;

  const userId = text(runtime.systemRuntime.userId);
  const executionPolicy = resolveToolExecutionPolicy({
    toolName: EXECUTE_SCRIPT_TOOL_NAME,
    globalConfig,
  });
  const executionAuthorization = resolveToolExecutionAuthorization({
    policy: executionPolicy,
    isSuperAdmin: isSuperUserAgentContext(agentContext),
  });
  if (!executionAuthorization.allowed) return [];
  const plan = bindScriptPlan(executionPolicy, executionCapabilities);
  const sandboxEnabled = plan.workspaceAccess === WORKSPACE_ACCESS.MOUNTED;
  const transfer = plan.workspaceAccess === WORKSPACE_ACCESS.TRANSFER;
  const outputHint = transfer ? tTool(runtime, "tools.script.transferOutputPath") : "";
  const pathContext = resolveAgentRuntimePathContext(runtime, EXECUTE_SCRIPT_TOOL_NAME);
  let description;
  if (transfer) description = [tTool(runtime, plan.description), outputHint].join("\n");
  else
    description = buildScriptToolDescription({
      runtime,
      sandboxEnabled,
      sandboxProvider: plan.provider,
      basePath,
      pathContext,
      executionView: plan.executionView,
    });

  const execute_script = structuredTool(
    runtime,
    async (
      {
        command,
        riskLevel,
        outputCapture = SCRIPT_OUTPUT_CAPTURE.INLINE,
        includeLineNumbers = false,
        outputFiles = [],
      },
      toolConfig = {},
    ) => {
      await mkdir(basePath, { recursive: true });
      const normalizedCommand = String(command || "");
      const shouldIncludeLineNumbers = includeLineNumbers === true;
      const { timeout, abortSignal, onBegin, onResource, onControl, onOutput } =
        resolveExecutionControls(toolConfig);
      const generatedDataRoot = text(runtime.systemRuntime.sessionDir);
      if (!generatedDataRoot) throw new Error("session directory is required for script output");
      const identity = toolConfig?.configurable?.transferIdentity;
      if (!isObjectLike(identity)) {
        throw new Error("semantic_transfer_script_identity_required");
      }

      await confirmToolOperation({
        agentContext,
        runtime,
        declaredRiskLevel: riskLevel,
        serverEvidence: {
          source: SECURITY_EVIDENCE_SOURCE.EXECUTION_VIEW,
          riskLevel: classifyToolExecutionRisk({
            toolName: EXECUTE_SCRIPT_TOOL_NAME,
            executionView: plan.executionView,
          }),
        },
        toolName: EXECUTE_SCRIPT_TOOL_NAME,
        operation: "execute script",
        reason: "The command may make destructive or security-sensitive changes.",
      });
      const outputs = await planScriptOutputs({
        agentContext,
        outputFiles,
        workspaceAccess: plan.workspaceAccess,
      });
      if (outputFiles.length) assertSessionFilePublisher(runtime, identity);
      const runner = outputCapture === SCRIPT_OUTPUT_CAPTURE.FILE ? runFileBacked : run;
      let runResult;
      if (transfer) {
        runResult = await plan.run({
          prepareOutputs: outputs.prepareOutputs,
          command: normalizedCommand,
          cwd: basePath,
          timeoutMs: timeout,
          onBegin,
          abortSignal,
          outputDirectory: path.join(
            resolveSessionGeneratedDataRoot(generatedDataRoot, "executeScriptForeground"),
            randomUUID(),
          ),
          mutationRoot: path.join(
            resolveSessionGeneratedDataRoot(generatedDataRoot, "fileMutations"),
            "execution-transfers",
          ),
          authorizeInput: (filename) =>
            resolveAuthorizedUserWorkspaceFilePath({
              filePath: filename,
              agentContext,
              fieldName: "executionInput",
              mustExist: true,
              capability: PATH_CAPABILITIES.FILE_READ,
              requiredExecutionRoot: basePath,
            }),
          authorize: (filename) =>
            resolveAuthorizedUserWorkspaceFilePath({
              agentContext,
              filePath: filename,
              fieldName: "executionMutation",
              mustExist: false,
              capability: PATH_CAPABILITIES.FILE_WRITE,
              requiredExecutionRoot: basePath,
            }),
        });
      } else if (sandboxEnabled) {
        await requireSandboxExecutable(plan.provider, runtime);
        runResult = await runDockerCommand({
          basePath,
          userId,
          command: normalizedCommand,
          timeout,
          isolation: executionPolicy.isolation,
          workdir: pathContext.directories.currentDirectory,
          abortSignal,
          runnerOptions: { generatedDataRoot, onResource, onControl, onOutput },
          runner,
        });
      } else {
        abortSignal?.throwIfAborted();
        runResult = await runner(normalizedCommand, basePath, timeout, abortSignal, {
          generatedDataRoot,
          onResource,
          onControl,
          onOutput,
        });
      }
      const mode = plan.provider;
      const {
        transferEnvelopes: outputFileEnvelopes,
        outputResources,
        publicationResult,
      } = await outputs.publish({
        runtime,
        identity,
        runResult,
      });
      const extra = { ...buildScriptExecutionMeta({ executionPolicy }), ...publicationResult };
      if (outputCapture === SCRIPT_OUTPUT_CAPTURE.FILE) {
        return toolFileBackedExecResult(mode, runResult, extra, {
          runtime,
          identity,
          outputFileEnvelopes,
          outputResources,
        });
      }
      return toolExecResult(mode, runResult, extra, {
        includeLineNumbers: shouldIncludeLineNumbers,
        runtime,
        identity,
        outputFileEnvelopes,
        outputResources,
      });
    },
    {
      name: EXECUTE_SCRIPT_TOOL_NAME,
      manualSchemaParams: ["outputFiles"],
      metadata: {
        executionCapability: "managed",
        pathContract: TOOL_PATH_CONTRACTS.scriptOutput,
        workspaceAccess: plan.workspaceAccess,
      },
      description,
      schema: z.strictObject({
        purpose: taskPurposeSchema,
        command: z.string().describe(tTool(runtime, "tools.script.fieldCommand")),
        riskLevel: createRiskLevelSchema(runtime, "tools.script.fieldRiskLevel"),
        outputCapture: z
          .enum([SCRIPT_OUTPUT_CAPTURE.INLINE, SCRIPT_OUTPUT_CAPTURE.FILE])
          .optional()
          .default(SCRIPT_OUTPUT_CAPTURE.INLINE)
          .describe(tTool(runtime, "tools.script.fieldOutputCapture")),
        includeLineNumbers: z
          .boolean()
          .optional()
          .default(false)
          .describe(tTool(runtime, "tools.script.fieldIncludeLineNumbers")),
        outputFiles: z
          .array(z.string())
          .optional()
          .default([])
          .describe(
            [outputHint, tTool(runtime, "tools.script.fieldOutputFiles")].filter(Boolean).join(" "),
          ),
      }),
    },
    agentContext,
  );

  return [execute_script];
}
