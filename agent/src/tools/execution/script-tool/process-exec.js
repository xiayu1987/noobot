/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { execFile, spawn } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdir, open, readFile, rm, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { filePath as path } from "@noobot/path-resolver";
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import {
  projectScriptOutcome,
  resolveCommandShell,
  resolveScriptTermination,
  TOOL_EXECUTION_VIEW,
} from "@noobot/execution-isolation-protocol";
import { resolveSessionGeneratedDataRoot } from "../../../session/session-generated-data.js";
import {
  createProcessTreeTerminator,
  registerChildProcessResource,
  decodeCommandOutput,
  resolveCommandLookupExecutable,
  terminateProcessTree,
  usesDetachedProcessGroup,
} from "@noobot/platform-compatibility/process";
import { isPlainObject, text } from "@noobot/shared/value";
import { previewTransferText } from "@noobot/semantic-transfer-protocol";

function resolveOutputDir(sessionDir, kind) {
  return path.join(
    resolveSessionGeneratedDataRoot(sessionDir, kind),
    `${Date.now()}-${randomUUID()}`,
  );
}

function resolveProcessCommand(command) {
  if (isPlainObject(command)) {
    const executable = text(command.command);
    if (!executable) throw new TypeError("process command executable is required");
    return {
      executable,
      args: Array.isArray(command.args) ? command.args.map(String) : [],
      shell: false,
    };
  }
  return {
    executable: String(command || ""),
    args: [],
    shell: resolveCommandShell({
      executionView: TOOL_EXECUTION_VIEW.SERVICE_HOST_RESTRICTED,
      platform: process.platform,
    }),
  };
}

function spawnCommandProcess(processCommand, cwd) {
  return spawn(processCommand.executable, processCommand.args, {
    cwd,
    shell: processCommand.shell,
    detached: usesDetachedProcessGroup(process.platform),
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function normalizeCommandOutputFile(filePath) {
  const bytes = await readFile(filePath);
  if (!bytes.length) return 0;
  const inputText = decodeCommandOutput(bytes);
  const normalized = Buffer.from(inputText, "utf8");
  if (!normalized.equals(bytes)) await writeFile(filePath, normalized);
  return inputText.length;
}

async function readOutputPreview(filePath, overflowed) {
  if (!overflowed) return readFile(filePath, "utf8");
  const file = await open(filePath, "r");
  try {
    const bytes = Buffer.alloc(LENGTH_THRESHOLDS.semanticTransfer.previewChars * 4);
    const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, bytesRead), {
      stream: true,
    });
    return previewTransferText(decoded, LENGTH_THRESHOLDS.semanticTransfer.previewChars);
  } finally {
    await file.close();
  }
}

function createTerminationController({ child, abortSignal, timeoutMs, onTerminate, onSettle }) {
  let timedOut = false;
  let aborted = abortSignal?.aborted === true;
  let outputLimitExceeded = false;
  let terminalReason = "";
  const processTermination = createProcessTreeTerminator(child, {
    graceMs: TIME_THRESHOLDS.tools.processForceKillGraceMs,
    settleMs: TIME_THRESHOLDS.tools.processSettleGraceMs,
    controlTimeoutMs: TIME_THRESHOLDS.tools.processControlTimeoutMs,
    onTerminate,
  });
  const terminate = (reason = "timeout") => {
    if (terminalReason) return;
    terminalReason = reason;
    if (reason === "timeout") timedOut = true;
    else if (reason === "abort") aborted = true;
    else if (reason === "output_limit") outputLimitExceeded = true;
    void processTermination.terminate().then(onSettle, onSettle);
  };
  const onAbort = () => terminate("abort");
  abortSignal?.addEventListener?.("abort", onAbort, { once: true });
  if (aborted) terminate("abort");
  const timeout =
    Number(timeoutMs || 0) > 0 ? setTimeout(() => terminate("timeout"), Number(timeoutMs)) : null;
  return {
    get timedOut() {
      return timedOut;
    },
    get aborted() {
      return aborted;
    },
    get outputLimitExceeded() {
      return outputLimitExceeded;
    },
    terminate,
    wait: () => processTermination.wait(),
    dispose() {
      if (timeout) clearTimeout(timeout);
      abortSignal?.removeEventListener?.("abort", onAbort);
    },
  };
}

async function openOutputFiles(sessionDir, kind) {
  const outputDir = resolveOutputDir(sessionDir, kind);
  await mkdir(outputDir, { recursive: true });
  const stdoutPath = path.join(outputDir, "stdout.txt");
  const stderrPath = path.join(outputDir, "stderr.txt");
  const stdoutStream = createWriteStream(stdoutPath);
  const stderrStream = createWriteStream(stderrPath);
  return {
    outputDir,
    stdoutPath,
    stderrPath,
    stdoutStream,
    stderrStream,
    streams: [stdoutStream, stderrStream],
    finished: [waitForWritableFinished(stdoutStream), waitForWritableFinished(stderrStream)],
  };
}

async function finalizeOutputFiles(files) {
  const [stdoutChars, stderrChars] = await Promise.all([
    normalizeCommandOutputFile(files.stdoutPath),
    normalizeCommandOutputFile(files.stderrPath),
  ]);
  const [stdoutStat, stderrStat] = await Promise.all([
    stat(files.stdoutPath),
    stat(files.stderrPath),
  ]);
  return {
    stdoutBytes: stdoutStat.size,
    stderrBytes: stderrStat.size,
    inlineOverflow:
      stdoutChars > LENGTH_THRESHOLDS.semanticTransfer.toolResultInlineChars ||
      stderrChars > LENGTH_THRESHOLDS.semanticTransfer.toolResultInlineChars,
  };
}

function resolveTerminationMessage(termination, spawnError, timeoutMs) {
  if (spawnError) return spawnError.message;
  if (termination.outputLimitExceeded) {
    return `command output exceeded ${LENGTH_THRESHOLDS.attachments.maxFileSizeBytes} bytes`;
  }
  if (termination.timedOut) return `command timed out after ${timeoutMs}ms`;
  if (termination.aborted) return "command aborted";
  return undefined;
}

function resolveProcessOutcome({ termination, code, signal, spawnError, timeoutMs }) {
  const exitCode = spawnError || code === null ? null : code;
  const observedSignal = spawnError || !signal ? null : signal;
  const terminationKind = resolveScriptTermination({
    timedOut: termination.timedOut,
    aborted: termination.aborted,
    outputLimitExceeded: termination.outputLimitExceeded,
    spawnFailed: Boolean(spawnError),
    protocolViolated: false,
    scriptFailed: false,
    exitCode,
    signal: observedSignal,
  });
  return projectScriptOutcome({
    termination: terminationKind,
    exitCode,
    signal: observedSignal,
    message: resolveTerminationMessage(termination, spawnError, timeoutMs),
  });
}

function pickOutputLimitFields(termination) {
  return termination.outputLimitExceeded
    ? {
        outputLimitExceeded: true,
        outputLimitBytes: LENGTH_THRESHOLDS.attachments.maxFileSizeBytes,
      }
    : {};
}

export async function run(cmd, cwd, timeoutMs, abortSignal = null, options = {}) {
  return captureCommand({
    cmd,
    cwd,
    timeoutMs,
    abortSignal,
    options,
    kind: "executeScriptForeground",
    project: projectInlineOutput,
  });
}

async function cleanupStartedProcess(child) {
  if (child?.pid === undefined) return [];
  try {
    await terminateProcessTree(child.pid, {
      graceMs: TIME_THRESHOLDS.tools.processForceKillGraceMs,
      settleMs: TIME_THRESHOLDS.tools.processSettleGraceMs,
      controlTimeoutMs: TIME_THRESHOLDS.tools.processControlTimeoutMs,
    });
    return [];
  } catch (error) {
    return [error];
  }
}

async function captureCommand({ cmd, cwd, timeoutMs, abortSignal, options, kind, project }) {
  const processCommand = resolveProcessCommand(cmd);
  const files = await openOutputFiles(options?.generatedDataRoot, kind);
  let child;
  try {
    child = spawnCommandProcess(processCommand, cwd);
    if (options?.onResource) registerChildProcessResource(child, options.onResource);
  } catch (error) {
    const cleanupErrors = await cleanupStartedProcess(child);
    for (const stream of files.streams) stream.destroy();
    const results = await Promise.allSettled(files.finished);
    const errors = [
      ...cleanupErrors,
      ...results.filter((result) => result.status === "rejected").map(({ reason }) => reason),
    ];
    try {
      await rm(files.outputDir, { recursive: true, force: true });
    } catch (cleanupError) {
      errors.push(cleanupError);
    }
    if (errors.length)
      throw new AggregateError([error, ...errors], "Script startup cleanup failed");
    throw error;
  }
  return new Promise((resolve, reject) => {
    let spawnError = null;
    let settled = false;
    const termination = createTerminationController({
      child,
      abortSignal,
      timeoutMs,
      onTerminate: options.onTerminate,
      onSettle: () => settle(child.exitCode, child.signalCode),
    });
    const onLimit = () => termination.terminate("output_limit");
    pipeReadableToWritable(child.stdout, files.stdoutStream, onLimit);
    pipeReadableToWritable(child.stderr, files.stderrStream, onLimit);
    child.on("error", (error) => {
      spawnError = error;
    });
    function settle(code, signal) {
      if (settled) return;
      settled = true;
      const finalize = async () => {
        try {
          detachChildOutput(child, files.streams);
          const results = await Promise.allSettled([termination.wait(), ...files.finished]);
          const errors = results.filter((result) => result.status === "rejected");
          if (errors.length === 1) throw errors[0].reason;
          if (errors.length > 1) {
            throw new AggregateError(
              errors.map(({ reason }) => reason),
              "Script cleanup failed",
            );
          }
        } finally {
          termination.dispose();
        }
        const sizes = await finalizeOutputFiles(files);
        const outcome = {
          ...resolveProcessOutcome({ termination, code, signal, spawnError, timeoutMs }),
          ...pickOutputLimitFields(termination),
        };
        return project(files, sizes, outcome);
      };
      void finalize().then(resolve, reject);
    }
    child.once("exit", (code, signal) => {
      void Promise.allSettled(files.finished).then(() => settle(code, signal));
    });
    child.once("close", settle);
  });
}

async function projectInlineOutput(files, sizes, outcome) {
  const outputOverflow = sizes.inlineOverflow;
  const stdout = await readOutputPreview(files.stdoutPath, outputOverflow);
  const stderr = await readOutputPreview(files.stderrPath, outputOverflow);
  if (!outputOverflow) await rm(files.outputDir, { recursive: true, force: true });
  return {
    ...outcome,
    stdout,
    stderr,
    ...(outputOverflow ? { outputOverflow: true, ...projectFileOutput(files, sizes, {}) } : {}),
  };
}

function projectFileOutput(files, sizes, outcome) {
  return {
    ...outcome,
    stdoutPath: files.stdoutPath,
    stderrPath: files.stderrPath,
    stdoutBytes: sizes.stdoutBytes,
    stderrBytes: sizes.stderrBytes,
  };
}

function waitForWritableFinished(stream) {
  return new Promise((resolve, reject) => {
    stream.once("finish", resolve);
    stream.once("close", resolve);
    stream.once("error", reject);
  });
}

function detachChildOutput(child, streams) {
  for (const readable of [child?.stdout, child?.stderr]) {
    if (readable && !readable.destroyed) readable.destroy();
  }
  for (const writable of streams) {
    if (writable && !writable.writableEnded && !writable.destroyed) writable.end();
  }
}

function pipeReadableToWritable(readable, writable, onLimit) {
  if (!readable) {
    writable.end();
    return;
  }
  const maxBytes = LENGTH_THRESHOLDS.attachments.maxFileSizeBytes;
  let writtenBytes = 0;
  let limitExceeded = false;
  readable.on("data", (chunk) => {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    const remainingBytes = maxBytes > 0 ? Math.max(0, maxBytes - writtenBytes) : bytes.length;
    const retained = maxBytes > 0 ? bytes.subarray(0, remainingBytes) : bytes;
    writtenBytes += retained.length;
    if (retained.length < bytes.length && !limitExceeded) {
      limitExceeded = true;
      onLimit();
    }
    if (retained.length > 0 && writable.write(retained) === false) {
      readable.pause();
    }
  });
  writable.on("drain", () => readable.resume());
  readable.on("end", () => writable.end());
  readable.on("error", (error) => writable.destroy(error));
}

export async function runFileBacked(cmd, cwd, timeoutMs, abortSignal = null, options = {}) {
  return captureCommand({
    cmd,
    cwd,
    timeoutMs,
    abortSignal,
    options,
    kind: "executeScriptBackground",
    project: projectFileOutput,
  });
}

const COMMAND_LOOKUP_NOT_FOUND_EXIT_CODE = 1;

export function hasCommand(commandName) {
  return new Promise((resolve, reject) => {
    const lookupCommand = resolveCommandLookupExecutable(process.platform);
    execFile(lookupCommand, [commandName], { windowsHide: true }, (error) => {
      if (!error) resolve(true);
      else if (error.code === COMMAND_LOOKUP_NOT_FOUND_EXIT_CODE) resolve(false);
      else reject(error);
    });
  });
}
