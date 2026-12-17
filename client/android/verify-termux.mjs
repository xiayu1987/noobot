import { execFileSync } from "node:child_process";
import { mkdir, writeFile, readFile, mkdtemp } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";
import assert from "node:assert/strict";
import { runTermuxCommand } from "../../agent/src/tools/execution/runtime/termux-provider.mjs";
import { activateRuntimeParams, createDefaultRuntimeParamsDocument } from "../../shared/runtime-params.js";
import { getRuntimeThresholdSnapshot } from "../../shared/runtime-threshold-state.js";

if (!getRuntimeThresholdSnapshot()) activateRuntimeParams(createDefaultRuntimeParamsDocument());

const adb = path.join(process.env.ANDROID_HOME || "C:/Users/xiayu/AppData/Local/Android/Sdk", "platform-tools/adb.exe");
const invoke = (argumentsList) => execFileSync(adb, argumentsList, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const root = await mkdtemp(fileURLToPath(new URL("./build/device-verification-", import.meta.url)));
const workspace = path.join(root, "workspace");
await mkdir(workspace);
const report = [];
let count = 0;
async function launch(executable, argumentsList) {
  const id = (await import("node:crypto")).randomUUID();
  const port = argumentsList.at(-1).match(/127\.0\.0\.1:(\d+)/)[1];
  invoke(["reverse", `tcp:${port}`, `tcp:${port}`]);
  const filename = path.join(root, `${id}.request.json`);
  await writeFile(filename, JSON.stringify({ id, executable, arguments: argumentsList, expiresAt: Date.now() + 5000 }));
  invoke(["push", filename, `/data/local/tmp/${id}.json`]);
  invoke(["shell", "run-as", "dev.noobot.mobile", "cp", `/data/local/tmp/${id}.json`, `files/execution-bridge/${id}.request.json`]);
  return {
    async inspect() {
      let content;
      try { content = invoke(["shell", "run-as", "dev.noobot.mobile", "cat", `files/execution-bridge/${id}.result.json`]); }
      catch (error) {
        if (String(error.stderr).includes("No such file or directory")) return null;
        throw new Error(`Cannot inspect Termux callback ${id}`, { cause: error });
      }
      return JSON.parse(content);
    },
    async cleanup() { invoke(["reverse", "--remove", `tcp:${port}`]); },
  };
}
async function execute(command, options = {}) {
  return runTermuxCommand({ command, cwd: workspace, timeoutMs: 20000,
    outputDirectory: path.join(root, `output-${++count}`), mutationRoot: path.join(root, "mutations"),
    authorize: async () => {}, authorizeInput: async () => {}, launch, checkAvailable: async () => true, ...options });
}
async function check(name, operation) {
  const started = Date.now();
  try { await operation(); report.push({ name, passed: true, durationMs: Date.now() - started }); }
  catch (error) { report.push({ name, passed: false, error: error.stack }); process.exitCode = 1; }
  await writeFile(path.join(root, "report.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report.at(-1)));
}
await writeFile(path.join(workspace, "输入.txt"), "中文 input\n");
await check("python reads staged input and returns workspace changes", async () => {
  const result = await execute("python -c \"from pathlib import Path; print(Path('输入.txt').read_text()); Path('result.txt').write_text('hello 中文')\"");
  assert.equal(result.exitCode, 0);
  assert.match(result.stdout, /中文 input/);
  assert.equal(await readFile(path.join(workspace, "result.txt"), "utf8"), "hello 中文");
});
await check("stdout stderr and nonzero exit", async () => {
  const result = await execute("printf changed > result.txt; printf unexpected > failed.txt; printf stdout; printf stderr >&2; exit 7");
  assert.equal(result.exitCode, 7);
  assert.equal(result.stdout, "stdout");
  assert.equal(result.stderr, "stderr");
  assert.deepEqual(result.workspaceChanges, []);
  assert.equal(await readFile(path.join(workspace, "result.txt"), "utf8"), "hello 中文");
  await assert.rejects(readFile(path.join(workspace, "failed.txt")), { code: "ENOENT" });
});
await check("10 MiB output transferred outside Intent", async () => {
  const result = await execute("python -c \"import sys; sys.stdout.write('A'*10485760)\"");
  assert.equal(result.stdoutBytes, 10485760);
  assert.equal((await readFile(result.stdoutPath)).length, 10485760);
});
await check("timeout kills process group", async () => {
  const result = await execute("printf unexpected > timeout.txt; sleep 60", { timeoutMs: 1200 });
  assert.equal(result.termination, "timeout");
  assert.deepEqual(result.workspaceChanges, []);
  await assert.rejects(readFile(path.join(workspace, "timeout.txt")), { code: "ENOENT" });
});
await check("cancellation reaches worker", async () => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const result = await execute("printf unexpected > cancelled.txt; sleep 60", { abortSignal: controller.signal });
    assert.equal(result.termination, "aborted");
    assert.deepEqual(result.workspaceChanges, []);
    await assert.rejects(readFile(path.join(workspace, "cancelled.txt")), { code: "ENOENT" });
  }
  finally { clearTimeout(timer); }
});
console.log(`Report saved to ${root}`);
