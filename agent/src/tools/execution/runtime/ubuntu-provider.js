/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { EXECUTION_PROVIDER } from "@noobot/execution-isolation-protocol";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { spawn } from "node:child_process";
import { open, writeFile, rename } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { tryAcquireDescriptorLock } from "@noobot/platform-compatibility/descriptor-lock";
import { filePath as path } from "@noobot/path-resolver";
import { bridgeDirectory, readBridgeStatus } from "./android-bridge.js";
import { signalGroup } from "./signal-group.js";
import { runTransferCommand } from "./transfer-runner.js";

function paths() {
  const base = path.dirname(bridgeDirectory());
  const lib = path.dirname(process.env.NOOBOT_ANDROID_NODE_PATH);
  return { base, lib, root: path.join(base, "ubuntu"), lock: path.join(base, "ubuntu.busy.lock") };
}
export function ubuntuAvailable(status) {
  return status.ubuntuReady && Boolean(process.env.NOOBOT_ANDROID_NODE_PATH);
}
async function launch(source) {
  const { base, lib, root } = paths();
  const child = spawn(
    `${lib}/libproot.so`,
    [
      "--link2symlink",
      "-0",
      "-r",
      root,
      "-b",
      "/dev",
      "-b",
      "/proc",
      "-w",
      path.resolve("/", "tmp"),
      "/usr/bin/env",
      "-i",
      "HOME=/root",
      "PATH=/usr/bin:/bin:/usr/sbin:/sbin",
      "/usr/bin/node",
      "--input-type=module",
      "-e",
      source,
    ],
    {
      cwd: base,
      detached: true,
      stdio: ["ignore", "ignore", "pipe"],
      env: { LD_LIBRARY_PATH: lib, PROOT_LOADER: `${lib}/libloader.so`, PROOT_TMP_DIR: base },
    },
  );
  let observed,
    stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr = (stderr + chunk).slice(-2048);
  });
  child.on("error", (error) => {
    observed = { error: error.message };
  });
  const closed = new Promise((resolve) =>
    child.once("close", (exitCode) => {
      observed ??= { exitCode, stderr };
      resolve();
    }),
  );
  return {
    inspect: () => observed,
    async cleanup() {
      if (!observed && child.pid) {
        signalGroup(child, "SIGTERM");
        await Promise.race([
          closed,
          new Promise((resolve) =>
            setTimeout(resolve, TIME_THRESHOLDS.androidExecution.shutdownMs),
          ),
        ]);
        if (!observed) {
          signalGroup(child, "SIGKILL");
        }
      }

      if (!observed) await closed;
    },
  };
}
export const ubuntuAdapter = Object.freeze({
  provider: EXECUTION_PROVIDER.UBUNTU,
  description: "tools.script.ubuntuDescription",
  run: runUbuntuCommand,
});

async function runUbuntuCommand(options) {
  const { lock } = paths();
  const handle = await open(lock, "a", 0o600);
  try {
    if (!(await tryAcquireDescriptorLock(handle))) throw new Error("execution_ubuntu_busy");
    const id = randomUUID();
    const file = path.join(bridgeDirectory(), `${id}.state.json`);
    async function record(state, detail) {
      await writeFile(
        `${file}.tmp`,
        JSON.stringify({
          id,
          provider: ubuntuAdapter.provider,
          state,
          detail,
          updatedAt: Date.now(),
        }),
        { mode: 0o600 },
      );
      await rename(`${file}.tmp`, file);
    }
    await record("running");
    let result;
    try {
      result = await runTransferCommand({
        ...options,
        shell: "/bin/bash",
        provider: ubuntuAdapter.provider,
        launch,
        checkAvailable: async () => ubuntuAvailable(await readBridgeStatus()),
      });
    } catch (error) {
      await record("failed", "execution_error");
      throw error;
    }
    await record(result.ok && result.exitCode === 0 ? "completed" : "failed", result.termination);
    return result;
  } finally {
    await handle.close();
  }
}
