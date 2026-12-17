import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const adb = path.join(process.env.ANDROID_HOME || "C:/Users/xiayu/AppData/Local/Android/Sdk", "platform-tools/adb.exe");
const invoke = (...args) => execFileSync(adb, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const shell = (...args) => invoke("shell", "run-as", "dev.noobot.mobile", ...args);
const mode = process.argv[2];
const recordPath = process.argv[3];
if (!recordPath || !["start", "check"].includes(mode)) throw new Error("Usage requires start or check and a report file path");
const root = fileURLToPath(new URL("./build/", import.meta.url));
const filename = path.resolve(root, recordPath);
if (!filename.startsWith(root)) throw new Error("Report must remain within the Android build directory");
await mkdir(path.dirname(filename), { recursive: true });
if (mode === "start") {
  const seconds = Number(process.argv[4] || 1800);
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) throw new Error("Invalid test duration");
  invoke("shell", "am", "start", "-n", "dev.noobot.mobile/.Main");
  await delay(4000);
  const id = randomUUID();
  const runtimePid = invoke("shell", "pidof", "dev.noobot.mobile:runtime");
  const request = { id, executable: "/data/data/com.termux/files/usr/bin/bash", arguments: ["-c", `printf 'started\\n'; sleep ${seconds}; printf 'finished\\n'`], expiresAt: Date.now() + 15000 };
  const requestPath = path.join(path.dirname(filename), `${id}.request.json`);
  await writeFile(requestPath, JSON.stringify(request));
  invoke("push", requestPath, `/data/local/tmp/${id}.json`);
  shell("cp", `/data/local/tmp/${id}.json`, `files/execution-bridge/${id}.request.json`);
  let started = false;
  for (let index = 0; index < 40; index++) {
    await delay(250);
    try {
      if (JSON.parse(shell("cat", `files/execution-bridge/${id}.state.json`)).detail === "termux_service_started") { started = true; break; }
    } catch {
      // The bridge creates the state asynchronously after dispatch.
    }
  }
  if (!started) throw new Error("Background command was not dispatched");
  invoke("shell", "input", "keyevent", "KEYCODE_HOME");
  invoke("shell", "input", "keyevent", "KEYCODE_SLEEP");
  const report = { id, seconds, startedAt: Date.now(), runtimePid, observations: [], status: "running", conditions: "USB connected, no battery policy changes, screen put to sleep" };
  await writeFile(filename, JSON.stringify(report, null, 2), { flag: "wx" });
  console.log(JSON.stringify({ filename, ...report }, null, 2));
} else {
  const report = JSON.parse(await readFile(filename, "utf8"));
  let runtimePid = "";
  try { runtimePid = invoke("shell", "pidof", "dev.noobot.mobile:runtime"); } catch {
    // A missing process is recorded as a failed observation below.
  }
  let result = null;
  try { result = JSON.parse(shell("cat", `files/execution-bridge/${report.id}.result.json`)); } catch {
    // The result does not exist until the Termux callback arrives.
  }
  let bridgeUpdatedAt = 0;
  try { bridgeUpdatedAt = JSON.parse(shell("cat", "files/execution-bridge/status.json")).updatedAt; } catch {
    // An unavailable heartbeat must fail the liveness check.
  }
  const services = invoke("shell", "dumpsys", "activity", "services", "dev.noobot.mobile");
  const foreground = services.split("* ServiceRecord").some((entry) => entry.includes("/.RuntimeService") && entry.includes("isForeground=true"));
  const display = invoke("shell", "dumpsys", "power");
  const asleep = /mWakefulness=(Asleep|Dozing)/.test(display);
  const elapsedMs = Date.now() - report.startedAt;
  const bridgeAgeMs = Date.now() - bridgeUpdatedAt;
  const observation = { at: Date.now(), elapsedMs, runtimePid, foreground, asleep, bridgeAgeMs, resultReceived: !!result };
  report.observations.push(observation);
  if (!runtimePid || runtimePid !== report.runtimePid || !foreground || !asleep || bridgeAgeMs > 15000) report.status = "failed";
  if (result) {
    report.result = result;
    report.status = report.status !== "failed" && elapsedMs >= (report.seconds - 2) * 1000 && result.stdout === "started\nfinished\n" && result.exitCode === 0 ? "passed" : "failed";
  } else if (elapsedMs > (report.seconds + 180) * 1000) report.status = "failed";
  await writeFile(filename, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ filename, status: report.status, observation, result }, null, 2));
  if (report.status === "failed") process.exitCode = 1;
}
