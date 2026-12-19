/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { ANDROID_VERIFICATION_TIME as timing } from "@noobot/shared/time-thresholds";
import path from "@noobot/path-resolver";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { createReadStream, readFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
const sdk = process.env.ANDROID_HOME;
const binary = process.platform === "win32" ? "adb.exe" : "adb";
const adb = process.env.ADB || (sdk ? path.join(sdk, "platform-tools", binary) : binary);
const serial = execFileSync(adb, ["get-serialno"], {
  encoding: "utf8",
  timeout: timing.readyMs,
}).trim();
if (!serial || serial === "unknown") throw new Error("ADB did not identify a target device");
export function runAdb(args, input) {
  return execFileSync(adb, ["-s", serial, ...args], {
    encoding: "utf8",
    input,
    timeout: timing.readyMs,
  });
}
export const invoke = (...args) => runAdb(args).trim();
export async function deviceProbe(directory, provider, seconds, adbReady) {
  if (!/^[a-z]+$/u.test(provider) || !Number.isSafeInteger(seconds) || seconds < 0)
    throw new Error("Invalid device probe parameters");
  return runDeviceCheck(
    directory,
    new URL("./check-capabilities.mjs", import.meta.url),
    [
      provider,
      String(seconds),
      ...(adbReady === undefined ? [] : [adbReady ? "online" : "offline"]),
    ],
    seconds * 1000 + timing.startupMs,
  );
}
export async function runDeviceCheck(directory, script, args, timeout) {
  if (!args.every((arg) => /^[a-zA-Z0-9_-]+$/u.test(arg)))
    throw new Error("Invalid device check argument");
  const lib = `${directory}/lib/arm64`;
  const source = readFileSync(script, "utf8");
  const execution = promisify(execFile)(
    adb,
    [
      "-s",
      serial,
      "shell",
      "-T",
      "run-as",
      appId,
      "env",
      `LD_LIBRARY_PATH=${lib}`,
      `NOOBOT_ANDROID_NODE_PATH=${lib}/libnoobot_node.so`,
      `NOOBOT_ANDROID_RIPGREP_PATH=${lib}/libnoobot_rg.so`,
      "NOOBOT_PLATFORM=android",
      "sh",
      "-c",
      `'export TMPDIR="$PWD/cache" && cd files/app && exec "$NOOBOT_ANDROID_NODE_PATH" --input-type=module - ${args.join(" ")}'`,
    ],
    { timeout },
  );
  execution.child.stdin.end(source);
  const { stdout } = await execution;
  return JSON.parse(stdout);
}
const metadata =
  process.env.NOOBOT_ANDROID_APK_METADATA ??
  fileURLToPath(new URL("./app/build/outputs/apk/debug/output-metadata.json", import.meta.url));
const artifact = JSON.parse(readFileSync(metadata, "utf8"));
export const appId = artifact.applicationId;
if (artifact.variantName !== "debug" || !/^dev\.noobot\.mobile(?:\.[a-zA-Z]\w*)*$/u.test(appId))
  throw new Error("Invalid Noobot debug application metadata");
export async function installedArtifact() {
  const { elements } = artifact;
  if (!Array.isArray(elements) || elements.length !== 1 || elements[0].type !== "SINGLE")
    throw new Error("Expected a single debug APK");
  const { outputFile } = elements[0];
  if (!/^[\w.-]+\.apk$/u.test(outputFile)) throw new Error("Invalid APK filename");
  const apk = path.join(path.dirname(metadata), outputFile);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(apk)) hash.update(chunk);
  const installed = invoke("shell", "pm", "path", appId);
  if (!/^package:\/data\/app\/[\w./=+~-]+\/base\.apk$/u.test(installed))
    throw new Error(`Expected a single installed APK for ${appId}`);
  const [digest] = invoke("shell", "sha256sum", installed.slice("package:".length)).split(/\s+/u);
  if (digest !== hash.digest("hex")) throw new Error(`Installed APK mismatch for ${appId}`);
  return { digest, directory: path.dirname(installed.slice("package:".length)) };
}
export async function verifyInstalledArtifact() {
  return (await installedArtifact()).digest;
}
export const runtimeProcess = `${appId}:runtime`;
export const shell = (...args) => invoke("shell", "run-as", appId, ...args);
export const deviceTime = () => Number(shell("date", "+%s%3N"));
export async function probeRuntime() {
  const origin = shell("head", "-n", "1", "files/ready");
  if (!/^http:\/\/127\.0\.0\.1:\d+\/$/.test(origin))
    throw new Error("Runtime readiness file has an invalid origin");
  const pid = invoke("shell", "pidof", runtimeProcess);
  if (!/^[1-9]\d*$/u.test(pid)) throw new Error("Expected one runtime process");
  const port = invoke("forward", "tcp:0", `tcp:${new URL(origin).port}`);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/`, {
      signal: AbortSignal.timeout(timing.probeMs),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error(`Runtime HTTP health probe returned ${response.status}`);
    if (invoke("shell", "pidof", runtimeProcess) !== pid)
      throw new Error("Runtime changed during probe");
    return origin;
  } finally {
    invoke("forward", "--remove", `tcp:${port}`);
  }
}
export function runtimeFrozen(runtimePid) {
  if (!/^[1-9]\d*$/u.test(runtimePid)) throw new Error("Invalid runtime PID");
  const groups = shell("cat", `/proc/${runtimePid}/cgroup`);
  const group = /^0::(?<path>\/(?:[\w.-]+\/)*[\w.-]+)$/mu.exec(groups);
  if (!group || group.groups.path.split("/").includes(".."))
    throw new Error("Cannot identify the runtime cgroup v2 path");
  const events = invoke("shell", "cat", `/sys/fs/cgroup${group.groups.path}/cgroup.events`);
  const match = /^frozen ([01])$/mu.exec(events);
  if (!match) throw new Error("Missing cgroup freezer state");
  return match[1] === "1";
}
export async function terminateRuntime(pid) {
  if (!/^[1-9]\d*$/u.test(pid) || invoke("shell", "pidof", runtimeProcess) !== pid)
    throw new Error("Runtime process changed before termination");
  shell("kill", "-9", pid);
  await polling(timing.retryMs)(() => shell("test", "!", "-d", `/proc/${pid}`) === "");
}
export const open = () => invoke("shell", "am", "start", "-n", `${appId}/dev.noobot.mobile.Main`);
export const foreground = () =>
  invoke("shell", "dumpsys", "activity", "services", appId)
    .split("* ServiceRecord")
    .some((entry) => entry.includes(".RuntimeService ") && entry.includes("isForeground=true"));
async function attempt(operation) {
  try {
    return { value: await operation() };
  } catch (error) {
    return { error };
  }
}
export function polling(interval) {
  return async function waitFor(operation, timeout = timing.readyMs) {
    const deadline = Date.now() + timeout;
    let cause;
    while (Date.now() < deadline) {
      const result = await attempt(operation);
      if (result.value) return result.value;
      if (result.error) cause = result.error;
      await delay(interval);
    }
    throw new Error("Device verification deadline exceeded", { cause });
  };
}

import { mkdir, writeFile } from "node:fs/promises";
export async function reportDirectory(kind) {
  const directory = fileURLToPath(
    new URL(`./build/${kind}-verification-${randomUUID()}/`, import.meta.url),
  );
  await mkdir(directory, { recursive: true });
  return directory;
}

export async function saveReport(directory, report) {
  await writeFile(path.join(directory, "report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ report, directory }, null, 2));
}
