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
import {
  createToolRiskAssessment,
  runWithToolRiskAssessment,
} from "../../src/tools/execution/tool-risk.js";
import { createAndroidAccessibilityTool } from "../../src/tools/execution/android-accessibility-tool.js";
import {
  activateRuntimeParams,
  createDefaultRuntimeParamsDocument,
} from "../../../shared/runtime-params.js";
import { getRuntimeThresholdSnapshot } from "../../../shared/runtime-threshold-state.js";
import {
  ACCESSIBILITY_SCRIPT_METHODS as methods,
  ACCESSIBILITY_POLICY_VERSION,
  accessibilityPresentation,
} from "@noobot/execution-isolation-protocol/android-accessibility-script";

if (!getRuntimeThresholdSnapshot()) activateRuntimeParams(createDefaultRuntimeParamsDocument());

function scriptFor(params) {
  const [name, spec] = Object.entries(methods).find(
    ([name, spec]) =>
      spec.operation === params.operation &&
      (!["magnification", "softKeyboard"].includes(params.operation) || name.endsWith(".set")),
  );
  const rest = Object.fromEntries(
    Object.entries(params).filter(
      ([key]) =>
        ![
          "operation",
          "snapshotId",
          "nodeId",
          ...spec.args.filter((arg) => arg !== "options"),
        ].includes(key),
    ),
  );
  const args = spec.args.map((key) => (key === "options" ? rest : params[key]));
  const receiver =
    spec.scope === "android"
      ? "android"
      : spec.scope === "node"
        ? `page.find({id:${params.nodeId}})`
        : "page";
  return `${spec.scope === "android" ? "" : "const page = await android.snapshot();"}
    return await ${receiver}.${name}(${args.map((value) => JSON.stringify(value)).join(",")});`;
}

function snapshotResult(snapshotId, nodes) {
  return { exitCode: 0, packageName: "org.example", snapshotId, nodes };
}

async function fixture(t, params = { operation: "snapshot" }, config = {}, sequence = {}) {
  const basePath = await mkdtemp(path.join(tmpdir(), "noobot-ui-test-"));
  const previous = process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE;
  process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE = basePath;
  t.after(async () => {
    if (previous === undefined) delete process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE;
    else process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE = previous;
    await rm(basePath, { recursive: true, force: true });
  });
  const reviews = [];
  const agentContext = createTestAgentExecutionScope(
    createTestRuntimeContext({
      basePath,
      identity: { sessionId: "ui-test", turnScopeId: "ui-turn" },
      globalConfig: { security: { executionIsolation: { mode: "host" } } },
      systemRuntime: { persistenceScope: null, isSuperUser: true, config },
      userInteractionBridge: {
        async requestUserInteraction(request) {
          reviews.push(request);
          if (sequence.phone) {
            const { interactionId, content, presentation } = request;
            return presentation.present(
              { requestId: crypto.randomUUID(), interactionId, content },
              Date.now() + 5000,
              presentation.signal,
            );
          }
          return { confirmed: true };
        },
      },
    }),
    { tools: [{ name: "execute_android_accessibility" }] },
  );
  const capabilities = {
    provider: "android",
    accessibilitySession: crypto.randomUUID(),
    adbReady: false,
    adbSession: "",
  };
  const [tool] = createAndroidAccessibilityTool({ agentContext }, capabilities);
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
    accessibilityReady: true,
    updatedAt: Date.now(),
  };
  await publish("status.json", status);
  const controller = new AbortController();
  const args = { script_body: sequence.script ?? scriptFor(params) };
  const audit = createToolRiskAssessment({ name: "execute_android_accessibility", args });
  const pending = runWithToolRiskAssessment(audit, () =>
    tool.invoke(args, { signal: controller.signal }),
  );
  const completed = new Set();
  for (let attempt = 0; attempt < 200; attempt++) {
    const request = (await readdir(basePath)).find((file) => file.endsWith(".request.json"));
    if (request) {
      if (completed.has(request)) {
        await delay(10);
        continue;
      }
      const payload = JSON.parse(await readFile(path.join(basePath, request), "utf8"));
      assert.equal(payload.policyVersion, ACCESSIBILITY_POLICY_VERSION);
      if (sequence.phone && !completed.size) {
        const { requestId, interactionId } = payload;
        const expected = accessibilityPresentation({
          requestId,
          interactionId: reviews[0].interactionId,
          content: reviews[0].content,
          app: params.packageName,
        });
        for (const [key, value] of Object.entries(expected)) assert.equal(payload[key], value);
        assert.equal(payload.session, status.accessibilitySession);
        assert.ok((await readdir(basePath)).includes(`${payload.id}.pending`));
        completed.add(request);
        await publish(`${payload.id}.result.json`, {
          exitCode: 0,
          requestId,
          interactionId: sequence.phone === "wrong-id" ? crypto.randomUUID() : interactionId,
          confirmed: true,
        });
        if (sequence.phone === "wrong-id") {
          const value = decodeToolResultText(await pending);
          assert.deepEqual(await readdir(basePath), ["status.json"]);
          return value;
        }
        continue;
      }
      if (sequence.steps?.length) {
        const [operation, riskLevel, result] = sequence.steps.shift();
        assert.equal(payload.operation, operation);
        assert.equal(payload.riskLevel, riskLevel);
        completed.add(request);
        await publish(`${payload.id}.result.json`, result);
        continue;
      }
      if (
        payload.operation === "snapshot" &&
        params.operation !== "snapshot" &&
        payload.windowId === undefined &&
        Object.values(methods).find((spec) => spec.operation === params.operation).scope !==
          "android"
      ) {
        completed.add(request);
        const nodes = [1, 2, 3, 4].map((id) => ({ id, label: `node-${id}` }));
        await publish(`${payload.id}.result.json`, snapshotResult(params.snapshotId, nodes));
        continue;
      }
      assert.equal(payload.target, "accessibility");
      assert.match(payload.taskScope, /^[a-f0-9]{64}$/);
      for (const [key, value] of Object.entries(params)) assert.deepEqual(payload[key], value);
      assert.equal(payload.session, capabilities.accessibilitySession);
      const id = request.split(".")[0];
      return {
        reviews,
        audit,
        riskLevel: payload.riskLevel,
        complete: (value) => publish(`${id}.result.json`, value),
        disconnect: () =>
          publish("status.json", {
            ...status,
            accessibilityReady: false,
            accessibilitySession: "",
          }),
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
          assert.deepEqual(await readdir(basePath), ["status.json"]);
          return value;
        },
      };
    }
    await delay(10);
  }
  controller.abort();
  assert.fail("Missing UI request");
}

for (const [safeConfirm, safeConfirmLevel, expected] of [
  [false, "critical", []],
  [true, "low", []],
  [true, "medium", ["high"]],
  [true, "high", ["high"]],
  [true, "critical", ["low", "high", "low", "low"]],
]) {
  test(`consecutive snapshots retain peak audit risk: ${safeConfirm}/${safeConfirmLevel}`, async (t) => {
    const bridge = await fixture(
      t,
      { operation: "snapshot" },
      { safeConfirm, safeConfirmLevel },
      {
        script: `const page = await android.snapshot();
        await page.find({id:1}).click();
        await android.snapshot();
        return await android.snapshot();`,
        steps: [
          ["snapshot", "low", snapshotResult(crypto.randomUUID(), [{ id: 1, label: "发送" }])],
          ["click", "high", { exitCode: 0 }],
          ["snapshot", "low", snapshotResult(crypto.randomUUID(), [])],
        ],
      },
    );
    await bridge.complete(snapshotResult(crypto.randomUUID(), []));
    assert.equal((await bridge.result()).ok, true);
    assert.equal(bridge.riskLevel, "low");
    assert.equal(bridge.audit.current.effectiveRiskLevel, "high");
    assert.deepEqual(
      bridge.reviews.map((r) => r.interactionData.riskLevel),
      expected,
    );
  });
}

for (const action of [
  { operation: "tap", nodeId: 1 },
  { operation: "swipe", nodeId: 2, direction: "forward" },
  { operation: "screenshot" },
  { operation: "wait", timeoutMs: 500 },
  { operation: "click", nodeId: 1 },
  { operation: "longClick", nodeId: 2 },
  { operation: "setText", nodeId: 3, text: "上海天气" },
  { operation: "scroll", nodeId: 4, direction: "backward" },
  { operation: "home" },
  { operation: "back" },
  { operation: "focus", nodeId: 1 },
  { operation: "clearFocus", nodeId: 1 },
  { operation: "accessibilityFocus", nodeId: 1 },
  { operation: "clearAccessibilityFocus", nodeId: 1 },
  { operation: "showOnScreen", nodeId: 1 },
  { operation: "selectText", nodeId: 1, selectionStart: 0, selectionEnd: 2 },
  { operation: "moveText", nodeId: 1, direction: "forward", granularity: 1, extendSelection: true },
  { operation: "setProgress", nodeId: 1, progress: 3.5 },
  { operation: "nodeAction", nodeId: 1, actionId: 0x01020000 },
  { operation: "globalAction", actionId: 3 },
  { operation: "magnification", scale: 1.5, centerX: 30, centerY: 40 },
  { operation: "softKeyboard", mode: 0 },
  { operation: "gesture", strokes: [{ startMs: 0, durationMs: 60, points: [{ x: 0.5, y: 0.5 }] }] },
]) {
  test(`UI ${action.operation} forwards the snapshot and preserves stale rejection`, async (t) => {
    const bridge = await fixture(t, { ...action, snapshotId: crypto.randomUUID() });
    await bridge.complete({ exitCode: 1, error: "UI_SNAPSHOT_STALE" });
    const result = await bridge.result();
    assert.equal(result.ok, false);
    assert.equal(result.code, "UI_SNAPSHOT_STALE");
  });
}

for (const safeConfirm of [true, false]) {
  test(`unknown target is critical; safeConfirm=${safeConfirm}`, async (t) => {
    const bridge = await fixture(
      t,
      { operation: "click", nodeId: 1, snapshotId: crypto.randomUUID() },
      { safeConfirm },
    );
    await bridge.complete({ exitCode: 1, error: "UI_SNAPSHOT_STALE" });
    assert.equal((await bridge.result()).code, "UI_SNAPSHOT_STALE");
    assert.equal(bridge.reviews.length, Number(safeConfirm));
    if (safeConfirm) {
      assert.equal(bridge.reviews[0].interactionData.riskLevel, "critical");
      assert.equal(bridge.reviews[0].interactionData.target, "org.example");
    }
  });
}

for (const phone of ["approve", "wrong-id"]) {
  test(`device approval before launch: ${phone}`, async (t) => {
    const packageName = "org.example";
    const bridge = await fixture(
      t,
      { operation: "launchApp", packageName },
      { safeConfirm: true, safeConfirmLevel: "critical" },
      { phone },
    );
    if (phone === "wrong-id") return assert.equal(bridge.code, "UI_INVALID_DECISION");
    await bridge.complete({ exitCode: 0, accepted: true, verified: true, packageName });
    assert.equal((await bridge.result()).ok, true);
    assert.equal(bridge.reviews.length, 1);
  });
}

test("launch forwards the exact authorized package and deadline without a snapshot", async (context) => {
  const packageName = "org.example";
  const bridge = await fixture(context, { operation: "launchApp", packageName, timeoutMs: 5000 });
  await bridge.complete({ exitCode: 0, accepted: true, verified: true, packageName });
  const result = await bridge.result();
  assert.equal(result.ok, true);
  assert.equal(result.result.packageName, packageName);
});

test("a dispatched launch that never reached the foreground fails without replay", async (context) => {
  const packageName = "org.example";
  const bridge = await fixture(context, { operation: "launchApp", packageName });
  await bridge.complete({
    exitCode: 1,
    accepted: true,
    verified: false,
    packageName,
    error: "UI_APP_NOT_FOREGROUND",
  });
  const result = await bridge.result();
  assert.equal(result.code, "UI_APP_NOT_FOREGROUND");
  assert.equal(result.details.operation, "launchApp");
  assert.deepEqual(result.details.receipt, { accepted: true, verified: false, packageName });
  assert.equal(result.metrics.deviceCalls, 1);
});

test("UI windows requires no snapshot", async (t) => {
  const bridge = await fixture(t, { operation: "windows" });
  await bridge.complete({ exitCode: 0, windows: [{ windowId: 7 }] });
  assert.deepEqual((await bridge.result()).result.windows, [{ windowId: 7 }]);
});

for (const params of [
  { operation: "capabilities" },
  { operation: "snapshot", windowId: 7 },
  { operation: "events", cursor: 0, eventTypes: [16, 32], timeoutMs: 100 },
]) {
  test(`accessibility ${params.operation} structured request`, async (t) => {
    const bridge = await fixture(t, params);
    await bridge.complete(
      params.operation === "snapshot" ? snapshotResult(crypto.randomUUID(), []) : { exitCode: 0 },
    );
    assert.equal((await bridge.result()).ok, true);
  });
}

test("missing snapshot package fails at the bridge before any action", async (context) => {
  const bridge = await fixture(context);
  await bridge.complete({ exitCode: 0, snapshotId: crypto.randomUUID(), nodes: [{ id: 1 }] });
  const result = await bridge.result();
  assert.equal(result.code, "INVALID_NATIVE_SNAPSHOT");
  assert.equal(result.metrics.completedCalls, 0);
});

test("UI snapshot with ADB disabled", async (t) => {
  const bridge = await fixture(t);
  await bridge.complete(snapshotResult(crypto.randomUUID(), [{ id: 1 }]));
  const result = await bridge.result();
  assert.equal(result.ok, true);
  assert.equal(result.result.nodes[0].id, 1);
});
test("UI cancellation removes lease", async (t) => {
  await (await fixture(t)).cancel();
});
test("UI session revoked during request", async (t) => {
  const bridge = await fixture(t);
  await bridge.disconnect();
  assert.equal((await bridge.result()).state, "unknown");
});

test("UI discards queued nodes when the grant was withdrawn", async (t) => {
  const bridge = await fixture(t);
  await bridge.disconnect();
  await bridge.complete(snapshotResult(crypto.randomUUID(), [{ id: 1, label: "test" }]));
  const result = await bridge.result();
  assert.equal(result.state, "unknown");
  assert.equal(result.ok, false);
  assert.equal(Object.hasOwn(result, "nodes"), false);
});

test("UI ambiguous native outcome is not an ordinary action failure", async (t) => {
  const bridge = await fixture(t);
  await bridge.complete({ exitCode: 1, error: "UI_RESULT_UNKNOWN" });
  const result = await bridge.result();
  assert.equal(result.state, "unknown");
  assert.equal(result.code, "UI_RESULT_UNKNOWN");
});
