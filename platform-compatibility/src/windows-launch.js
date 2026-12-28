/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import { createRequire } from "node:module";
import { bindWindowsJob } from "./windows-job.js";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";

function launchAfterJobAssignment() {
  process.once("message", (options) => {
    require(options.koffi)
      .load("kernel32.dll")
      .func("int __stdcall SetConsoleCtrlHandler(void *, int)")(null, 0);
    process.on("SIGINT", function waitForChildExit() {});
    if (options.unsetElectron) delete process.env.ELECTRON_RUN_AS_NODE;
    const child = require("node:child_process").spawn(options.executable, options.args, {
      shell: options.shell,
      stdio: "inherit",
    });
    child.once("spawn", () => process.send({ started: true }));
    child.once("error", (error) => {
      process.send({ started: false, message: error.message, code: error.code });
      process.exitCode = 1;
    });
    child.on("exit", (code) => {
      process.exitCode = code ?? 1;
    });
  });
}

function notifyJobConsoles() {
  const kernel = require(process.argv[1]).load("kernel32.dll");
  const members = new Set(JSON.parse(process.argv[2]));
  const ids = new Uint32Array(members.size + 1);
  const free = kernel.func("int __stdcall FreeConsole()");
  const attach = kernel.func("int __stdcall AttachConsole(uint32_t)");
  const list = kernel.func("uint32_t __stdcall GetConsoleProcessList(void *, uint32_t)");
  const ignore = kernel.func("int __stdcall SetConsoleCtrlHandler(void *, int)");
  const send = kernel.func("int __stdcall GenerateConsoleCtrlEvent(uint32_t, uint32_t)");
  const sent = new Set();
  for (const pid of members) {
    if (sent.has(pid)) continue;
    free();
    if (!attach(pid)) continue;
    const n = list(ids, ids.length);
    if (!n || n > ids.length) continue;
    const targets = ids.subarray(0, n);
    if (!targets.every((id) => id === process.pid || members.has(id))) continue;
    if (ignore(null, 1) && send(0, 0)) {
      targets.forEach((id) => sent.add(id));
      kernel.func("void __stdcall Sleep(uint32_t)")(120);
    }
  }
  if (!sent.size) process.exitCode = 1;
}
const gate =
  "data:text/javascript," +
  encodeURIComponent(`
 import {createRequire} from "node:module";
 const koffi=await new Promise(resolve=>process.once("message",resolve));
 createRequire(koffi)(koffi).load("kernel32.dll").func("int __stdcall SetConsoleCtrlHandler(void *, int)")(null,0);
 `);
function commandStartup(child) {
  return new Promise((resolve, reject) => {
    const disconnected = () =>
      reject(new Error("Windows launcher disconnected before command startup"));
    child.once("disconnect", disconnected);
    child.once("message", (result) => {
      child.off("disconnect", disconnected);
      child.disconnect();
      if (result.started === true) resolve(null);
      else resolve(Object.assign(new Error(result.message), { code: result.code }));
    });
  });
}

export function launchWindowsTask(command, options, { native = false } = {}) {
  const { env = process.env } = options;
  const child = spawn(
    native ? command.executable : process.execPath,
    native
      ? ["--import", gate, ...command.args]
      : ["-e", "(" + launchAfterJobAssignment.toString() + ")()"],
    {
      ...options,
      windowsHide: true,
      env: native ? env : { ...env, ELECTRON_RUN_AS_NODE: "1" },
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    },
  );
  if (!child.pid) return { child };
  let job;
  try {
    job = bindWindowsJob(child);
    child.send(
      native
        ? createRequire(import.meta.url).resolve("koffi")
        : {
            ...command,
            koffi: createRequire(import.meta.url).resolve("koffi"),
            unsetElectron: !env.ELECTRON_RUN_AS_NODE,
          },
    );
  } catch (error) {
    child.kill();
    throw error;
  }
  async function notify(members) {
    if (!members.length) return;
    await promisify(execFile)(
      process.execPath,
      [
        "-e",
        "(" + notifyJobConsoles.toString() + ")()",
        createRequire(import.meta.url).resolve("koffi"),
        JSON.stringify(members),
      ],
      {
        windowsHide: true,
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        timeout: TIME_THRESHOLDS.tools.taskStopMs,
      },
    );
  }
  return {
    child,
    job: { ...job, interrupt: () => job.withMemberIds(notify) },
    startup: native ? undefined : commandStartup(child),
  };
}
