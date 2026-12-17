import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import assert from "node:assert/strict";

const adb = path.join(process.env.ANDROID_HOME || "C:/Users/xiayu/AppData/Local/Android/Sdk", "platform-tools/adb.exe");
const invoke = (args) => execFileSync(adb, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const shell = (...args) => invoke(["shell", "run-as", "dev.noobot.mobile", ...args]);
const directory = fileURLToPath(new URL(`./build/recovery-verification-${randomUUID()}/`, import.meta.url));
await mkdir(directory, { recursive: true });
const report = [];
async function waitFor(operation, timeout = 45000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try { const value = operation(); if (value) return value; } catch {}
    await delay(250);
  }
  throw new Error("Recovery verification deadline exceeded");
}
async function stage(id, suffix, value) {
  const local = path.join(directory, `${id}.${suffix}.json`);
  await writeFile(local, JSON.stringify(value));
  invoke(["push", local, `/data/local/tmp/${id}.${suffix}.json`]);
  shell("cp", `/data/local/tmp/${id}.${suffix}.json`, `files/execution-bridge/${id}.${suffix}.json`);
}
function read(id, suffix) { return JSON.parse(shell("cat", `files/execution-bridge/${id}.${suffix}.json`)); }
async function restart(force = false) {
  if (force) invoke(["shell", "am", "force-stop", "dev.noobot.mobile"]);
  else {
    const pid = invoke(["shell", "pidof", "dev.noobot.mobile:runtime"]).trim();
    shell("kill", "-9", pid);
  }
  invoke(["shell", "am", "start", "-n", "dev.noobot.mobile/.Main"]);
  await waitFor(() => JSON.parse(shell("cat", "files/execution-bridge/status.json")).updatedAt > Date.now() - 2000);
}
try {
  invoke(["shell", "am", "start", "-n", "dev.noobot.mobile/.Main"]);
  await waitFor(() => JSON.parse(shell("cat", "files/execution-bridge/status.json")).provider === "termux");
  const id = randomUUID();
  const request = { id, executable: "/data/data/com.termux/files/usr/bin/bash", arguments: ["-c", "printf 'once\\n'; sleep 20; printf 'finished\\n'"], expiresAt: Date.now() + 60000 };
  await stage(id, "request", request);
  await waitFor(() => read(id, "state").detail === "termux_service_started");
  await restart();
  const recovered = await waitFor(() => { const value = read(id, "state"); return value.state === "unknown" && value; });
  assert.equal(recovered.state, "unknown");
  assert.equal(recovered.detail, "app_process_restarted");
  report.push({ name: "running execution becomes unknown after app process restart", passed: true, id });
  const result = await waitFor(() => read(id, "result"));
  assert.equal(result.stdout, "once\nfinished\n");
  assert.equal(result.exitCode, 0);
  report.push({ name: "original Termux execution callback survives app restart", passed: true, id });
  await restart(true);
  assert.deepEqual(read(id, "result"), result);
  assert.equal(read(id, "state").state, "completed");
  report.push({ name: "completed result remains readable after second restart", passed: true, id });
  await stage(id, "request", { ...request, arguments: ["-c", "printf REPLAYED"], expiresAt: Date.now() + 60000 });
  await waitFor(() => shell("test", "!", "-f", `files/execution-bridge/${id}.request.json`) === "");
  await delay(2000);
  assert.deepEqual(read(id, "result"), result);
  report.push({ name: "duplicate execution identifier is consumed without replay", passed: true, id });
  const orphan = randomUUID();
  invoke(["shell", "am", "force-stop", "dev.noobot.mobile"]);
  await stage(orphan, "state", { id: orphan, state: "running", updatedAt: Date.now() });
  await stage(orphan, "request", { ...request, id: orphan, arguments: ["-c", "printf REPLAYED"], expiresAt: Date.now() + 60000 });
  await restart(true);
  await waitFor(() => read(orphan, "state").state === "unknown");
  await waitFor(() => shell("test", "!", "-f", `files/execution-bridge/${orphan}.request.json`) === "");
  assert.throws(() => read(orphan, "result"));
  report.push({ name: "crash between state persistence and request removal does not dispatch", passed: true, id: orphan });
} catch (error) {
  report.push({ passed: false, error: error.stack });
  process.exitCode = 1;
} finally {
  await writeFile(path.join(directory, "report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ report, directory }, null, 2));
}
