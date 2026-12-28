/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { activeRuntimeParams, coreRuntimeParamOverrides } from "@noobot/shared/runtime-params";
import { cp, mkdir, mkdtemp, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import os from "node:os";
import { WORKSPACE_LAYOUT } from "@noobot/workspace-protocol";
import { TRANSFER_REASON } from "@noobot/semantic-transfer-protocol";
import {
  TASK_PATH_KINDS,
  PATH_CAPABILITIES,
  createTaskPath,
  filePath as path,
  projectTaskPathText,
  TOOL_PATH_CONTRACTS,
} from "@noobot/path-resolver";
import { structuredTool } from "../core/structured-tool.js";
import { z } from "zod";
import { taskPurposeSchema } from "./task-purpose.js";
import {
  getRuntimeFromAgentContext,
  resolveRuntimeUserId,
} from "../../context/agent-context-accessor.js";
import { toToolJsonResult } from "../core/tool-json-result.js";
import { tTool, tToolTemplate } from "../core/tool-i18n.js";
import { createFileInputSchema, resolveFileInput } from "../core/file-input.js";
import { registerTransferAttachmentResources } from "../core/resource-broker.js";
import { TOOL_NAME } from "../constants/index.js";
import {
  NATIVE_SCRIPT_FORBIDDEN_IDENTIFIERS,
  NATIVE_SCRIPT_FORBIDDEN_PROPERTIES,
  NATIVE_SCRIPT_FORBIDDEN_SYNTAX,
  NATIVE_SCRIPT_RESULT_FIELD,
} from "@noobot/execution-isolation-protocol/native-script";
import {
  projectScriptOutcome,
  projectToolExecutionMeta,
  resolveWorkspaceAccess,
  resolveScriptTermination,
  resolveToolExecutionPolicy,
} from "@noobot/execution-isolation-protocol";
import { canPublishScriptOutputs } from "@noobot/execution-isolation-protocol/script-outcome";
import {
  SECURITY_EVIDENCE_SOURCE,
  SECURITY_RISK_LEVEL,
  classifyToolExecutionRisk,
} from "@noobot/security-assessment-protocol";
import { confirmToolOperation, createRiskLevelSchema } from "./tool-risk.js";
import { publishToolFileOutputs } from "../core/session-file-publication.js";
import { resolveMimeTypeFromFileName } from "@noobot/attachment-protocol/mime";
import { parse } from "acorn";
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";
import {
  buildRestrictedProcessEnv,
  registerChildProcessResource,
  launchWindowsTask,
  requestScriptStop,
  createProcessTreeTerminator,
  resolveBrowserProfileRoot,
  resolveLibreOfficeExecutable,
  usesDetachedProcessGroup,
} from "@noobot/platform-compatibility/process";
import { cleanupNativeTaskDirectory } from "./native-script-cleanup.js";
import { browserPath, nativeFeatures } from "./runtime/native-features.js";
import { resolveNativeScriptProcess } from "./native-script-process.js";
import {
  NATIVE_SCRIPT_EXECUTION_STATUS,
  NATIVE_SCRIPT_IPC_CHANNEL,
  NATIVE_SCRIPT_IPC_PENDING_CHANNELS,
  NATIVE_SCRIPT_IPC_RESULT_CHANNEL,
  createPendingInteractionClock,
  isNativeScriptExecutionResult,
  isNativeScriptIpcMessage,
} from "./native-script-ipc.js";
import { acquireBrowserSession, closeBrowserSession } from "./browser-session-registry.js";
import { resolveUserInteractionAuthority } from "../core/user-interaction-authority.js";
import { isPlainObject, text, isObjectLike } from "@noobot/shared/value";

const FORBIDDEN_IDENTIFIERS = new Set(NATIVE_SCRIPT_FORBIDDEN_IDENTIFIERS);
const FORBIDDEN_PROPERTIES = new Set(NATIVE_SCRIPT_FORBIDDEN_PROPERTIES);
const FORBIDDEN_SYNTAX = new Set(NATIVE_SCRIPT_FORBIDDEN_SYNTAX);

function projectNativeOutput(value, { inputRoot = "", outputRoot = "", tempRoot = "" } = {}) {
  return projectTaskPathText(value, [
    { hostRoot: inputRoot, taskRoot: "input://" },
    { hostRoot: outputRoot, taskRoot: "output://" },
    { hostRoot: tempRoot, taskRoot: "temp://" },
  ]);
}

function projectNativeResult(value, roots) {
  if (typeof value === "string") return projectNativeOutput(value, roots);
  if (Array.isArray(value)) return value.map((item) => projectNativeResult(item, roots));
  if (!isObjectLike(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, projectNativeResult(item, roots)]),
  );
}

function validateMember(node, location) {
  if (node.computed && node.property.type !== "Literal")
    throw new Error(`script_body contains forbidden dynamic property access${location()}`);
  const propertyName = node.computed ? String(node.property.value) : node.property.name;
  if (FORBIDDEN_PROPERTIES.has(propertyName))
    throw new Error(`script_body contains forbidden property access: ${propertyName}${location()}`);
}

function validateScriptBody(value) {
  const body = String(value || "");
  if (!body.trim()) throw new Error("script_body is required");
  if (Buffer.byteLength(body, "utf8") > LENGTH_THRESHOLDS.nativeScript.sourceBytes)
    throw new Error("script_body exceeds 100 KB");
  let ast;
  try {
    ast = parse(
      `async ({ browser, ui, libreoffice, ffmpeg, ffprobe, files, output, args, log }) => {\n${body}\n}`,
      { ecmaVersion: "latest", sourceType: "module", locations: true },
    );
  } catch (error) {
    throw new Error(`script_body syntax error: ${error.message}`);
  }
  const visit = (node) => {
    if (!isObjectLike(node)) return;
    const location = () => {
      const line = Math.max(1, Number(node.loc?.start?.line || 2) - 1);
      const column = Math.max(1, Number(node.loc?.start?.column || 0) + 1);
      return ` at line ${line}, column ${column}`;
    };
    if (FORBIDDEN_SYNTAX.has(node.type)) {
      throw new Error(`script_body contains forbidden syntax: ${node.type}${location()}`);
    }
    if (node.type === "Identifier" && FORBIDDEN_IDENTIFIERS.has(node.name)) {
      throw new Error(
        `script_body contains forbidden runtime capability: ${node.name}${location()}`,
      );
    }
    if (node.type === "MemberExpression") validateMember(node, location);
    if (node.type === "Literal" && FORBIDDEN_PROPERTIES.has(String(node.value || ""))) {
      throw new Error(`script_body contains forbidden property name: ${node.value}${location()}`);
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === "start" || key === "end") continue;
      if (Array.isArray(child)) child.forEach(visit);
      else if (isObjectLike(child)) visit(child);
    }
  };
  visit(ast);
  return body;
}

function resolveNativeTerminationMessage({
  spawnError,
  protocolError,
  timedOut,
  aborted,
  timeoutMs,
  scriptResult,
}) {
  if (spawnError) return spawnError.message;
  if (protocolError) return protocolError;
  if (timedOut) return `native script timed out after ${timeoutMs}ms`;
  if (aborted) return "native script aborted";
  if (scriptResult?.status === NATIVE_SCRIPT_EXECUTION_STATUS.FAILED) return scriptResult.error;
  return undefined;
}

async function respondToNativeScriptRequest({
  child,
  message,
  ipcHandlers,
  interactionClock,
  isSettled,
}) {
  const handler = ipcHandlers[message.type];
  const resultChannel = NATIVE_SCRIPT_IPC_RESULT_CHANNEL[message.type];
  if (!handler || !resultChannel) return;
  const waits = NATIVE_SCRIPT_IPC_PENDING_CHANNELS.includes(message.type);
  if (waits) interactionClock.suspend();
  let response;
  try {
    response = { ok: true, value: await handler(message.payload || {}) };
  } catch (error) {
    response = { ok: false, error: String(error?.message || "native script ipc failed") };
  } finally {
    if (waits) interactionClock.resume();
  }
  if (!isSettled() && child.connected) {
    child.send({ type: resultChannel, requestId: message.requestId, ...response });
  }
}

function createNativeExecutionDeadline(timeoutMs, expire, isSettled) {
  let remainingMs = timeoutMs;
  let startedAt = Date.now();
  let timer = setTimeout(expire, remainingMs);
  timer.unref();
  const stop = () => {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    remainingMs = Math.max(0, remainingMs - (Date.now() - startedAt));
  };
  const start = () => {
    if (timer || isSettled()) return;
    if (remainingMs <= 0) return expire();
    startedAt = Date.now();
    timer = setTimeout(expire, remainingMs);
    timer.unref();
  };
  return { stop, start };
}

function launchNativeScript({ executable, scriptPath, cwd, env, managedExecution }) {
  if (managedExecution && !usesDetachedProcessGroup())
    return launchWindowsTask({ executable, args: [scriptPath] }, { cwd, env }, { native: true });
  const child = spawn(executable, [scriptPath], {
    cwd,
    env,
    shell: false,
    detached: usesDetachedProcessGroup(),
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  return { child };
}

function registerNativeResource({ job, child, managedExecution, cwd }) {
  if (!managedExecution) return;
  if (job) managedExecution.registerResource(job.identity, cwd);
  else
    registerChildProcessResource(child, (resource) =>
      managedExecution.registerResource(resource, cwd),
    );
}

function runGeneratedScript({
  scriptPath,
  cwd,
  env,
  executable = process.execPath,
  timeoutMs,
  abortSignal,
  managedExecution,
  ipcHandlers = {},
}) {
  return new Promise((resolve, reject) => {
    const { child, job } = launchNativeScript({
      executable,
      scriptPath,
      cwd,
      env,
      managedExecution,
    });
    const stdout = [];
    const stderr = [];
    let bytes = 0;
    let timedOut = false;
    let aborted = false;
    let settled = false;
    let terminalReason = "";
    let scriptResult = null;
    let protocolError = "";
    let setupError = null;
    let requested = false;
    managedExecution?.registerControl?.(async (force) => {
      if (scriptResult || (!job && child.exitCode !== null)) return;
      requested = true;
      await requestScriptStop(child, job, force);
    });
    const capture = (target, chunk) => {
      managedExecution?.onOutput?.(target === stdout ? "stdout" : "stderr", chunk);
      if (bytes < LENGTH_THRESHOLDS.nativeScript.processOutputBytes) {
        target.push(
          Buffer.from(chunk).subarray(0, LENGTH_THRESHOLDS.nativeScript.processOutputBytes - bytes),
        );
        bytes += chunk.length;
      }
    };
    child.stdout.on("data", (chunk) => capture(stdout, chunk));
    child.stderr.on("data", (chunk) => capture(stderr, chunk));
    const processTermination = createProcessTreeTerminator(child, {
      ...(job ? { terminateProcess: () => job.stop(TIME_THRESHOLDS.tools.taskForceMs) } : {}),
      graceMs: TIME_THRESHOLDS.tools.nativeScriptForceKillGraceMs,
      settleMs: TIME_THRESHOLDS.tools.processSettleGraceMs,
      controlTimeoutMs: TIME_THRESHOLDS.tools.processControlTimeoutMs,
    });
    const terminate = (reason) => {
      if (terminalReason) return;
      terminalReason = reason;
      timedOut = reason === "timeout";
      aborted = reason === "abort";
      void processTermination.terminate().catch((error) => settle(null, null, error));
    };
    const onAbort = () => terminate("abort");
    abortSignal?.addEventListener?.("abort", onAbort, { once: true });
    const deadline = createNativeExecutionDeadline(
      timeoutMs,
      () => terminate("timeout"),
      () => settled,
    );
    if (abortSignal?.aborted) terminate("abort");
    const interactionClock = createPendingInteractionClock(deadline);
    child.on("message", async (message) => {
      if (!isNativeScriptIpcMessage(message)) return;
      if (message.type === NATIVE_SCRIPT_IPC_CHANNEL.EXECUTION_RESULT) {
        if (scriptResult || !isNativeScriptExecutionResult(message.payload)) {
          protocolError = "native script sent an invalid or duplicate execution result";
          terminate("protocol");
          return;
        }
        scriptResult = message.payload;
        return;
      }
      await respondToNativeScriptRequest({
        child,
        message,
        ipcHandlers,
        interactionClock,
        isSettled: () => settled,
      });
    });
    let spawnError = null;
    const finalize = async (code, signal, terminationError) => {
      if (settled) return;
      settled = true;
      deadline.stop();
      abortSignal?.removeEventListener?.("abort", onAbort);
      await Promise.all([processTermination.wait(), job?.finished]);
      if (requested && !scriptResult && code !== 0) aborted = true;
      if (setupError) throw setupError;
      if (terminationError) throw terminationError;
      const exitCode = spawnError || code === null ? null : code;
      const observedSignal = spawnError || !signal ? null : signal;
      if (!spawnError && !timedOut && !aborted && exitCode !== null && !scriptResult) {
        protocolError = "native script execution result is missing";
      }
      const outcome = projectScriptOutcome({
        termination: resolveScriptTermination({
          timedOut,
          aborted,
          outputLimitExceeded: false,
          spawnFailed: Boolean(spawnError),
          protocolViolated: Boolean(protocolError),
          scriptFailed: scriptResult?.status === NATIVE_SCRIPT_EXECUTION_STATUS.FAILED,
          exitCode,
          signal: observedSignal,
        }),
        exitCode,
        signal: observedSignal,
        message: resolveNativeTerminationMessage({
          spawnError,
          protocolError,
          timedOut,
          aborted,
          timeoutMs,
          scriptResult,
        }),
      });
      resolve({
        outcome,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
        scriptResult,
      });
    };

    function settle(code, signal, terminationError = null) {
      void finalize(code, signal, terminationError).catch(reject);
    }

    child.on("error", (error) => {
      spawnError = error;
    });
    child.on("close", (code, signal) => settle(code, signal));
    try {
      registerNativeResource({ job, child, managedExecution, cwd });
    } catch (error) {
      setupError = error;
      terminate("resource-registration");
    }
  });
}

async function collectOutputFiles(root, relative = "") {
  const entries = await readdir(path.join(root, relative), { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (entry.isSymbolicLink())
      throw new Error("native script output cannot contain symbolic links");
    const childRelative = path.join(relative, entry.name);
    if (entry.isDirectory()) files.push(...(await collectOutputFiles(root, childRelative)));
    else if (entry.isFile()) files.push(childRelative);
  }
  return files;
}

function createNativeScriptIpcHandlers({
  runtime,
  agentContext,
  browserExecutablePath,
  browserProfileRoot,
  interactionId,
}) {
  const userId = resolveRuntimeUserId(runtime);
  const interactionAuthority = resolveUserInteractionAuthority(agentContext);
  return {
    [NATIVE_SCRIPT_IPC_CHANNEL.BROWSER_SESSION_REQUEST]: async ({ headed, profile } = {}) => {
      if (!userId) throw new Error("native script browser profile owner is unavailable");
      return acquireBrowserSession({
        userId,
        profileName: profile,
        profileRoot: browserProfileRoot,
        headed: headed === true,
        executablePath: browserExecutablePath,
      });
    },
    [NATIVE_SCRIPT_IPC_CHANNEL.BROWSER_SESSION_CLOSE_REQUEST]: async ({ profile } = {}) => {
      if (!userId) throw new Error("native script browser profile owner is unavailable");
      return closeBrowserSession({ userId, profileName: profile });
    },
    [NATIVE_SCRIPT_IPC_CHANNEL.USER_INTERACTION_REQUEST]: async ({ content, fields } = {}) => {
      const bridge = runtime?.userInteractionBridge || null;
      if (!bridge?.requestUserInteraction) {
        throw new Error("native script user interaction bridge is unavailable");
      }
      if (fields !== undefined && !Array.isArray(fields)) {
        throw new Error("native script user interaction fields must be a normalized field array");
      }
      const result = await bridge.requestUserInteraction({
        authority: interactionAuthority,
        interactionId,
        content: text(content),
        fields: fields || [],
        requireEncryption: false,
        toolName: TOOL_NAME.EXECUTE_NATIVE_SCRIPT,
        lifecycle: "pending",
        resolvedBy: "",
      });
      if (isPlainObject(result)) {
        if (result.confirmed === false) throw new Error("native script user interaction cancelled");
        return result;
      }
      return { response: String(result ?? "") };
    },
  };
}

async function stageNativeInputs({ inputs, agentContext, inputRoot }) {
  const inputMap = {};
  const inputResources = [];
  let totalInputBytes = 0;
  for (const [index, value] of inputs.entries()) {
    const resolvedInput = await resolveFileInput({
      ...value,
      agentContext,
      fieldName: "inputs",
      capability: PATH_CAPABILITIES.NATIVE_INPUT,
    });
    const source = resolvedInput.executionPath;
    if (resolvedInput.resourceRef) inputResources.push(resolvedInput.resourceRef);
    const sourceStat = await stat(source);
    if (!sourceStat.isFile()) throw new Error("native script inputs must be files");
    totalInputBytes += Number(sourceStat.size || 0);
    if (totalInputBytes > LENGTH_THRESHOLDS.nativeScript.inputTotalBytes)
      throw new Error("native script inputs exceed 200 MB");
    const internalName = `${index}${path.extname(source).toLowerCase()}`;
    await cp(source, path.join(inputRoot, internalName), { dereference: true, force: false });
    inputMap[String(index)] = internalName;
  }
  return { inputMap, inputResources };
}

function buildNativeTaskScript({
  body,
  scriptArguments,
  inputMap,
  roots: { inputRoot, outputRoot, tempRoot },
  features,
  timeoutMs,
}) {
  const { schemaVersion, revision, overrides } = activeRuntimeParams();
  const snapshot = { schemaVersion, revision, overrides: coreRuntimeParamOverrides(overrides) };
  const options = {
    inputRoot,
    outputRoot,
    tempRoot,
    inputMap,
    args: scriptArguments,
    timeoutMs,
    features,
    libreOfficeExecutable: features.document ? resolveLibreOfficeExecutable() : undefined,
  };
  return `import { activateRuntimeParams } from ${JSON.stringify(import.meta.resolve("@noobot/shared/runtime-params"))};
activateRuntimeParams(${JSON.stringify(snapshot)});
const { createNativeScriptRuntime, executeNativeScriptBody } = await import(${JSON.stringify(new URL("./native-script-runtime.js", import.meta.url).href)});
import { publishNativeScriptFailure, publishNativeScriptResult } from ${JSON.stringify(new URL("./native-script-result.js", import.meta.url).href)};
const runtime = await createNativeScriptRuntime(${JSON.stringify(options)});
try { const scriptResult = await executeNativeScriptBody({ body: ${JSON.stringify(body)}, capabilities: runtime.capabilities, timeoutMs: ${timeoutMs} }); await publishNativeScriptResult(scriptResult); } catch (error) { await publishNativeScriptFailure(error); } finally { await runtime.close(); }`;
}

async function measureNativeOutputs(outputRoot, succeeded) {
  const outputFiles = succeeded ? await collectOutputFiles(outputRoot) : [];
  const outputStats = await Promise.all(
    outputFiles.map((relative) => stat(path.join(outputRoot, relative))),
  );
  const outputBytes = outputStats.reduce((sum, info) => sum + Number(info.size || 0), 0);
  if (outputBytes > LENGTH_THRESHOLDS.nativeScript.artifactTotalBytes)
    throw new Error("native script output exceeds 200 MB");
  return { outputFiles, outputBytes };
}

async function persistNativeOutputs({ runtime, agentContext, identity, outputRoot, outputFiles }) {
  if (!outputFiles.length) return { transferEnvelopes: [], outputResources: [] };
  const artifacts = await Promise.all(
    outputFiles.map(async (relative) => ({
      name: relative.split(path.sep).join("__"),
      mimeType: resolveMimeTypeFromFileName(relative),
      contentBase64: (await readFile(path.join(outputRoot, relative))).toString("base64"),
      meta: { virtualPath: createTaskPath({ kind: TASK_PATH_KINDS.OUTPUT, relative }) },
    })),
  );
  const { transferEnvelopes, attachments, artifactPublication } = await publishToolFileOutputs({
    runtime,
    artifacts,
    toolId: TOOL_NAME.EXECUTE_NATIVE_SCRIPT,
    outputKeys: outputFiles,
    generationSource: "execute_native_script",
    reason: TRANSFER_REASON.EXECUTE_NATIVE_SCRIPT_OUTPUT,
    identity,
  });
  return {
    transferEnvelopes,
    artifactPublication,
    outputResources: registerTransferAttachmentResources({ agentContext, attachments }),
  };
}

function projectNativeSuccess({
  result,
  execution,
  roots,
  outputFiles,
  outputBytes,
  persisted,
  inputResources,
}) {
  const { outcome } = result;
  return {
    ...outcome,
    ...(outcome.ok ? {} : { error: projectNativeOutput(outcome.error, roots) }),
    status: outcome.ok ? "completed" : "failed",
    execution,
    stdout: projectNativeOutput(result.stdout, roots),
    stderr: projectNativeOutput(result.stderr, roots),
    ...(result.scriptResult?.status === NATIVE_SCRIPT_EXECUTION_STATUS.RETURNED &&
    result.scriptResult.present
      ? { [NATIVE_SCRIPT_RESULT_FIELD]: projectNativeResult(result.scriptResult.value, roots) }
      : {}),
    output_file_count: outputFiles.length,
    output_bytes: outputBytes,
    ...persisted,
    input_resources: inputResources,
  };
}

async function cleanupNativeTask(directories) {
  const cleanupResults = await Promise.allSettled(directories.map(cleanupNativeTaskDirectory));
  const codes = cleanupResults
    .filter((item) => item.status === "rejected")
    .map((item) => String(item.reason?.code || "cleanup_failed"));
  return codes.length ? { status: "failed", codes: [...new Set(codes)] } : null;
}

function createNativeScriptSchema(runtime) {
  return z.strictObject({
    purpose: taskPurposeSchema,
    script_body: z.string().describe(tToolTemplate(runtime, "tools.nativeScript.fieldScriptBody")),
    inputs: z
      .array(
        createFileInputSchema({
          filePathDescription: tTool(runtime, "tools.nativeScript.fieldFilePath"),
          attachmentRefDescription: tTool(runtime, "tools.nativeScript.fieldAttachmentRef"),
        }),
      )
      .optional()
      .default([])
      .describe(tTool(runtime, "tools.nativeScript.fieldInputs")),
    arguments: z
      .record(z.string(), z.unknown())
      .optional()
      .default({})
      .describe(tTool(runtime, "tools.nativeScript.fieldArguments")),
    riskLevel: createRiskLevelSchema(runtime, "tools.script.fieldRiskLevel").default(
      SECURITY_RISK_LEVEL.MEDIUM,
    ),
  });
}

export function createNativeScriptTool({ agentContext }) {
  const runtime = getRuntimeFromAgentContext(agentContext);
  const executionPolicy = resolveToolExecutionPolicy({
    toolName: TOOL_NAME.EXECUTE_NATIVE_SCRIPT,
    globalConfig: runtime?.globalConfig || {},
  });
  const execution = projectToolExecutionMeta({ policy: executionPolicy });
  const effectiveConfig = runtime.configSnapshot.config;
  const config = effectiveConfig?.tools?.[TOOL_NAME.EXECUTE_NATIVE_SCRIPT];
  if (config?.enabled !== true || !text(runtime?.basePath)) return [];
  const tool = structuredTool(
    runtime,
    async ({ script_body, inputs, arguments: scriptArguments, riskLevel }, toolConfig = {}) => {
      const identity = toolConfig?.configurable?.transferIdentity;
      if (!isObjectLike(identity)) throw new Error("native_script_identity_required");
      const body = validateScriptBody(script_body);
      const managedExecution = toolConfig.configurable?.managedExecution;
      const timeoutMs = managedExecution
        ? TIME_THRESHOLDS.tools.managedExecutionDeadlineMs
        : TIME_THRESHOLDS.tools.inlineExecutionDeadlineMs;
      const abortSignal = managedExecution ? managedExecution.signal : toolConfig.signal;
      await confirmToolOperation({
        agentContext,
        runtime,
        declaredRiskLevel: riskLevel,
        serverEvidence: {
          source: SECURITY_EVIDENCE_SOURCE.EXECUTION_VIEW,
          riskLevel: classifyToolExecutionRisk({
            toolName: TOOL_NAME.EXECUTE_NATIVE_SCRIPT,
            executionView: executionPolicy.view,
          }),
        },
        toolName: TOOL_NAME.EXECUTE_NATIVE_SCRIPT,
        operation: "execute native capability script",
        reason: "The script can process authorized inputs and produce attachments.",
      });
      const taskRoot = path.join(runtime.basePath, WORKSPACE_LAYOUT.NATIVE_TASKS_DIR, randomUUID());
      const roots = {
        inputRoot: path.join(taskRoot, "input"),
        outputRoot: path.join(taskRoot, "output"),
        tempRoot: await mkdtemp(path.join(os.tmpdir(), "noobot-native-")),
      };
      await Promise.all([
        mkdir(roots.inputRoot, { recursive: true }),
        mkdir(roots.outputRoot, { recursive: true }),
      ]);
      let resultPayload;
      let cleanup = null;

      try {
        const { inputMap, inputResources } = await stageNativeInputs({
          inputs,
          agentContext,
          inputRoot: roots.inputRoot,
        });
        const scriptPath = path.join(taskRoot, "task.mjs");
        const features = await nativeFeatures();
        const browserExecutablePath = features.browser ? await browserPath() : "";
        const generated = buildNativeTaskScript({
          body,
          scriptArguments,
          inputMap,
          roots,
          features,
          timeoutMs,
        });
        await writeFile(scriptPath, generated, "utf8");
        const nativeProcess = resolveNativeScriptProcess({
          env: buildRestrictedProcessEnv({ home: taskRoot, temp: roots.tempRoot }),
        });
        const result = await runGeneratedScript({
          scriptPath,
          cwd: taskRoot,
          executable: nativeProcess.executable,
          env: nativeProcess.env,
          timeoutMs,
          abortSignal,
          managedExecution,
          ipcHandlers: createNativeScriptIpcHandlers({
            runtime,
            agentContext,
            browserExecutablePath,
            browserProfileRoot:
              resolveBrowserProfileRoot() ||
              path.join(runtime.basePath, WORKSPACE_LAYOUT.BROWSER_PROFILES_DIR),
            interactionId: text(toolConfig?.configurable?.noobotHookContext?.call?.id),
          }),
        });
        const { outputFiles, outputBytes } = await measureNativeOutputs(
          roots.outputRoot,
          canPublishScriptOutputs(result.outcome),
        );
        const persisted = await persistNativeOutputs({
          runtime,
          agentContext,
          identity,
          outputRoot: roots.outputRoot,
          outputFiles,
        });
        resultPayload = projectNativeSuccess({
          result,
          execution,
          roots,
          outputFiles,
          outputBytes,
          persisted,
          inputResources,
        });
      } finally {
        cleanup = await cleanupNativeTask([taskRoot, roots.tempRoot]);
      }
      if (cleanup) resultPayload.cleanup = cleanup;
      return toToolJsonResult(TOOL_NAME.EXECUTE_NATIVE_SCRIPT, resultPayload);
    },
    {
      name: TOOL_NAME.EXECUTE_NATIVE_SCRIPT,
      metadata: {
        executionCapability: "managed",
        pathContract: TOOL_PATH_CONTRACTS.nativeInput,
        workspaceAccess: resolveWorkspaceAccess({
          toolName: TOOL_NAME.EXECUTE_NATIVE_SCRIPT,
          policy: executionPolicy,
        }),
      },
      description: tToolTemplate(runtime, "tools.nativeScript.description"),
      schema: createNativeScriptSchema(runtime),
    },
    agentContext,
  );
  return [tool];
}
