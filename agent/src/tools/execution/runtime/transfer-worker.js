/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { filePath as path } from "@noobot/path-resolver";
import os from "node:os";
import http from "node:http";
import { once } from "node:events";
import { snapshotWorkspace, validateManifest } from "./transfer-workspace.js";

export async function runWorker({ endpoint, token }) {
  const headers = { authorization: `Bearer ${token}` };
  const response = await fetch(`${endpoint}/job`, { headers });
  if (!response.ok) throw new Error("execution_worker_auth_failed");
  const job = await response.json();
  if (typeof job?.shell !== "string" || !path.isAbsolute(job.shell))
    throw new Error("execution_worker_invalid_shell");
  const directory = await mkdtemp(path.join(os.tmpdir(), "noobot-execution-"));
  let child;
  let stopReason = "";
  let forceTimer;
  const stop = (reason) => {
    if (stopReason || !child) return;
    stopReason = reason;
    signalGroup(child, "SIGTERM");
    forceTimer = setTimeout(() => {
      signalGroup(child, "SIGKILL");
    }, TIME_THRESHOLDS.androidExecution.killMs);
  };
  let control;
  let timeout;
  let output;
  try {
    const originals = validateManifest(job.files);
    for (const file of originals.values()) {
      const filename = path.join(directory, file.path);
      await mkdir(path.dirname(filename), { recursive: true });
      await writeFile(filename, Buffer.from(file.data, "base64"), { flag: "wx" });
    }
    output = http.request(`${endpoint}/events`, { method: "POST", headers });
    const completion = new Promise((resolve, reject) => {
      output.on("response", (result) => {
        result.on("error", reject);
        result.resume();
        if (result.statusCode !== 200 || !output.writableEnded) {
          reject(new Error(`execution_worker_delivery_failed: HTTP ${result.statusCode}`));
          return;
        }
        result.on("end", resolve);
      });
      output.on("error", reject);
    });
    output.flushHeaders();
    const send = async (event) => {
      if (!output.write(JSON.stringify(event) + "\n")) await once(output, "drain");
    };
    child = spawn(job.shell, ["-c", job.command], {
      cwd: directory,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH,
        HOME: directory,
        TMPDIR: os.tmpdir(),
        LANG: "C.UTF-8",
        PREFIX: process.env.PREFIX,
      },
    });
    const closed = new Promise((resolve, reject) => {
      child.on("close", (code, signal) => resolve({ exitCode: code, signal }));
      child.on("error", reject);
    });

    const poll = async () => {
      try {
        const response = await fetch(`${endpoint}/control`, {
          headers: { ...headers, connection: "close" },
        });
        if (!response.ok) throw new Error("execution_worker_control_failed");
        const value = await response.json();
        if (!child || stopReason) return;
        if (value.cancel) stop("cancelled");
        else control = setTimeout(poll, TIME_THRESHOLDS.androidExecution.cancelMs);
      } catch {
        stop("interrupted");
      }
    };
    control = setTimeout(poll, TIME_THRESHOLDS.androidExecution.cancelMs);
    timeout = setTimeout(() => stop("timeout"), job.timeoutMs);
    const stream = async (readable, type) => {
      let bytes = 0;
      for await (const chunk of readable) {
        bytes += chunk.length;
        if (bytes > job.outputLimitBytes) {
          stop("output_limit");
          continue;
        }
        await send({ type, data: chunk.toString("base64") });
      }
    };
    const [result] = await Promise.race([
      Promise.all([closed, stream(child.stdout, "stdout"), stream(child.stderr, "stderr")]),
      completion,
    ]);

    signalGroup(child, "SIGKILL");
    clearTimeout(forceTimer);
    child = undefined;
    clearTimeout(control);
    clearTimeout(timeout);
    const files =
      !stopReason && result.exitCode === 0
        ? await snapshotWorkspace(directory, undefined, originals)
        : [];

    await rm(directory, { recursive: true, force: true });
    await send({ type: "result", ...result, termination: stopReason || "exited", files });
    output.end();
    await completion;
  } finally {
    output?.destroy();
    clearTimeout(control);
    clearTimeout(timeout);
    clearTimeout(forceTimer);
    if (child) {
      signalGroup(child, "SIGKILL");
    }
    await rm(directory, { recursive: true, force: true });
  }
}
import { signalGroup } from "./signal-group.js";
