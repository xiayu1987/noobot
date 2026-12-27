/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { decodeToolResultText } from "@noobot/event-protocol/tool-result";
import { createTestRuntimeContext } from "../helpers/test-runtime-context.js";
import { createTestAgentExecutionScope } from "../helpers/agent-execution-scope.js";
import { createAdbShellTool } from "../../src/tools/execution/adb-shell-tool.js";
import {
  activateRuntimeParams,
  createDefaultRuntimeParamsDocument,
} from "../../../shared/runtime-params.js";
import { getRuntimeThresholdSnapshot } from "../../../shared/runtime-threshold-state.js";

if (!getRuntimeThresholdSnapshot()) activateRuntimeParams(createDefaultRuntimeParamsDocument());

async function fixture(t) {
  const basePath = await mkdtemp(path.join(tmpdir(), "noobot-adb-test-"));
  const previous = process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE;
  process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE = basePath;
  t.after(async () => {
    if (previous === undefined) delete process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE;
    else process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE = previous;
    await rm(basePath, { recursive: true, force: true });
  });
  const agentContext = createTestAgentExecutionScope(
    createTestRuntimeContext({
      basePath,
      identity: { sessionId: "adb-test" },
      globalConfig: { security: { executionIsolation: { mode: "host" } } },
      systemRuntime: { persistenceScope: null, isSuperUser: true },
    }),
    { tools: [{ name: "execute_adb_shell" }] },
  );
  const capabilities = { provider: "android", adbSession: crypto.randomUUID(), adbShell: true };
  const [tool] = createAdbShellTool({ agentContext }, capabilities);
  async function publish(name, value) {
    const dest = path.join(basePath, name);
    await writeFile(`${dest}.tmp`, JSON.stringify(value));
    await rename(`${dest}.tmp`, dest);
  }
  const status = {
    ...capabilities,
    provider: "termux",
    installed: false,
    authorized: false,
    ubuntuReady: false,
    adbReady: true,
    accessibilityReady: false,
    accessibilitySession: "",
    updatedAt: Date.now(),
  };
  await publish("status.json", status);
  const controller = new AbortController();
  const pending = tool.invoke({ command: "printf ok" }, { signal: controller.signal });
  for (let attempt = 0; attempt < 200; attempt++) {
    const request = (await readdir(basePath)).find((file) => file.endsWith(".request.json"));
    if (request) {
      const payload = JSON.parse(await readFile(path.join(basePath, request), "utf8"));
      assert.equal(payload.target, "adb");
      assert.equal(payload.session, capabilities.adbSession);
      const id = request.split(".")[0];
      return {
        complete: (value) => publish(`${id}.result.json`, value),
        disconnect: () => publish("status.json", { ...status, adbReady: false, adbSession: "" }),
        async cancel() {
          controller.abort();
          await assert.rejects(pending, { name: "AbortError" });
          for (let i = 0; i < 100; i++) {
            if ((await readdir(basePath)).length === 1) break;
            await delay(10);
          }
          assert.deepEqual(await readdir(basePath), ["status.json"]);
        },
        async result() {
          const value = decodeToolResultText(await pending);
          assert.equal(value.id, id);
          assert.deepEqual(await readdir(basePath), ["status.json"]);
          return value;
        },
      };
    }
    await delay(10);
  }
  controller.abort();
  assert.fail("Missing ADB request");
}

for (const exitCode of [0, 7]) {
  test(`ADB result protocol preserves exit ${exitCode} and separate streams`, async (t) => {
    const bridge = await fixture(t);
    await bridge.complete({ stdout: "out", stderr: "err", exitCode });
    const value = await bridge.result();
    assert.equal(value.ok, exitCode === 0);
    assert.equal(value.state, exitCode === 0 ? "completed" : "failed");
    assert.equal(value.exitCode, exitCode);
    assert.equal(value.stdout, "out");
    assert.equal(value.stderr, "err");
  });
}

test("ADB cancellation aborts the caller and clears the request and lease", async (t) => {
  const bridge = await fixture(t);
  await bridge.cancel();
});

test("ADB disconnect releases the pending lease with unknown outcome", async (t) => {
  const bridge = await fixture(t);
  await bridge.disconnect();
  const value = await bridge.result();
  assert.equal(value.ok, false);
  assert.equal(value.state, "unknown");
  assert.equal(value.code, "ADB_RESULT_UNKNOWN");
});
