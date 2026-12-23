/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { isFunction } from "@noobot/shared/value";
import { WORKSPACE_LAYOUT } from "@noobot/workspace-protocol";
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";
import http from "node:http";
import { randomBytes } from "node:crypto";
import { readFile, mkdir, open } from "node:fs/promises";
import { filePath as path, filePathModuleUrl } from "@noobot/path-resolver";
import { setTimeout as delay } from "node:timers/promises";
import { snapshotWorkspace, TRANSFER_LIMITS } from "./transfer-workspace.js";
import { commitWorkspaceChanges } from "./transfer-commit.js";
import {
  canPublishScriptOutputs,
  projectScriptOutcome,
} from "@noobot/execution-isolation-protocol";
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";

export async function runTransferCommand({
  command,
  cwd,
  timeoutMs,
  onBegin,
  abortSignal,
  outputDirectory,
  mutationRoot,
  authorize,
  authorizeInput,
  launch,
  checkAvailable,
  provider,
  shell,
  prepareOutputs,
}) {
  if (!(await checkAvailable())) throw new Error(`execution_${provider}_unavailable`);
  abortSignal?.throwIfAborted();
  if (!isFunction(authorize) || !isFunction(authorizeInput))
    throw new Error("execution_authority_required");
  const files = await snapshotWorkspace(cwd, authorizeInput);
  abortSignal?.throwIfAborted();
  await mkdir(outputDirectory, { recursive: true });
  const stdoutPath = path.join(outputDirectory, "stdout.txt");
  const stderrPath = path.join(outputDirectory, "stderr.txt");
  await using stdout = await open(stdoutPath, "wx");
  await using stderr = await open(stderrPath, "wx");
  const token = randomBytes(32).toString("hex");
  const bootstrapToken = randomBytes(32).toString("hex");
  let workerClaimed = false;
  let claimed = false;
  let eventClaimed = false;
  let complete;
  let failed;
  let stdoutBytes = 0;
  let stderrBytes = 0;
  let handle;
  const finished = new Promise((resolve, reject) => {
    complete = resolve;
    failed = reject;
  });

  const observedResult = finished.then(
    (value) => ({ value }),
    (error) => ({ error }),
  );
  const bundled = await workerSource();
  const maxBytes = LENGTH_THRESHOLDS.attachments.maxFileSizeBytes;
  async function writeOutput(event) {
    const bytes = Buffer.from(event.data, "base64");
    if (event.type === "stdout") {
      stdoutBytes += bytes.length;
      if (stdoutBytes > maxBytes) throw new Error("execution_output_quota");
      await stdout.writeFile(bytes);
    } else {
      stderrBytes += bytes.length;
      if (stderrBytes > maxBytes) throw new Error("execution_output_quota");
      await stderr.writeFile(bytes);
    }
  }
  const server = http.createServer((request, response) => {
    void (async () => {
      if (
        request.method === "GET" &&
        request.url === "/worker" &&
        !workerClaimed &&
        request.headers.authorization === `Bearer ${bootstrapToken}`
      ) {
        workerClaimed = true;
        response.end(bundled + `\nexport const sessionToken = ${JSON.stringify(token)};`);
        return;
      }
      if (request.headers.authorization !== `Bearer ${token}`) {
        response.writeHead(401).end();
        return;
      }
      if (request.method === "GET" && request.url === "/job" && !claimed) {
        abortSignal?.throwIfAborted();
        claimed = true;
        onBegin?.();
        response.setHeader("content-type", "application/json");
        response.end(
          JSON.stringify({
            command,
            shell,
            timeoutMs,
            outputLimitBytes: maxBytes,
            files,
          }),
        );
        return;
      }
      if (request.method === "GET" && request.url === "/control" && claimed) {
        response.end(JSON.stringify({ cancel: abortSignal?.aborted === true }));
        return;
      }
      if (request.method === "POST" && request.url === "/events" && claimed && !eventClaimed) {
        eventClaimed = true;
        const result = await readEvents(request, timeoutMs, writeOutput);
        response.end();
        complete(result);
        return;
      }
      response.writeHead(409).end();
    })().catch((error) => {
      response.writeHead(400).end();
      failed(error);
    });
  });
  server.requestTimeout = timeoutMs + TIME_THRESHOLDS.androidExecution.transportMs;
  try {
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const { port } = server.address();
    const endpoint = `http://127.0.0.1:${port}`;
    const bootstrap = `const response=await fetch(${JSON.stringify(endpoint + "/worker")},{headers:{authorization:${JSON.stringify("Bearer " + bootstrapToken)}}});if(!response.ok)throw Error('worker authorization failed');const source=await response.text();const worker=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));await worker.runWorker({endpoint:${JSON.stringify(endpoint)},token:worker.sessionToken});`;
    abortSignal?.throwIfAborted();
    handle = await launch(bootstrap);
    const result = await monitor({
      abortSignal,
      timeoutMs,
      handle,
      provider,
      observedResult,
      isClaimed: () => claimed,
    });
    return await finalize(result, {
      prepareOutputs,
      provider,
      abortSignal,
      checkAvailable,
      cwd,
      files,
      mutationRoot,
      authorize,
      stdoutPath,
      stderrPath,
      stdoutBytes,
      stderrBytes,
    });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await handle?.cleanup();
  }
}

function normalizeTermination(value) {
  if (value === "cancelled") return "aborted";
  if (value === "interrupted") return "protocol_error";
  return value;
}
async function readEvents(request, timeoutMs, writeOutput) {
  request.setTimeout(timeoutMs + TIME_THRESHOLDS.androidExecution.transportMs);
  let pending = "";
  let result;
  request.setEncoding("utf8");
  async function consume(chunk) {
    pending += chunk;
    if (pending.length > TRANSFER_LIMITS.totalBytes * 2)
      throw new Error("execution_transport_quota");
    let newline;
    while ((newline = pending.indexOf("\n")) !== -1) {
      const event = JSON.parse(pending.slice(0, newline));
      pending = pending.slice(newline + 1);
      if (result) throw new Error("execution_transport_after_result");
      if (event.type === "stdout" || event.type === "stderr") {
        await writeOutput(event);
      } else if (event.type === "result") result = event;
      else throw new Error("execution_transport_event_invalid");
    }
  }
  for await (const chunk of request) await consume(chunk);
  if (!result || pending) throw new Error("execution_transport_result_missing");
  return result;
}

async function workerSource() {
  const source = await readFile(new URL("./transfer-worker.js", import.meta.url), "utf8");
  const workspaceSource = await readFile(
    new URL("./transfer-workspace.js", import.meta.url),
    "utf8",
  );
  const remoteModule = (code) =>
    `data:text/javascript;base64,${Buffer.from(code).toString("base64")}`;
  const externalImports = new Map([
    [
      "@noobot/shared/quantity-thresholds",
      `export const QUANTITY_THRESHOLDS=${JSON.stringify({ androidExecution: QUANTITY_THRESHOLDS.androidExecution })}`,
    ],
    ["@noobot/path-resolver", await readFile(new URL(filePathModuleUrl), "utf8")],
    [
      "@noobot/shared/time-thresholds",
      `export const TIME_THRESHOLDS=${JSON.stringify({ androidExecution: TIME_THRESHOLDS.androidExecution })}`,
    ],
    [
      "@noobot/shared/length-thresholds",
      `export const LENGTH_THRESHOLDS=${JSON.stringify({ androidExecution: TRANSFER_LIMITS })}`,
    ],
    [
      "@noobot/workspace-protocol",
      `export const WORKSPACE_LAYOUT=${JSON.stringify({ RUNTIME_DIR: WORKSPACE_LAYOUT.RUNTIME_DIR })}`,
    ],
  ]);
  function bundle(code) {
    for (const [name, body] of externalImports)
      code = code.replace(JSON.stringify(name), JSON.stringify(remoteModule(body)));
    return code;
  }
  externalImports.set("./transfer-workspace.js", bundle(workspaceSource));
  externalImports.set(
    "./signal-group.js",
    await readFile(new URL("./signal-group.js", import.meta.url), "utf8"),
  );
  return bundle(source);
}

async function monitor({ timeoutMs, handle, provider, observedResult, isClaimed, abortSignal }) {
  const deadline = Date.now() + timeoutMs + TIME_THRESHOLDS.androidExecution.transportMs;
  let monitoring = true;
  const monitorTask = (async () => {
    while (monitoring && Date.now() < deadline) {
      if (!isClaimed()) abortSignal?.throwIfAborted();
      const observed = await handle.inspect();
      if (
        observed &&
        (!isClaimed() || observed.exitCode !== 0 || observed.error || observed.errmsg)
      ) {
        throw new Error(`execution_${provider}_worker_failed ${JSON.stringify(observed)}`);
      }
      await delay(TIME_THRESHOLDS.androidExecution.monitorMs);
    }
    if (monitoring) throw new Error(`execution_${provider}_interrupted`);
    return new Promise(() => {});
  })();
  let result;
  try {
    const outcome = await Promise.race([observedResult, monitorTask]);
    if (outcome.error) throw outcome.error;
    result = outcome.value;
  } finally {
    monitoring = false;
  }
  return result;
}
async function finalize(
  result,
  {
    prepareOutputs,
    provider,
    abortSignal,
    checkAvailable,
    cwd,
    files,
    mutationRoot,
    authorize,
    stdoutPath,
    stderrPath,
    stdoutBytes,
    stderrBytes,
  },
) {
  if (abortSignal?.aborted) result.termination = "cancelled";
  const termination =
    result.signal && result.termination === "exited"
      ? "signaled"
      : normalizeTermination(result.termination);
  const outcome = projectScriptOutcome({
    termination,
    exitCode: result.exitCode,
    signal: result.signal,
    message: `execution_${provider}_${termination}`,
  });
  const successful = canPublishScriptOutputs(outcome);
  if (successful && !(await checkAvailable())) throw new Error(`execution_${provider}_unavailable`);
  const workspaceChanges = successful
    ? await commitWorkspaceChanges({
        root: cwd,
        before: files,
        after: result.files,
        prepareOutputs,
        mutationRoot,
        authorize,
        abortSignal,
      })
    : [];
  return {
    ...outcome,
    stdoutPath,
    stderrPath,
    stdoutBytes,
    stderrBytes,
    workspaceChanges,
    stdout:
      stdoutBytes < LENGTH_THRESHOLDS.semanticTransfer.toolResultInlineChars
        ? await readFile(stdoutPath, "utf8")
        : "",
    stderr:
      stderrBytes < LENGTH_THRESHOLDS.semanticTransfer.toolResultInlineChars
        ? await readFile(stderrPath, "utf8")
        : "",
    outputOverflow:
      stdoutBytes >= LENGTH_THRESHOLDS.semanticTransfer.toolResultInlineChars ||
      stderrBytes >= LENGTH_THRESHOLDS.semanticTransfer.toolResultInlineChars,
  };
}
