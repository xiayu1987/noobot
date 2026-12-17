import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import path from "node:path";
import { fileURLToPath } from "node:url";

const adb = path.join(process.env.ANDROID_HOME || "C:/Users/xiayu/AppData/Local/Android/Sdk", "platform-tools/adb.exe");
const invoke = (...args) => execFileSync(adb, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const shell = (...args) => invoke("shell", "run-as", "dev.noobot.mobile", ...args);
const directory = fileURLToPath(new URL(`./build/runtime-verification-${randomUUID()}/`, import.meta.url));
await mkdir(directory, { recursive: true });
const report = [];
async function waitFor(operation, timeout = 45000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try { const value = await operation(); if (value) return value; } catch {
      // The process or WebView can be temporarily unavailable during restart.
    }
    await delay(500);
  }
  throw new Error("Runtime verification deadline exceeded");
}
function pid(name = "dev.noobot.mobile:runtime") {
  try { return invoke("shell", "pidof", name); } catch { return ""; }
}
const foreground = () => invoke("shell", "dumpsys", "activity", "services", "dev.noobot.mobile")
  .split("* ServiceRecord").some((entry) => entry.includes("/.RuntimeService") && entry.includes("isForeground=true"));
const ready = () => shell("head", "-n", "1", "files/ready");
const open = () => invoke("shell", "am", "start", "-n", "dev.noobot.mobile/.Main");
async function page(origin) {
  const port = invoke("forward", "tcp:0", `localabstract:webview_devtools_remote_${pid("dev.noobot.mobile")}`);
  try {
    const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) })).json();
    const tab = tabs.find((entry) => entry.type === "page" && entry.url.startsWith(origin));
    if (!tab) return false;
    return await new Promise((resolve, reject) => {
      const ws = new WebSocket(tab.webSocketDebuggerUrl);
      const timer = setTimeout(() => { ws.terminate(); reject(new Error("WebView inspection timed out")); }, 3000);
      const finish = (error, value) => { clearTimeout(timer); ws.close(); error ? reject(error) : resolve(value); };
      ws.on("error", (error) => finish(error));
      ws.on("open", () => ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: {
        expression: "({href:location.href,ready:document.readyState,rendered:!!document.querySelector('#app')&&document.body.innerText.trim().length>20})",
        returnByValue: true,
      } })));
      ws.on("message", (raw) => {
        const response = JSON.parse(raw.toString());
        if (response.id !== 1) return;
        const value = response.result?.result?.value;
        finish(null, value?.rendered && value.ready === "complete" ? value : false);
      });
    });
  } finally { invoke("forward", "--remove", `tcp:${port}`); }
}
try {
  open();
  await waitFor(() => foreground() && pid());
  await waitFor(() => page(ready()));
  const runtimePid = pid();
  invoke("shell", "input", "keyevent", "KEYCODE_HOME");
  shell("kill", "-9", pid("dev.noobot.mobile"));
  await delay(3000);
  assert.equal(pid(), runtimePid);
  assert(foreground());
  report.push({ name: "runtime survives UI process termination", passed: true, runtimePid });
  open();
  await waitFor(() => page(ready()));
  assert.equal(pid(), runtimePid);
  report.push({ name: "recreated UI reconnects to existing runtime", passed: true });
  const oldOrigin = ready();
  shell("kill", "-9", runtimePid);
  // Reopening is an explicit user action. Sticky restart is not assumed here.
  open();
  await waitFor(() => pid() && pid() !== runtimePid && foreground() && ready() !== oldOrigin);
  const reconnected = await waitFor(() => page(ready()));
  report.push({ name: "reopening UI restarts runtime and renders its new origin", passed: true, page: reconnected });
  shell("am", "startservice", "--user", "0", "-n", "dev.noobot.mobile/.RuntimeService", "-a", "dev.noobot.mobile.STOP_RUNTIME");
  await waitFor(() => !pid());
  await delay(3000);
  assert(!pid());
  assert(!foreground());
  report.push({ name: "notification stop action stops runtime without immediate restart", passed: true });
  open();
  await waitFor(() => foreground() && pid());
  await waitFor(() => page(ready()));
  report.push({ name: "explicit app reopen starts stopped runtime", passed: true });
} catch (error) {
  report.push({ passed: false, error: error.stack });
  process.exitCode = 1;
} finally {
  await writeFile(path.join(directory, "report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ report, directory }, null, 2));
}
