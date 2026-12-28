/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";

import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";

const require = createRequire(import.meta.url);
const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;
let api;
function windows() {
  if (api) return api;
  const koffi = require("koffi");
  const kernel = koffi.load("kernel32.dll");
  const processEntry = koffi.struct({
    size: "uint32_t",
    usage: "uint32_t",
    pid: "uint32_t",
    heap: "uintptr_t",
    moduleId: "uint32_t",
    threads: "uint32_t",
    parentPid: "uint32_t",
    priority: "int32_t",
    flags: "uint32_t",
    name: koffi.array("uint16_t", 260),
  });
  const bind = (signature) => kernel.func(signature);
  api = {
    entrySize: koffi.sizeof(processEntry),
    pidOffset: koffi.offsetof(processEntry, "pid"),
    parentOffset: koffi.offsetof(processEntry, "parentPid"),
    snapshot: bind("void * __stdcall CreateToolhelp32Snapshot(uint32_t, uint32_t)"),
    first: bind("int __stdcall Process32FirstW(void *, void *)"),
    next: bind("int __stdcall Process32NextW(void *, void *)"),
    open: bind("void * __stdcall OpenProcess(uint32_t, int, uint32_t)"),
    close: bind("int __stdcall CloseHandle(void *)"),
    wait: bind("uint32_t __stdcall WaitForSingleObject(void *, uint32_t)"),
    times: bind("int __stdcall GetProcessTimes(void *, void *, void *, void *, void *)"),
    terminate: bind("int __stdcall TerminateProcess(void *, uint32_t)"),
    create: bind("void * __stdcall CreateJobObjectW(void *, str16)"),
    set: bind("int __stdcall SetInformationJobObject(void *, int, void *, uint32_t)"),
    contains: bind("int __stdcall IsProcessInJob(void *, void *, void *)"),
    assign: bind("int __stdcall AssignProcessToJobObject(void *, void *)"),
    query: bind("int __stdcall QueryInformationJobObject(void *, int, void *, uint32_t, void *)"),
    stop: bind("int __stdcall TerminateJobObject(void *, uint32_t)"),
    error: bind("uint32_t __stdcall GetLastError()"),
  };
  return api;
}
function check(ok, name) {
  if (!ok) throw new Error(name + " failed (Win32 " + windows().error() + ")");
  return ok;
}
function startToken(handle) {
  const time = Buffer.alloc(8),
    scratch = Buffer.alloc(8);
  check(windows().times(handle, time, scratch, scratch, scratch), "GetProcessTimes");
  const ticks = time.readBigUInt64LE() - 116444736000000000n;
  return (
    new Date(Number(ticks / 10000n)).toISOString().slice(0, -1) +
    String((ticks % 10000n) / 10n).padStart(3, "0") +
    "0Z"
  );
}
const TH32CS_SNAPPROCESS = 2;
const WIN32_ERROR_CODES = Object.freeze({ NO_MORE_FILES: 18, INVALID_PARAMETER: 87 });
const WAIT_STATUS = Object.freeze({ SIGNALED: 0, TIMEOUT: 258 });

export function windowsProcessParents() {
  const win = windows();
  const entry = Buffer.alloc(win.entrySize);
  entry.writeUInt32LE(win.entrySize);
  const snapshot = win.snapshot(TH32CS_SNAPPROCESS, 0);
  if (BigInt.asIntN(process.arch === "ia32" ? 32 : 64, BigInt(snapshot)) === -1n)
    throw new Error("Windows process snapshot failed");
  try {
    const parents = new Map();
    check(win.first(snapshot, entry), "Process32FirstW");
    do {
      parents.set(entry.readUInt32LE(win.pidOffset), entry.readUInt32LE(win.parentOffset));
    } while (win.next(snapshot, entry));
    if (win.error() !== WIN32_ERROR_CODES.NO_MORE_FILES)
      throw new Error("Incomplete Windows process snapshot");
    return parents;
  } finally {
    win.close(snapshot);
  }
}

export function windowsStartToken(pid) {
  const win = windows(),
    handle = win.open(0x1000, 0, pid);
  if (!handle) {
    if (win.error() === WIN32_ERROR_CODES.INVALID_PARAMETER) return "";
    throw new Error("Unable to inspect Windows process");
  }
  try {
    return startToken(handle);
  } finally {
    win.close(handle);
  }
}
export function openWindowsTarget(pid) {
  if (pid === process.pid || pid === process.ppid || pid <= 4) throw new Error("Protected process");
  const win = windows();
  const handle = win.open(0x101101, 0, pid);
  if (!handle && win.error() === WIN32_ERROR_CODES.INVALID_PARAMETER) return null;
  check(handle, "OpenProcess");
  try {
    const token = startToken(handle);
    return {
      token,
      alive: () => processRunning(handle),
      assign: (job) => check(win.assign(job, handle), "AssignProcessToJobObject"),
      terminate: () => check(win.terminate(handle, 1), "TerminateProcess"),
      close: () => win.close(handle),
    };
  } catch (error) {
    win.close(handle);
    throw error;
  }
}
function processRunning(handle) {
  const status = windows().wait(handle, 0);
  if (status === WAIT_STATUS.SIGNALED) return false;
  if (status === WAIT_STATUS.TIMEOUT) return true;
  throw new Error("Windows process wait failed: " + windows().error());
}

const jobs = new Map();
export function bindWindowsJob(child) {
  const win = windows();
  const target = openWindowsTarget(child.pid);
  if (!target) throw new Error("Launcher exited before job assignment");
  const jobId = randomUUID();
  let job;
  try {
    job = check(win.create(null, null), "CreateJobObject");
    const limits = Buffer.alloc(process.arch === "ia32" ? 112 : 144);
    limits.writeUInt32LE(JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, 16);
    check(win.set(job, 9, limits, limits.length), "SetInformationJobObject");
    target.assign(job);
  } catch (error) {
    if (job) win.close(job);
    throw error;
  } finally {
    target.close();
  }
  const identity = {
    kind: "process-tree",
    platform: "win32",
    pid: child.pid,
    startToken: target.token,
    jobId,
  };
  const active = () => {
    if (!jobs.has(jobId)) return false;
    const info = Buffer.alloc(48);
    check(win.query(job, 1, info, info.length, null), "QueryInformationJobObject");
    return info.readUInt32LE(40) > 0;
  };
  let stopping;
  async function terminateAndConfirm(handles, timeoutMs) {
    check(win.stop(job, 1), "TerminateJobObject");
    const end = performance.now() + timeoutMs;
    while (active() || handles.some(({ handle }) => processRunning(handle))) {
      if (performance.now() >= end) throw new Error("Job exit not confirmed");
      await delay(TIME_THRESHOLDS.tools.processExitPollMs);
    }
  }
  function stop(timeoutMs) {
    if (stopping) return stopping;
    if (!active()) return Promise.resolve();
    stopping = withPinnedMembers((handles) => terminateAndConfirm(handles, timeoutMs)).finally(
      () => {
        stopping = undefined;
      },
    );
    return stopping;
  }
  const finished = Promise.withResolvers();
  jobs.set(jobId, { identity, active, stop });
  child.once("exit", async function closeAfterLastMember() {
    try {
      while (active()) await delay(TIME_THRESHOLDS.tools.processExitPollMs);
      await stopping;
      finished.resolve();
    } catch (error) {
      finished.reject(error);
    } finally {
      jobs.delete(jobId);
      win.close(job);
    }
  });
  function pinJobMember(pid, handles) {
    const handle = win.open(0x101000, 0, pid);
    if (!handle) {
      if (win.error() === WIN32_ERROR_CODES.INVALID_PARAMETER) return;
      throw new Error("Cannot pin Windows job member");
    }
    const flag = Buffer.alloc(4);
    if (!win.contains(handle, job, flag)) {
      win.close(handle);
      throw new Error("Cannot verify Windows job member");
    }
    if (flag.readUInt32LE()) handles.push({ pid, handle });
    else win.close(handle);
  }
  async function withPinnedMembers(operation) {
    const handles = [];
    try {
      for (const pid of members()) pinJobMember(pid, handles);
      return await operation(handles);
    } finally {
      for (const { handle } of handles) win.close(handle);
    }
  }
  function members() {
    if (!active()) return [];
    const width = process.arch === "ia32" ? 4 : 8;
    const list = Buffer.alloc(8 + width * 4096);
    check(win.query(job, 3, list, list.length, null), "Job members");
    const count = list.readUInt32LE(4);
    const pids = [];
    for (let index = 0; index < count; index++) pids.push(list.readUInt32LE(8 + index * width));
    return pids;
  }
  const withMemberIds = (operation) =>
    withPinnedMembers((handles) => operation(handles.map(({ pid }) => pid)));
  return { identity, stop, withMemberIds, finished: finished.promise };
}
export function ownedWindowsJob(resource) {
  const job = jobs.get(resource.jobId);
  if (job && job.identity.pid === resource.pid && job.identity.startToken === resource.startToken)
    return job;
  return null;
}
