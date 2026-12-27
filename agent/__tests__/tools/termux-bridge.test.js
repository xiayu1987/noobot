/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import {
  buildAgentContext,
  buildAttachmentService,
  createScriptTool,
  parseToolResult,
} from "./helpers/file-script-length-guards-helper.js";
import { createTestAttachmentService } from "../helpers/test-runtime-context.js";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, rename, writeFile, rm } from "node:fs/promises";
import { ubuntuAdapter } from "../../src/tools/execution/runtime/ubuntu-provider.js";
import { termuxAdapter } from "../../src/tools/execution/runtime/termux-provider.js";
import { execFileSync } from "node:child_process";
import { runWorker } from "../../src/tools/execution/runtime/transfer-worker.js";
import { runTransferCommand } from "../../src/tools/execution/runtime/transfer-runner.js";
import os from "node:os";
import path from "node:path";
import { androidCapabilities } from "../../src/tools/execution/runtime/execution-runtime.js";
import {
  parseBridgeStatus,
  TERMUX_BASH,
} from "@noobot/execution-isolation-protocol/android-bridge";
import { readBridgeStatus } from "../../src/tools/execution/runtime/android-bridge.js";
import {
  probeTermux,
  launchTermux,
  bridgeStatus,
} from "../../src/tools/execution/runtime/termux-bridge.js";

async function useBridge(context) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "noobot-termux-bridge-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const previous = process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE;
  process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE = directory;
  context.after(() => {
    if (previous === undefined) delete process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE;
    else process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE = previous;
  });
  return directory;
}

test("transfer authentication separates bootstrap, job and event capabilities", async (context) => {
  const cwd = await useBridge(context);
  const command = "printf authorized";
  const result = await runTransferCommand({
    command,
    cwd,
    timeoutMs: 5000,
    outputDirectory: path.join(cwd, "output"),
    mutationRoot: path.join(cwd, "mutations"),
    authorize: () => assert.fail("unexpected mutation"),
    authorizeInput: () => assert.fail("empty workspace"),
    checkAvailable: async () => true,
    provider: "test",
    shell: "/bin/sh",
    async launch(bootstrap) {
      const endpoint = /http:\/\/127\.0\.0\.1:\d+/u.exec(bootstrap)[0];
      const bootstrapToken = /Bearer ([a-f0-9]{64})/u.exec(bootstrap)[1];
      const get = (route, token) =>
        fetch(`${endpoint}${route}`, {
          headers: token ? { authorization: `Bearer ${token}` } : {},
        });
      for (const token of [undefined, "wrong", bootstrapToken]) {
        assert.equal((await get("/job", token)).status, 401);
        assert.equal((await get("/control", token)).status, 401);
        assert.equal(
          (
            await fetch(`${endpoint}/events`, {
              method: "POST",
              headers: token ? { authorization: `Bearer ${token}` } : {},
            })
          ).status,
          401,
        );
      }
      const response = await get("/worker", bootstrapToken);
      assert.equal(response.status, 200);
      const source = await response.text();
      const token = /export const sessionToken = "([a-f0-9]{64})"/u.exec(source)[1];
      assert.notEqual(token, bootstrapToken);
      assert.equal((await get("/worker", bootstrapToken)).status, 401);
      const job = await get("/job", token);
      assert.equal(job.status, 200);
      assert.equal((await job.json()).command, command);
      assert.equal((await get("/job", token)).status, 409);
      const completed = await fetch(`${endpoint}/events`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body:
          JSON.stringify({
            type: "result",
            exitCode: 0,
            signal: null,
            termination: "exited",
            files: [],
          }) + "\n",
      });
      assert.equal(completed.status, 200);
      assert.equal(
        (
          await fetch(`${endpoint}/events`, {
            method: "POST",
            headers: { authorization: `Bearer ${token}` },
          })
        ).status,
        409,
      );
      return { inspect: async () => null, cleanup: async () => {} };
    },
  });
  assert.equal(result.exitCode, 0);
});

test("worker requires an explicit absolute shell before staging files", async (context) => {
  for (const shell of [undefined, "bash"]) {
    const fetch = context.mock.method(globalThis, "fetch", async () => Response.json({ shell }));
    await assert.rejects(runWorker({ endpoint: "http://localhost" }), /invalid_shell/u);
    fetch.mock.restore();
  }
});

async function ubuntuFixture(context) {
  const root = await useBridge(context);
  const directory = path.join(root, "bridge");
  const cwd = path.join(root, "work");
  await mkdir(directory);
  await mkdir(cwd);
  process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE = directory;
  const previous = process.env.NOOBOT_ANDROID_NODE_PATH;
  process.env.NOOBOT_ANDROID_NODE_PATH = path.join(root, "node");
  context.after(() => {
    if (previous === undefined) delete process.env.NOOBOT_ANDROID_NODE_PATH;
    else process.env.NOOBOT_ANDROID_NODE_PATH = previous;
  });
  const launcher = `#!/bin/sh
set -eu
while [ "$1" != "-w" ]; do shift; done
test "$2" = /tmp
shift 6
test "$1" = /usr/bin/node
shift
exec "${process.execPath}" --import=data:text/javascript,delete%20process.getBuiltinModule "$@"
`;
  await writeFile(path.join(root, "libproot.so"), launcher, { mode: 0o700 });
  const status = {
    installed: false,
    authorized: false,
    provider: "ubuntu",
    adbReady: false,
    adbSession: "",
    accessibilityReady: false,
    accessibilitySession: "",
    ubuntuReady: true,
    updatedAt: Date.now(),
  };
  await writeFile(path.join(directory, "status.json"), JSON.stringify(status));
  return { root, cwd };
}

test("Ubuntu execute_script checks outputs before commit and publishes the worker bytes", async (context) => {
  if (process.platform !== "linux") return context.skip("Linux launch fixture");
  const { cwd } = await ubuntuFixture(context);
  const captured = [];
  const base = buildAttachmentService();
  const attachmentService = createTestAttachmentService({
    async ingestGeneratedArtifacts(payload) {
      captured.push(...payload.artifacts);
      return base.ingestGeneratedArtifacts(payload);
    },
  });
  const identity = { sessionId: "workspace", turnScopeId: "turn:workspace" };
  const agentContext = buildAgentContext(cwd, "primary-user", {
    identity,
    runtime: {
      attachmentService,
      sessionManager: {
        async commitAuthorityEvent() {
          return { committed: true };
        },
      },
      systemRuntime: { isSuperUser: true, config: { safeConfirm: false } },
    },
  });
  const [tool] = createScriptTool({
    agentContext,
    executionCapabilities: { provider: "ubuntu", shell: true },
  });
  assert.equal(tool.metadata.executionCapability, "managed");
  let pickups = 0;
  const invoke = (output, outputCapture) =>
    tool.invoke(
      {
        command: `printf ${outputCapture} > '报告 1.txt'`,
        riskLevel: "low",
        outputCapture,
        outputFiles: [output],
      },
      {
        configurable: {
          managedExecution: { begin: () => pickups++, signal: new AbortController().signal },
          transferIdentity: {
            ...identity,
            transferId: `transfer:${outputCapture}`,
            presentationMessageId: "message:workspace",
            runId: "run:workspace",
            producer: { type: "tool", id: `call:${outputCapture}` },
          },
        },
      },
    );
  await assert.rejects(invoke("missing.txt", "inline"), { code: "RECOVERABLE_FILE_NOT_FOUND" });
  await assert.rejects(readFile(path.join(cwd, "报告 1.txt")), { code: "ENOENT" });
  assert.equal(captured.length, 0);
  for (const mode of ["inline", "file"]) {
    const result = parseToolResult(await invoke("报告 1.txt", mode));
    assert.deepEqual(result.workspaceChanges, ["报告 1.txt"]);
    assert.equal(result.artifactPublication.status, "published");
    assert.equal(Buffer.from(captured.at(-1).contentBase64, "base64").toString(), mode);
    assert.equal(await readFile(path.join(cwd, "报告 1.txt"), "utf8"), mode);
  }
  assert.equal(pickups, 3);
});

test("Ubuntu passes the guest directory and returns worker output and changes", async (context) => {
  if (process.platform !== "linux") return context.skip("Linux launch fixture");
  const { root, cwd } = await ubuntuFixture(context);
  const authorize = async (file) => assert.equal(file, path.join(cwd, "result.txt"));
  let prepared;
  const result = await ubuntuAdapter.run({
    async prepareOutputs(manifest) {
      assert.deepEqual(await readdir(cwd), []);
      prepared = Buffer.from(manifest.get("result.txt").data, "base64").toString();
    },
    command: "printf returned >result.txt && printf done",
    cwd,
    outputDirectory: path.join(root, "output"),
    mutationRoot: path.join(root, "mutations"),
    authorize,
    authorizeInput: authorize,
    timeoutMs: 5000,
  });
  assert.equal(result.exitCode, 0);
  assert.equal(result.stdout, "done");
  assert.equal(prepared, "returned");
  assert.equal(await readFile(path.join(cwd, "result.txt"), "utf8"), "returned");
});

for (const provider of ["android", "termux", "ubuntu"]) {
  for (const adbReady of [false, true]) {
    test(`${provider} and ADB connected=${adbReady} are independent`, async (t) => {
      const directory = await useBridge(t);
      const previous = process.env.NOOBOT_ANDROID_NODE_PATH;
      process.env.NOOBOT_ANDROID_NODE_PATH = process.execPath;
      t.after(() => {
        if (previous === undefined) delete process.env.NOOBOT_ANDROID_NODE_PATH;
        else process.env.NOOBOT_ANDROID_NODE_PATH = previous;
      });
      const adbSession = adbReady ? crypto.randomUUID() : "";
      const status = {
        provider,
        adbReady,
        adbSession,
        accessibilityReady: false,
        accessibilitySession: "",
        authorized: true,
        installed: true,
        ubuntuReady: provider === "ubuntu",
        updatedAt: Date.now(),
      };
      await writeFile(path.join(directory, "status.json"), JSON.stringify(status));
      const pending = androidCapabilities();
      if (provider === "termux") {
        const file = await t.waitFor(async () => {
          const name = (await readdir(directory)).find((entry) => entry.endsWith(".request.json"));
          assert.ok(name);
          return name;
        });
        const request = JSON.parse(await readFile(path.join(directory, file), "utf8"));
        assert.equal(request.target, "termux");
        assert.equal(request.executable, TERMUX_BASH);
        const command = request.arguments
          .map((argument) => `'${argument.replaceAll("'", "'\\''")}'`)
          .join(" ");
        const stdout = execFileSync("bash", ["--noprofile", "--norc"], {
          encoding: "utf8",
          input: `exec bash ${command}\n`,
        });
        const resultFile = path.join(directory, `${request.id}.result.json`);
        await writeFile(`${resultFile}.tmp`, JSON.stringify({ exitCode: 0, stdout }));
        await rename(`${resultFile}.tmp`, resultFile);
      }
      const result = await pending;
      assert.equal(result.provider, provider);
      assert.equal(result.shell, provider !== "android");
      if (result.shell) {
        const [tool] = createScriptTool({
          agentContext: buildAgentContext(directory, "primary-user", {
            runtime: { systemRuntime: { isSuperUser: true } },
          }),
          executionCapabilities: result,
        });
        assert.equal(tool.metadata.executionCapability, "managed");
      }
      assert.equal(result.adbShell, adbReady);
      assert.equal(result.adbSession, adbSession || undefined);
    });
  }
}

for (const provider of ["termux", "android"]) {
  test(`Termux probe rechecks the ADB session and ${provider} selection`, async (t) => {
    const directory = await useBridge(t);
    const publish = (provider, adbSession) =>
      writeFile(
        path.join(directory, "status.json"),
        JSON.stringify({
          provider,
          adbReady: true,
          adbSession,
          accessibilityReady: false,
          accessibilitySession: "",
          installed: true,
          authorized: true,
          ubuntuReady: false,
          updatedAt: Date.now(),
        }),
      );
    await publish("termux", crypto.randomUUID());
    const pending = androidCapabilities();
    const file = await t.waitFor(async () => {
      const name = (await readdir(directory)).find((entry) => entry.endsWith(".request.json"));
      assert.ok(name);
      return name;
    });
    const adbSession = crypto.randomUUID();
    await publish(provider, adbSession);
    await writeFile(
      path.join(directory, file.replace(".request.json", ".result.json")),
      JSON.stringify({ exitCode: provider === "termux" ? 1 : 0, stdout: "ready\n" }),
    );
    assert.deepEqual(await pending, { provider, shell: false, adbShell: true, adbSession });
  });
}

test("Termux probe distinguishes missing commands, delivery errors and timeout", async (context) => {
  const directory = await useBridge(context);
  const status = { provider: "termux", installed: true, authorized: true };
  async function respond(result) {
    const pending = probeTermux(status);
    const { waitFor } = context;
    const request = await waitFor(async () => {
      const name = (await readdir(directory)).find((entry) => entry.endsWith(".request.json"));
      assert.ok(name);
      return name;
    });
    const file = request.replace(".request.json", ".result.json");
    await writeFile(path.join(directory, file), JSON.stringify(result));
    return pending;
  }
  const stdout = "ready\n";
  assert.deepEqual(await respond({ exitCode: 0, stdout }), { shell: true });
  assert.deepEqual(await respond({ exitCode: 0, stdout: "/bin/node\n" }), { shell: false });
  for (const result of [{ error: "denied" }, { exitCode: 1, stdout }, { exitCode: 0 }]) {
    await assert.rejects(respond(result), /execution_termux_probe_failed/u);
  }
  await assert.rejects(probeTermux(status), /execution_termux_probe_timeout/u);
  assert.deepEqual(await readdir(directory), []);
});

test("Termux publishes a complete expiring request and cleans up the callback", async (context) => {
  const directory = await useBridge(context);
  const start = Date.now();
  const handle = await launchTermux("bash", ["-c", "true"]);
  const name = `${handle.id}.request.json`;
  assert.deepEqual(await readdir(directory), [name]);
  const payload = JSON.parse(await readFile(path.join(directory, name), "utf8"));
  assert.equal(payload.id, handle.id);
  assert.equal(payload.executable, "bash");
  assert.deepEqual(payload.arguments, ["-c", "true"]);
  assert.ok(Number.isSafeInteger(payload.expiresAt) && payload.expiresAt > start);
  assert.equal(await handle.inspect(), null);
  await writeFile(path.join(directory, `${handle.id}.result.json`), '{"exitCode":0}');
  assert.deepEqual(await handle.inspect(), { exitCode: 0 });
  await handle.cleanup();
  assert.deepEqual(await readdir(directory), []);
});

test("execution bridge rejects stale or malformed snapshots before provider selection", async (context) => {
  const file = path.join(await useBridge(context), "status.json");
  const status = {
    provider: "termux",
    adbReady: false,
    adbSession: "",
    accessibilityReady: false,
    accessibilitySession: "",
    ubuntuReady: false,
    authorized: true,
    installed: true,
    updatedAt: Date.now(),
  };
  const snapshot = JSON.stringify({ ...status, updatedAt: 1 });
  assert.equal(parseBridgeStatus(snapshot, 1).updatedAt, 1);
  assert.throws(() => parseBridgeStatus(snapshot, NaN), /invalid_clock/u);
  assert.throws(() => parseBridgeStatus(snapshot, Date.now()), /stale_status/u);
  const publish = (changes) => writeFile(file, JSON.stringify({ ...status, ...changes }));
  await assert.rejects(readBridgeStatus(), { code: "ENOENT" });
  await publish({});
  assert.equal(await bridgeStatus(), true);
  await publish({ authorized: false });
  assert.equal(await bridgeStatus(), false);
  for (const invalid of [
    { provider: "adb" },
    { adbReady: true },
    { adbSession: crypto.randomUUID() },
    { adbReady: true, adbSession: "-".repeat(36) },
    { accessibilityReady: undefined, accessibilitySession: undefined },
    { accessibilityReady: undefined },
    { accessibilitySession: undefined },
    { accessibilityReady: true },
    { accessibilitySession: crypto.randomUUID() },
    { accessibilityReady: true, accessibilitySession: "-".repeat(36) },
  ]) {
    await publish(invalid);
    await assert.rejects(readBridgeStatus(), /invalid_status/u);
  }
  await publish({ ubuntuReady: undefined });
  await assert.rejects(readBridgeStatus(), /invalid_status/u);
  await publish({ ubuntuReady: true });
  await assert.rejects(readBridgeStatus(), /invalid_status/u);
  await publish({ provider: "ubuntu", ubuntuReady: true });
  assert.equal((await readBridgeStatus()).ubuntuReady, true);
  assert.equal(await bridgeStatus(), false);
  await publish({ updatedAt: 0, provider: "ubuntu" });
  await assert.rejects(readBridgeStatus(), /stale_status/u);
  await publish({ provider: "unknown" });
  await assert.rejects(readBridgeStatus(), /invalid_status/u);
});

test("cancellation before worker pickup withdraws only the pending request", async (t) => {
  const root = await useBridge(t);
  const cwd = path.join(root, "work");
  await mkdir(cwd);
  const controller = new AbortController();
  const authorize = () => assert.fail("empty workspace");
  await writeFile(
    path.join(root, "status.json"),
    JSON.stringify({
      provider: "termux",
      adbReady: false,
      adbSession: "",
      accessibilityReady: false,
      accessibilitySession: "",
      ubuntuReady: false,
      authorized: true,
      installed: true,
      updatedAt: Date.now(),
    }),
  );
  const pending = termuxAdapter.run({
    command: "true",
    cwd,
    outputDirectory: path.join(root, "output"),
    timeoutMs: 5000,
    abortSignal: controller.signal,
    authorize,
    authorizeInput: authorize,
  });
  const file = await t.waitFor(async () => {
    const name = (await readdir(root)).find((entry) => entry.endsWith(".request.json"));
    assert.ok(name);
    return name;
  });
  const state = path.join(root, file.replace(".request.json", ".state.json"));
  await writeFile(state, JSON.stringify({ state: "unknown" }));
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.ok(!(await readdir(root)).includes(file));
  assert.equal(JSON.parse(await readFile(state, "utf8")).state, "unknown");
});
