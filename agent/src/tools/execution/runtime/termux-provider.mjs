import http from "node:http";
import { randomBytes } from "node:crypto";
import { readFile, mkdir, open } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { bridgeStatus, launchTermux } from "./termux-bridge.mjs";
import { snapshotWorkspace, TRANSFER_LIMITS } from "./transfer-workspace.mjs";
import { commitWorkspaceChanges } from "./transfer-commit.mjs";
import { projectScriptOutcome } from "@noobot/execution-isolation-protocol";
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";

export async function runTermuxCommand({ command, cwd, timeoutMs, abortSignal, outputDirectory, mutationRoot, authorize, authorizeInput,
  launch = launchTermux, checkAvailable = bridgeStatus }) {
  if (!await checkAvailable()) throw new Error("execution_termux_unavailable");
  abortSignal?.throwIfAborted();
  if (typeof authorize !== "function" || typeof authorizeInput !== "function") throw new Error("execution_authority_required");
  const files = await snapshotWorkspace(cwd, authorizeInput);
  abortSignal?.throwIfAborted();
  await mkdir(outputDirectory, { recursive: true });
  const stdoutPath = path.join(outputDirectory, "stdout.txt");
  const stderrPath = path.join(outputDirectory, "stderr.txt");
  const stdout = await open(stdoutPath, "wx");
  const stderr = await open(stderrPath, "wx");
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
  const finished = new Promise((resolve, reject) => { complete = resolve; failed = reject; });
  // Observe rejection while launch and mailbox polling are still in progress.
  void finished.catch(() => {});
  const source = await readFile(new URL("./termux-worker.mjs", import.meta.url), "utf8");
  const workspaceSource = await readFile(new URL("./transfer-workspace.mjs", import.meta.url), "utf8");
  const bundled = source.replace('from "./transfer-workspace.mjs"', `from "data:text/javascript;base64,${Buffer.from(workspaceSource).toString("base64")}"`);
  const maxBytes = LENGTH_THRESHOLDS.attachments.maxFileSizeBytes;
  const server = http.createServer((request, response) => {
    void (async () => {
      if (request.method === "GET" && request.url === "/worker" && !workerClaimed && request.headers.authorization === `Bearer ${bootstrapToken}`) {
        workerClaimed = true;
        response.end(bundled + `\nexport const sessionToken = ${JSON.stringify(token)};`); return;
      }
      if (request.headers.authorization !== `Bearer ${token}`) { response.writeHead(401).end(); return; }
      if (request.method === "GET" && request.url === "/job" && !claimed) {
        claimed = true;
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ command, timeoutMs, outputLimitBytes: maxBytes, files })); return;
      }
      if (request.method === "GET" && request.url === "/control" && claimed) {
        response.end(JSON.stringify({ cancel: abortSignal?.aborted === true })); return;
      }
      if (request.method === "POST" && request.url === "/events" && claimed && !eventClaimed) {
        eventClaimed = true;
        request.setTimeout(timeoutMs + 15000);
        let pending = "";
        let result;
        request.setEncoding("utf8");
        for await (const chunk of request) {
          pending += chunk;
          if (pending.length > TRANSFER_LIMITS.totalBytes * 2) throw new Error("execution_transport_quota");
          let newline;
          while ((newline = pending.indexOf("\n")) !== -1) {
            const event = JSON.parse(pending.slice(0, newline));
            pending = pending.slice(newline + 1);
            if (result) throw new Error("execution_transport_after_result");
            if (event.type === "stdout" || event.type === "stderr") {
              const bytes = Buffer.from(event.data, "base64");
              if (event.type === "stdout") { stdoutBytes += bytes.length; if (stdoutBytes > maxBytes) throw new Error("execution_output_quota"); await stdout.writeFile(bytes); }
              else { stderrBytes += bytes.length; if (stderrBytes > maxBytes) throw new Error("execution_output_quota"); await stderr.writeFile(bytes); }
            } else if (event.type === "result") result = event;
            else throw new Error("execution_transport_event_invalid");
          }
        }
        if (!result || pending) throw new Error("execution_transport_result_missing");
        response.end(); complete(result); return;
      }
      response.writeHead(409).end();
    })().catch((error) => { response.writeHead(400).end(); failed(error); });
  });
  try {
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
    const endpoint = `http://127.0.0.1:${server.address().port}`;
    const bootstrap = `const response=await fetch(${JSON.stringify(endpoint + "/worker")},{headers:{authorization:${JSON.stringify("Bearer " + bootstrapToken)}}});if(!response.ok)throw Error('worker authorization failed');const source=await response.text();const worker=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));await worker.runWorker({endpoint:${JSON.stringify(endpoint)},token:worker.sessionToken});`;
    handle = await launch("/data/data/com.termux/files/usr/bin/node", ["--input-type=module", "-e", bootstrap]);
    const deadline = Date.now() + timeoutMs + 15000;
    let monitoring = true;
    const monitorTask = (async () => {
      while (monitoring && Date.now() < deadline) {
        const observed = await handle.inspect();
        if (observed && (!claimed || observed.exitCode !== 0 || observed.error || observed.errmsg)) {
          throw new Error(`execution_termux_worker_failed ${observed.error || observed.errmsg || observed.stderr || observed.exitCode}`);
        }
        await delay(250);
      }
      if (monitoring) throw new Error("execution_termux_interrupted");
      return new Promise(() => {});
    })();
    let result;
    try { result = await Promise.race([finished, monitorTask]); }
    finally { monitoring = false; }
    if (abortSignal?.aborted) result.termination = "cancelled";
    const successful = result.termination === "exited" && result.exitCode === 0 && !result.signal;
    if (successful && !await checkAvailable()) throw new Error("execution_termux_unavailable");
    const workspaceChanges = successful ? await commitWorkspaceChanges({ root: cwd, before: files, after: result.files, mutationRoot, authorize, abortSignal }) : [];
    const termination = result.signal && result.termination === "exited" ? "signaled" :
      ({ cancelled: "aborted", interrupted: "protocol_error" })[result.termination] || result.termination;
    return { ...projectScriptOutcome({ termination, exitCode: result.exitCode, signal: result.signal,
        message: `execution_termux_${termination}` }),
      stdoutPath, stderrPath, stdoutBytes, stderrBytes, workspaceChanges,
      stdout: stdoutBytes < LENGTH_THRESHOLDS.semanticTransfer.toolResultInlineChars ? await readFile(stdoutPath, "utf8") : "",
      stderr: stderrBytes < LENGTH_THRESHOLDS.semanticTransfer.toolResultInlineChars ? await readFile(stderrPath, "utf8") : "",
      outputOverflow: stdoutBytes >= LENGTH_THRESHOLDS.semanticTransfer.toolResultInlineChars || stderrBytes >= LENGTH_THRESHOLDS.semanticTransfer.toolResultInlineChars };
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await Promise.all([stdout.close(), stderr.close(), handle?.cleanup()]);
  }
}
