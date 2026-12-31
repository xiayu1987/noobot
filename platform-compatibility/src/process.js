/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { execFile, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { normalizePlatform, PLATFORM } from "./platform.js";
import { text } from "@noobot/shared/value";
import { windowsStartToken } from "./windows-job.js";
import { forceStopWindowsTree } from "./windows-process-tree.js";

const WINDOWS_PROCESS_ENV_KEYS = Object.freeze([
  "SystemRoot",
  "WINDIR",
  "ComSpec",
  "PATHEXT",
  "SystemDrive",
]);
const NETWORK_PROXY_ENV_KEYS = Object.freeze([
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "ALL_PROXY",
  "NO_PROXY",
  "http_proxy",
  "https_proxy",
  "all_proxy",
  "no_proxy",
]);
const LIBREOFFICE_EXECUTABLE_ENV_KEYS = Object.freeze([
  "LIBRE_OFFICE_EXE",
  "LIBREOFFICE_EXE",
  "SOFFICE_EXE",
  "SOFFICE_PATH",
]);
const BROWSER_PROFILE_ROOT_ENV_KEYS = Object.freeze(["NOOBOT_BROWSER_PROFILE_ROOT"]);
const HEADED_DISPLAY_ENV_KEYS = Object.freeze(["DISPLAY", "WAYLAND_DISPLAY"]);
const BROWSER_PROFILE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const WINDOWS_OUTPUT_ENCODINGS = Object.freeze({
  ja: "shift_jis",
  ko: "euc-kr",
});

export function usesDetachedProcessGroup(platform = process.platform) {
  return normalizePlatform(platform) !== PLATFORM.WINDOWS;
}

export function resolveCommandLookupExecutable(platform = process.platform) {
  return normalizePlatform(platform) === PLATFORM.WINDOWS ? "where" : "which";
}

export function resolveLocalSocketPath(name, { platform = process.platform } = {}) {
  if (!/^[a-zA-Z0-9-]{1,90}$/.test(name)) {
    throw new TypeError("Local socket name must contain 1 to 90 ASCII letters, digits or hyphens");
  }
  return normalizePlatform(platform) === PLATFORM.WINDOWS ? `\\\\.\\pipe\\${name}` : `/tmp/${name}`;
}

export function decodeCommandOutput(
  value,
  { platform = process.platform, locale = Intl.DateTimeFormat().resolvedOptions().locale } = {},
) {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value || "");
  if (!bytes.length) return "";
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    void 0;
  }
  if (normalizePlatform(platform) !== PLATFORM.WINDOWS) return bytes.toString("utf8");
  const normalizedLocale = text(locale).toLowerCase().replaceAll("_", "-");
  const language = normalizedLocale.split("-")[0];
  const encoding =
    language === "zh"
      ? /^zh-(tw|hk|mo)(-|$)/.test(normalizedLocale)
        ? "big5"
        : "gbk"
      : WINDOWS_OUTPUT_ENCODINGS[language] || "windows-1252";
  return new TextDecoder(encoding).decode(bytes);
}

export function resolveLibreOfficeExecutable({
  platform = process.platform,
  sourceEnv = process.env,
} = {}) {
  for (const key of LIBREOFFICE_EXECUTABLE_ENV_KEYS) {
    const value = text(sourceEnv[key]);
    if (value) return value;
  }
  return normalizePlatform(platform) === PLATFORM.WINDOWS ? "soffice.com" : "libreoffice";
}

export function resolveBrowserExecutable({
  playwrightExecutable = "",
  sourceEnv = process.env,
} = {}) {
  return text(
    sourceEnv.NOOBOT_PLAYWRIGHT_CHROMIUM_PATH ||
      sourceEnv.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||
      playwrightExecutable,
  );
}

export function buildRestrictedProcessEnv({
  home = "",
  temp = "",
  platform = process.platform,
  sourceEnv = process.env,
  runElectronAsNode = true,
} = {}) {
  return buildRestrictedProcessEnvironment({
    home,
    temp,
    platform,
    sourceEnv,
    runElectronAsNode,
  });
}

export function resolveBrowserProfileRoot({ sourceEnv = process.env } = {}) {
  for (const key of BROWSER_PROFILE_ROOT_ENV_KEYS) {
    const value = text(sourceEnv[key]);
    if (value) return value;
  }
  return "";
}

export function isBrowserProfileNameAllowed(value) {
  return BROWSER_PROFILE_NAME_PATTERN.test(String(value || ""));
}

export function supportsHeadedBrowser({
  platform = process.platform,
  sourceEnv = process.env,
} = {}) {
  if (normalizePlatform(platform) !== PLATFORM.LINUX) return true;
  return HEADED_DISPLAY_ENV_KEYS.some((key) => text(sourceEnv[key]).length > 0);
}

function buildRestrictedProcessEnvironment({ home, temp, platform, sourceEnv, runElectronAsNode }) {
  const environment = {
    PATH: sourceEnv.PATH || "",
    HOME: home,
    TMPDIR: temp,
    LANG: "C.UTF-8",
    ...(runElectronAsNode ? { ELECTRON_RUN_AS_NODE: "1" } : {}),
  };
  for (const key of NETWORK_PROXY_ENV_KEYS) {
    if (text(sourceEnv[key])) environment[key] = sourceEnv[key];
  }
  if (normalizePlatform(platform) !== PLATFORM.WINDOWS) return environment;
  for (const key of WINDOWS_PROCESS_ENV_KEYS) {
    if (text(sourceEnv[key])) environment[key] = sourceEnv[key];
  }
  environment.USERPROFILE = home;
  environment.TEMP = temp;
  environment.TMP = temp;
  return environment;
}

async function signalProcessGroup(target, signal, processKill, confirmExited) {
  try {
    processKill(target, signal);
    return false;
  } catch (error) {
    if (error.code === "ESRCH") return true;
    if (error.code === "EPERM" && (await confirmExited())) return true;
    throw error;
  }
}

function processTargetExists(target, processKill) {
  try {
    processKill(target, 0);
    return true;
  } catch (error) {
    if (error.code === "ESRCH") return false;
    throw error;
  }
}

export function isProcessAlive(pid) {
  return Number.isInteger(pid) && pid > 0 && processTargetExists(pid, process.kill);
}

function readProcessIdentityCommand(command, args) {
  try {
    return execFileSync(command, args, {
      encoding: "utf8",
      timeout: TIME_THRESHOLDS.tools.processControlTimeoutMs,
      windowsHide: true,
    }).trim();
  } catch (error) {
    if (error.code === "ESRCH" || error.status === 1) return "";
    throw error;
  }
}

export function readProcessStartToken(pid, platform = process.platform) {
  if (!Number.isSafeInteger(pid) || pid <= 0)
    throw new TypeError("Process identity requires a positive PID");
  const normalized = normalizePlatform(platform);
  if (normalized === PLATFORM.MACOS)
    return readProcessIdentityCommand("ps", ["-p", String(pid), "-o", "lstart="]);
  if (normalized === PLATFORM.WINDOWS) return windowsStartToken(pid);
  if (normalized !== PLATFORM.LINUX && normalized !== PLATFORM.ANDROID) return "";
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    const fields = stat
      .slice(stat.lastIndexOf(")") + 2)
      .trim()
      .split(/\s+/u);
    if (["Z", "X", "x"].includes(fields[0])) return "";
    return fields[19] || "";
  } catch (error) {
    if (error.code === "ENOENT") return "";
    throw error;
  }
}

export function processResourceMatches(resource) {
  return (
    resource?.kind === "process-tree" &&
    normalizePlatform(resource.platform) === normalizePlatform(process.platform) &&
    isProcessAlive(resource.pid) &&
    readProcessStartToken(resource.pid, resource.platform) === resource.startToken
  );
}

export function createProcessTreeResource(pid, platform = process.platform) {
  const startToken = readProcessStartToken(pid, platform);
  if (!startToken) throw new Error(`Cannot identify process ${pid}`);
  return { kind: "process-tree", pid, platform, startToken };
}

export function registerChildProcessResource({ pid }, register) {
  if (pid === undefined) return;
  let resource;
  try {
    resource = createProcessTreeResource(pid);
  } catch (error) {
    if (Number.isSafeInteger(pid) && pid > 0 && !isProcessAlive(pid)) return;
    throw error;
  }
  register(resource);
}

async function processResourceAlreadyExited(resource, options) {
  if (
    resource?.kind !== "process-tree" ||
    normalizePlatform(resource.platform) !== normalizePlatform(process.platform) ||
    !usesDetachedProcessGroup(resource.platform) ||
    isProcessAlive(resource.pid)
  )
    return false;
  return confirmProcessGroupExited(-resource.pid, execFile, options.controlTimeoutMs);
}

export async function terminateProcessTreeResource(resource, options) {
  if (!processResourceMatches(resource)) {
    if (!(await processResourceAlreadyExited(resource, options)))
      throw new Error(`Process tree ${resource?.pid} identity cannot be confirmed`);
    return { confirmedExited: true, confirmedAt: Date.now(), resource };
  }
  await terminateProcessTree(resource.pid, { ...options, platform: resource.platform, resource });
  if (processResourceMatches(resource))
    throw new Error(`Process tree ${resource.pid} remains alive`);
  return { confirmedExited: true, confirmedAt: Date.now(), resource };
}

async function confirmProcessGroupExited(target, execFileImpl, controlTimeoutMs) {
  const output = await new Promise((resolve, reject) => {
    execFileImpl(
      "ps",
      ["-A", "-o", "pgid=", "-o", "stat="],
      { encoding: "utf8", timeout: controlTimeoutMs },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });
  let hasLiveMember = false;
  for (const line of output.trim().split("\n")) {
    if (!line.trim()) continue;
    const match = /^\s*(\d+)\s+([A-Za-z][A-Za-z0-9+<>=sNlLWX-]*)\s*$/.exec(line);
    if (!match) throw new Error("Invalid process group state snapshot");
    if (Number(match[1]) === -target && !match[2].startsWith("Z")) hasLiveMember = true;
  }
  return !hasLiveMember;
}

async function confirmProcessTargetRemoved(target, processKill, confirmExited) {
  try {
    return !processTargetExists(target, processKill);
  } catch (error) {
    if (error.code === "EPERM" && (await confirmExited())) return true;
    throw error;
  }
}

async function waitForProcessRemoval(target, timeoutMs, processKill, confirmExited) {
  const deadline = performance.now() + timeoutMs;
  while (true) {
    if (await confirmProcessTargetRemoved(target, processKill, confirmExited)) return true;
    const remainingMs = deadline - performance.now();
    if (remainingMs <= 0) return false;
    await delay(Math.min(10, remainingMs));
  }
}

export async function terminateProcessTree(
  pid,
  {
    graceMs,
    settleMs,
    controlTimeoutMs,
    platform = process.platform,
    execFileImpl = execFile,
    windowsProcessesImpl,
    resource,
    processKill = process.kill,
  },
) {
  if (!Number.isInteger(pid) || pid <= 0) throw new TypeError("Process tree PID is required");
  if (!Number.isFinite(graceMs) || graceMs < 0 || !Number.isFinite(settleMs) || settleMs <= 0) {
    throw new TypeError("Process tree termination requires valid graceMs and settleMs");
  }
  if (!Number.isFinite(controlTimeoutMs) || controlTimeoutMs <= 0) {
    throw new TypeError("Process tree termination requires a positive controlTimeoutMs");
  }
  if (!usesDetachedProcessGroup(platform)) {
    await forceStopWindowsTree(pid, { windowsProcessesImpl, settleMs, controlTimeoutMs, resource });
    return;
  }
  const target = -pid;
  const confirmExited = () => confirmProcessGroupExited(target, execFileImpl, controlTimeoutMs);
  if (graceMs > 0) {
    if (await signalProcessGroup(target, "SIGTERM", processKill, confirmExited)) return;
    if (await waitForProcessRemoval(target, graceMs, processKill, confirmExited)) return;
  }
  if (await signalProcessGroup(target, "SIGKILL", processKill, confirmExited)) return;
  if (!(await waitForProcessRemoval(target, settleMs, processKill, confirmExited))) {
    throw new Error(`Process tree ${pid} did not exit after forced termination`);
  }
}

export function createProcessTreeTerminator(
  child,
  { graceMs, settleMs, controlTimeoutMs, onTerminate, terminateProcess = terminateProcessTree },
) {
  let operation = null;
  let retry = false;

  return {
    terminate() {
      if (retry) operation = null;
      retry = false;
      operation ??= Promise.allSettled([
        Promise.resolve().then(() => onTerminate?.()),
        Promise.resolve().then(() => {
          if (child.pid === undefined) return;
          return terminateProcess(child.pid, { graceMs, settleMs, controlTimeoutMs });
        }),
      ])
        .then((results) => {
          const errors = results
            .filter((result) => result.status === "rejected")
            .map((r) => r.reason);
          if (errors.length === 1) throw errors[0];
          if (errors.length > 1) throw new AggregateError(errors, "Process tree cleanup failed");
        })
        .catch((error) => {
          retry = true;
          throw error;
        });
      return operation;
    },
    wait() {
      return operation;
    },
  };
}

export { stopIdentifiedWindowsTree } from "./windows-process-tree.js";

export { ownedWindowsJob, bindWindowsJob } from "./windows-job.js";

export { launchWindowsTask } from "./windows-launch.js";
export function requestScriptStop(child, job, force) {
  if (job) return force ? job.stop(TIME_THRESHOLDS.tools.taskForceMs) : job.interrupt();
  if (child.pid && child.exitCode === null && child.signalCode === null) {
    if (!usesDetachedProcessGroup()) throw new Error("Missing job ownership");
    const target = -child.pid;
    const confirmExited = () =>
      confirmProcessGroupExited(target, execFile, TIME_THRESHOLDS.tools.processControlTimeoutMs);
    return signalProcessGroup(target, force ? "SIGKILL" : "SIGTERM", process.kill, confirmExited);
  }
}

export function taskNotificationPath(id) {
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id))
    throw new TypeError("Invalid task notification ID");
  const name = "noobot-task-" + id;
  switch (normalizePlatform(process.platform)) {
    case PLATFORM.WINDOWS:
      return "\\\\.\\pipe\\" + name;
    case PLATFORM.LINUX:
    case PLATFORM.ANDROID:
      return "\0" + name;
    default: {
      const token = Buffer.from(id.replaceAll("-", ""), "hex").toString("base64url");
      return path.join(tmpdir(), `nb-${token}.sock`);
    }
  }
}
