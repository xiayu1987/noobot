import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { createWebSocketAuthProtocols } from "@noobot/shared/websocket-auth";
import { AGENT_COMMAND, createTurnRunCommand } from "@noobot/agent-transport-protocol";
import { createTurnLifecycleReceipt } from "@noobot/session-protocol/turn-lifecycle";
import path from "node:path";
import { fileURLToPath } from "node:url";

const adb = path.join(process.env.ANDROID_HOME || "C:/Users/xiayu/AppData/Local/Android/Sdk", "platform-tools/adb.exe");
const invoke = (args) => execFileSync(adb, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
async function waitForReady() {
  const deadline = Date.now() + 90000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const origin = invoke(["shell", "run-as", "dev.noobot.mobile", "head", "-n", "1", "files/ready"]).trim();
      if (!/^http:\/\/127\.0\.0\.1:\d+\/$/.test(origin)) throw new Error("Runtime readiness file has an invalid origin");
      const runtimePid = invoke(["shell", "pidof", "dev.noobot.mobile:runtime"]).trim();
      if (!/^\d+(?:\s+\d+)*$/.test(runtimePid)) throw new Error("Runtime process is not running");
      const forwardedPort = invoke(["forward", "tcp:0", `tcp:${new URL(origin).port}`]).trim();
      try {
        const response = await fetch(`http://127.0.0.1:${forwardedPort}/`, { signal: AbortSignal.timeout(3000) });
        if (response.ok) return origin;
        throw new Error(`Runtime HTTP health probe returned ${response.status}`);
      } finally {
        invoke(["forward", "--remove", `tcp:${forwardedPort}`]);
      }
    } catch (error) { lastError = error; }
    await delay(500);
  }
  throw new Error("Device runtime did not become ready within 90 seconds", { cause: lastError });
}
let port;
const events = [];
let reportRoot;
try {
const ready = await waitForReady();
port = invoke(["forward", "tcp:0", `tcp:${new URL(ready).port}`]).trim();
const config = JSON.parse(invoke(["shell", "run-as", "dev.noobot.mobile", "cat", "files/global.config.json"]));
const connected = await fetch(`http://127.0.0.1:${port}/api/internal/connect`, {
  method: "POST", headers: { "content-type": "application/json" },
  body: JSON.stringify({ userId: config.super_admin.user_id, connectCode: config.super_admin.connect_code }),
});
const identity = await connected.json();
if (!identity.ok) throw new Error("Device authentication failed");
const sessionId = randomUUID();
const fileName = `android-termux-${sessionId}.txt`;
const expectedContent = "hello 中文 Android";
const turnScopeId = `android-verification:${randomUUID()}`;
reportRoot = fileURLToPath(new URL(`./build/agent-verification-${sessionId}/`, import.meta.url));
await mkdir(reportRoot, { recursive: true });
const command = createTurnRunCommand({
  commandType: AGENT_COMMAND.SEND,
  identity: { sessionId, parentSessionId: "", turnScopeId },
  session: { createIfAbsent: true },
  input: { message: `请实际使用 execute_script 在当前工作空间用 Python 创建 ${fileName}，内容为 ${expectedContent}，再使用 read_file 读取确认。使用 search 搜索这个文件中的 hello。查询 Python、Node.js、Git 和 FFmpeg 的版本。最后再调用 execute_script，把 ${fileName} 声明为 outputFiles 产物，返回下载链接。只做这些本地验证，不访问外部服务，不修改其他文件。不要只给操作建议。`, attachments: [] },
  preferences: { scenario: "programming", selectedModel: process.env.NOOBOT_VERIFY_MODEL || "gpt_6_2_sol", safeConfirm: false, allowUserInteraction: false, sanitizeOutput: true, streaming: false },
  presentation: { userMessageId: `user:${turnScopeId}`, presentationMessageId: `assistant:${turnScopeId}` },
  concurrency: { expectedTurnRevision: 0, expectedAggregateVersion: 0 },
});
  if (process.env.NOOBOT_VERIFY_NATIVE === "1") command.input.message += ` 另外实际调用 execute_native_script，以 ${fileName} 为 inputs，使用 files.input(0)、files.readText、output.file 和 files.writeText 生成 native-result.txt，内容保持一致，并 return { verified: true }。不要调用浏览器、LibreOffice 或媒体接口，这些能力尚未在 Android 验收。`;
  await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/chat/ws`, createWebSocketAuthProtocols(identity.apiKey));
    let settled = false;
    const timer = setTimeout(() => { ws.terminate(); reject(new Error("Agent device verification timed out")); }, 240000);
    const finish = (error) => { if (settled) return; settled = true; clearTimeout(timer); ws.close(); error ? reject(error) : resolve(); };
    ws.on("open", () => ws.send(JSON.stringify(command)));
    ws.on("error", finish);
    ws.on("close", (code, reason) => { if (!settled) finish(new Error(`Agent connection closed before completion (${code}, ${reason.toString()})`)); });
    ws.on("message", (raw) => {
      const event = JSON.parse(raw.toString());
      events.push(event);
      if (event.event === "turn_lifecycle") {
        ws.send(JSON.stringify(createTurnLifecycleReceipt({
          eventId: event.data.identity.eventId,
          sessionId: event.data.identity.sessionId,
          turnScopeId: event.data.identity.turnScopeId,
        })));
      }
      console.log(JSON.stringify(event));
      if (event.event === "transport_error") return finish(new Error(`Agent transport failed (${event.data?.code})`));
      if (event.event === "transport_command_receipt" && event.data?.outcome === "failed") return finish(new Error(event.data.error?.message || "Agent command rejected"));
      const lifecycle = event.data?.payload;
      if (event.event === "turn_lifecycle" && lifecycle?.finishedAt) {
        if (lifecycle.state === "completed") finish();
        else finish(new Error(lifecycle.failure?.message || `Agent finished with ${lifecycle.state}`));
      }
    });
  });
  const results = events.filter((event) => event.event === "message_event" && event.data?.payload?.eventType === "tool_call_end").map((event) => ({ ...event.data.payload, parsed: JSON.parse(event.data.payload.result) }));
  assert(results.length >= 3, "Expected script and file tool results");
  const failedCalls = results.filter((result) => !result.success || !result.parsed.ok);
  assert(failedCalls.every((result) => result.tool === "execute_native_script" && ["RECOVERABLE_TOOL_INVOKE_ERROR", "RECOVERABLE_SCRIPT_FAILED"].includes(result.parsed.code) && results.slice(results.indexOf(result) + 1).some((later) => later.tool === result.tool && later.success && later.parsed.ok)), "Unrecovered tool execution failure");
  if (process.env.NOOBOT_VERIFY_NATIVE === "1") {
    const native = results.find((result) => result.tool === "execute_native_script" && result.success && result.parsed.ok);
    assert(native, "Native script tool was not called");
    assert.equal(native.parsed.script_result?.verified, true);
    assert.equal(native.parsed.output_file_count, 1);
    assert.equal(native.parsed.artifactPublication?.status, "published");
    const nativeKey = native.parsed.artifactPublication.keys[0];
    const nativeDownload = await fetch(`http://127.0.0.1:${port}/api/internal/session/${encodeURIComponent(config.super_admin.user_id)}/${sessionId}/artifact-file/${encodeURIComponent(nativeKey)}`, { headers: { Authorization: `Bearer ${identity.apiKey}` } });
    assert.equal(nativeDownload.status, 200);
    assert.equal(await nativeDownload.text(), expectedContent);
  }
  const scripts = results.filter((result) => result.tool === "execute_script");
  assert(scripts.length >= 2 && scripts.every((result) => result.parsed.mode === "termux" && result.parsed.exitCode === 0));
  assert(scripts.some((result) => result.parsed.workspaceChanges?.length > 0), "No new file was committed");
  assert(results.some((result) => result.tool === "read_file" && result.parsed.numberedContent.includes(expectedContent)));
  const searches = results.filter((result) => result.tool === "search");
  assert(searches.some((result) => result.parsed.matches?.some((match) =>
    match.path?.view === "workspace" &&
    (match.path.path === fileName || match.path.path?.endsWith(`/${fileName}`)) &&
    match.line === 1 && match.column === 1 && match.text === expectedContent
  )), "Search must return the expected file, text, line and column");
  const output = scripts.map((result) => result.parsed.stdout).join("\n");
  for (const pattern of [/Python \d/, /v\d+\.\d+\.\d+/, /git version/, /ffmpeg version/]) assert.match(output, pattern);
  const published = scripts.find((result) => result.parsed.artifactPublication?.status === "published");
  assert(published, "No output artifact published");
  const artifactKey = published.parsed.artifactPublication.keys[0];
  const download = await fetch(`http://127.0.0.1:${port}/api/internal/session/${encodeURIComponent(config.super_admin.user_id)}/${sessionId}/artifact-file/${encodeURIComponent(artifactKey)}`, { headers: { Authorization: `Bearer ${identity.apiKey}` } });
  assert.equal(download.status, 200, "Artifact download failed");
  const bytes = Buffer.from(await download.arrayBuffer());
  assert.equal(bytes.toString("utf8"), expectedContent);
  await writeFile(path.join(reportRoot, fileName), bytes);
  await writeFile(path.join(reportRoot, "verification.json"), JSON.stringify({ ok: true, sessionId, requestedModel: command.preferences.selectedModel, recoveredToolErrors: failedCalls.length, nativeVerified: process.env.NOOBOT_VERIFY_NATIVE === "1", toolCalls: results.length, fileName, artifactKey, downloadedBytes: bytes.length }, null, 2));
  console.log("PASS script execution, workspace commit, read_file, search, tool versions and artifact download");
} finally {
  if (reportRoot) await writeFile(path.join(reportRoot, "events.json"), JSON.stringify(events, null, 2));
  if (port) invoke(["forward", "--remove", `tcp:${port}`]);
  if (reportRoot) console.log(`Report saved to ${reportRoot}`);
}
