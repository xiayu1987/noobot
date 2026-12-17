import { spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { once } from "node:events";
import { snapshotWorkspace, validateManifest } from "./transfer-workspace.mjs";

/** Invoked once per authorized task. The task directory is not a sandbox. */
export async function runWorker({ endpoint, token }) {
  const headers = { authorization: `Bearer ${token}` };
  const response = await fetch(`${endpoint}/job`, { headers });
  if (!response.ok) throw new Error("execution_worker_auth_failed");
  const job = await response.json();
  const directory = await mkdtemp(path.join(os.tmpdir(), "noobot-execution-"));
  let child;
  let stopReason = "";
  let forceTimer;
  const stop = (reason) => {
    if (stopReason || !child) return;
    stopReason = reason;
    try { process.kill(-child.pid, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }
    forceTimer = setTimeout(() => { try { process.kill(-child.pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; } }, 1000);
  };
  let control;
  let timeout;
  try {
    for (const file of validateManifest(job.files)) {
      const filename = path.join(directory, file.path);
      await mkdir(path.dirname(filename), { recursive: true });
      await writeFile(filename, Buffer.from(file.data, "base64"), { flag: "wx" });
    }
    const output = http.request(`${endpoint}/events`, { method: "POST", headers });
    output.on("error", () => stop("interrupted"));
    const completion = new Promise((resolve, reject) => {
      output.on("response", (result) => { result.resume(); result.on("end", () => result.statusCode === 200 ? resolve() : reject(new Error("execution_worker_delivery_failed"))); });
      output.on("error", reject);
    });
    const send = async (event) => {
      if (!output.write(JSON.stringify(event) + "\n")) await once(output, "drain");
    };
    child = spawn(job.shell || "/data/data/com.termux/files/usr/bin/bash", ["-c", job.command], {
      cwd: directory, detached: true, stdio: ["ignore", "pipe", "pipe"],
      env: { PATH: process.env.PATH, HOME: directory, TMPDIR: os.tmpdir(), LANG: "C.UTF-8", PREFIX: process.env.PREFIX },
    });
    const closed = new Promise((resolve, reject) => { child.on("close", (code, signal) => resolve({ exitCode: code, signal })); child.on("error", reject); });
    control = setInterval(() => {
      void fetch(`${endpoint}/control`, { headers }).then((result) => result.json()).then((value) => {
        if (value.cancel) stop("cancelled");
      }).catch(() => stop("interrupted"));
    }, 500);
    timeout = setTimeout(() => stop("timeout"), job.timeoutMs);
    const stream = async (readable, type) => {
      let bytes = 0;
      for await (const chunk of readable) {
        bytes += chunk.length;
        if (bytes > job.outputLimitBytes) { stop("output_limit"); continue; }
        await send({ type, data: chunk.toString("base64") });
      }
    };
    const [result] = await Promise.all([closed, stream(child.stdout, "stdout"), stream(child.stderr, "stderr")]);
    // Reap surviving descendants before inspecting files.
    try { process.kill(-child.pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
    clearTimeout(forceTimer);
    await send({ type: "result", ...result, termination: stopReason || "exited", files: await snapshotWorkspace(directory) });
    output.end();
    await completion;
  } finally {
    clearInterval(control);
    clearTimeout(timeout);
    clearTimeout(forceTimer);
    if (child) { try { process.kill(-child.pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; } }
    await rm(directory, { recursive: true, force: true });
  }
}
