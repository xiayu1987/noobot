/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { runAccessibilityScript } from "../../src/tools/execution/accessibility/runtime.js";
import {
  ACCESSIBILITY_SCRIPT_METHODS as methods,
  accessibilityMethodRequest,
  validateAccessibilityRequest,
} from "@noobot/execution-isolation-protocol/android-accessibility-script";
import contract from "@noobot/execution-isolation-protocol/android-accessibility-contract" with { type: "json" };

function environment(overrides = {}) {
  const calls = [];
  let foregroundPackage = "org.example";
  return {
    calls,
    assertSession: async () => {},
    execute: async (request) => {
      calls.push(request);
      if (request.operation === "launchApp") {
        foregroundPackage = request.packageName;
        return {
          state: "completed",
          accepted: true,
          verified: true,
          packageName: request.packageName,
        };
      }
      if (request.operation === "wait") return { state: "completed", changed: true };
      return {
        state: "completed",
        exitCode: 0,
        snapshotId: crypto.randomUUID(),
        windowId: 1,
        packageName: foregroundPackage,
        nodes: [
          { id: 1, label: "Search", clickable: true },
          { id: 2, label: "Input", editable: true },
        ],
      };
    },
    ...overrides,
  };
}
const run = (script_body, env = environment(), args = {}) =>
  runAccessibilityScript({ script_body, arguments: args }, env);

test("one read grant covers launch and snapshot without a second category", () => {
  const categories = Object.entries(contract.categories)
    .filter(([, operations]) => operations.includes("launchApp"))
    .map(([category]) => category);
  assert.deepEqual(categories, ["read"]);
  assert.ok(contract.categories.read.includes("snapshot"));
});

test("launch an authorized app before the first snapshot", async () => {
  const env = environment();
  const packageName = "com.alibaba.android.rimet";
  const result = await run(
    "await android.launchApp(args.packageName, {timeoutMs:5000}); await android.snapshot(); return true;",
    env,
    { packageName },
  );
  assert.equal(result.ok, true);
  assert.deepEqual(
    env.calls.map((call) => call.operation),
    ["launchApp", "snapshot"],
  );
  assert.equal(env.calls[0].packageName, packageName);
  assert.equal(env.calls[0].timeoutMs, 5000);
  assert.equal(env.calls[0].snapshotId, undefined);
  assert.equal(env.calls[1].expectedPackageName, packageName);
});

test("only a verified launch changes the script target for window reads", async () => {
  const env = environment();
  const result = await run(
    `await android.launchApp("org.first");
     await android.windows(); await android.events.read();
     await android.launchApp("org.second"); await android.find({id:1});
     return true;`,
    env,
  );
  assert.equal(result.ok, true);
  assert.deepEqual(
    env.calls.map(({ expectedPackageName }) => expectedPackageName),
    [undefined, "org.first", "org.first", undefined, "org.second"],
  );
  assert.throws(
    () =>
      accessibilityMethodRequest("snapshot", [{ expectedPackageName: "org.other" }], "org.first"),
    { code: "UI_INVALID_PARAMETERS" },
  );
});

test("a snapshot from another app after launch is fatal before node execution", async () => {
  for (const packageName of [undefined, "org.other"]) {
    const env = environment();
    const execute = env.execute;
    env.execute = async (request) => {
      const result = await execute(request);
      if (request.operation === "snapshot") result.packageName = packageName;
      return result;
    };
    const result = await run(
      'await android.launchApp("org.target"); try { await (await android.find({id:1})).click(); } catch {} return true;',
      env,
    );
    assert.equal(result.code, "INVALID_NATIVE_SNAPSHOT");
    assert.equal(result.metrics.completedCalls, 1);
    assert.equal(env.calls.length, 2);
  }
});

test("launch invalidates old handles before another device call", async () => {
  const env = environment();
  const result = await run(
    `const node = (await android.snapshot()).find({id:1});
     await android.launchApp("org.example"); await node.click();`,
    env,
  );
  assert.equal(result.code, "STALE_NODE");
  assert.equal(env.calls.length, 2);
});

test("launch requires a verified receipt for the requested app", async () => {
  for (const invalid of [{ verified: false }, { packageName: "org.other" }, { accepted: false }]) {
    const env = environment({
      execute: async () => ({
        state: "completed",
        packageName: "org.example",
        accepted: true,
        verified: true,
        ...invalid,
      }),
    });
    const result = await run(
      'try { await android.launchApp("org.example"); } catch {} return true;',
      env,
    );
    assert.equal(result.code, "INVALID_NATIVE_LAUNCH");
    assert.equal(result.metrics.completedCalls, 0);
  }
});

test("launch rejects inconsistent timeout and category receipts", async () => {
  for (const [receipt, code] of [
    [
      { error: "UI_APP_NOT_FOREGROUND", accepted: true, verified: true, packageName: "org.target" },
      "INVALID_NATIVE_LAUNCH",
    ],
    [{ error: "UI_CAPABILITY_DENIED", requiredCategory: "system" }, "INVALID_NATIVE_FAILURE"],
    [{ error: "UI_CAPABILITY_DENIED" }, "INVALID_NATIVE_FAILURE"],
    [{ error: "UI_CAPABILITY_DENIED", requiredCategory: ["read"] }, "INVALID_NATIVE_FAILURE"],
  ]) {
    const env = environment({ execute: async () => ({ state: "failed", ...receipt }) });
    const result = await run(
      'try { await android.launchApp("org.target"); } catch {} return true;',
      env,
    );
    assert.equal(result.code, code);
    assert.equal(result.metrics.completedCalls, 0);
  }
});

test("malformed snapshots fail even when guest code suppresses errors", async () => {
  for (const invalid of [
    { snapshotId: "invalid" },
    { packageName: undefined },
    { packageName: null },
    { packageName: "org..example" },
    { packageName: "org." + "x".repeat(contract.limits.packageNameLength) },
    { nodes: [null] },
    { nodes: [{ id: 1 }, { id: 1 }] },
    { nodes: [{ id: 2 }] },
    { nodes: [{ id: contract.integerRanges.nodeId[1] + 1 }] },
  ]) {
    const env = environment();
    const execute = env.execute;
    env.execute = async (request) => ({ ...(await execute(request)), ...invalid });
    const result = await run("try { await android.snapshot(); } catch {} return true;", env);
    assert.equal(result.code, "INVALID_NATIVE_SNAPSHOT");
    assert.equal(env.calls.length, 1);
  }
});

test("script contract covers every native operation", () => {
  assert.deepEqual(
    new Set(Object.values(methods).map((spec) => spec.operation)),
    new Set(Object.keys(contract.operations)),
  );
  for (const [name, spec] of Object.entries(methods)) {
    const args = spec.required.map((key) => (key === "options" ? { scale: 2 } : 1));
    const params = accessibilityMethodRequest(name, args).params;
    assert.equal(params.operation, spec.operation);
  }
});
test("controller setters never become reads or reset aliases", () => {
  assert.throws(
    () =>
      validateAccessibilityRequest({
        operation: "magnification",
        snapshotId: crypto.randomUUID(),
        reset: false,
      }),
    /UI_INVALID_PARAMETERS/u,
  );
  for (const args of [[], [{}], [{ reset: true }], [{ reset: false }]]) {
    assert.throws(
      () => accessibilityMethodRequest("magnification.set", args),
      /UI_INVALID_PARAMETERS/u,
    );
  }
  assert.throws(() => accessibilityMethodRequest("softKeyboard.set", []), /UI_INVALID_PARAMETERS/u);
});
test("controller reads preserve a Page until the first mutation", async () => {
  const env = environment();
  const result = await run(
    `const page = await android.snapshot(); await page.magnification.get();
    await page.softKeyboard.get(); await page.magnification.set({scale:2});
    await page.softKeyboard.get();`,
    env,
  );
  assert.equal(result.code, "STALE_NODE");
  assert.equal(env.calls.length, 4);
  assert.ok(env.calls.slice(1).every((call) => call.snapshotId === env.calls[1].snapshotId));
});
test("isolated computation, arguments and JSON result", async () => {
  const result = await run("return args.items.map(n => n * 2);", environment(), {
    items: [1, 2, 3],
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.result, [2, 4, 6]);
  assert.equal(result.metrics.deviceCalls, 0);
});
test("no Node, network, files or WebAssembly globals are injected", async () => {
  const result =
    await run(`return [typeof process, typeof require, typeof fetch, typeof WebAssembly,
    typeof Buffer, typeof setTimeout, typeof globalThis.__callAndroid, typeof std, typeof os];`);
  assert.equal(result.ok, true);
  assert.deepEqual(result.result, Array(9).fill("undefined"));
  const escaped = await run(`return ({}).constructor.constructor('return typeof process')();`);
  assert.equal(escaped.result, "undefined");
});
test("dynamic module import cannot read host files", async () => {
  const result = await run("return await import('node:fs');");
  assert.equal(result.ok, false);
});
test("snapshot, unique selector and node mapping", async () => {
  const env = environment();
  const result = await run(
    `const page = await android.snapshot();
    await page.find({label:'Search'}).click();
    return await android.snapshot();`,
    env,
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(
    env.calls.map((call) => call.operation),
    ["snapshot", "click", "snapshot"],
  );
  assert.equal(env.calls[1].nodeId, 1);
  assert.equal(Object.hasOwn(result.result, "handle"), false);
});
test("text input uses trusted snapshot and per-call validation", async () => {
  const env = environment();
  const result = await run(
    `await (await android.find({editable:true})).setText(args.text); return true;`,
    env,
    { text: "hello" },
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(env.calls[1].text, "hello");
  const invalid = await run(`await (await android.find({editable:true})).setText('a\\nb');`, env);
  assert.equal(invalid.ok, false);
  assert.equal(env.calls.length, 3);
});
test("wait results determine the lifetime of the original page and nodes", async () => {
  for (const changed of [true, false, undefined, 1]) {
    const env = environment();
    const execute = env.execute;
    env.execute = async (request) => {
      const result = await execute(request);
      return request.operation === "wait" ? { ...result, changed } : result;
    };
    const result = await run(
      `const page = await android.snapshot();
      const button = page.find({id:1});
      try { await page.waitForChange(); } catch {}
      await button.click();`,
      env,
    );
    if (changed === false) {
      assert.equal(result.ok, true);
      assert.equal(env.calls[2].snapshotId, env.calls[1].snapshotId);
    } else {
      assert.equal(result.code, changed === true ? "STALE_NODE" : "INVALID_NATIVE_WAIT");
      assert.equal(env.calls.length, 2);
    }
  }
});
test("waitFor stops on device timeout without an extra snapshot", async () => {
  const env = environment();
  const execute = env.execute;
  env.execute = async (request) => ({ ...(await execute(request)), changed: false });
  const result = await run("await android.waitFor({id:3}, {timeoutMs:1000});", env);
  assert.equal(result.code, "WAIT_TIMEOUT");
  assert.deepEqual(
    env.calls.map(({ operation }) => operation),
    ["snapshot", "wait"],
  );
});
test("waitFor binds the matching snapshot and reads selector fields once", async () => {
  const env = environment();
  const execute = env.execute;
  env.execute = async (request) => {
    const result = await execute(request);
    if (env.calls.length === 1) result.nodes = [];
    return result;
  };
  const result = await run(
    `let reads = 0;
    const selector = { get label() { reads++; return 'Input'; } };
    const input = await android.waitFor(selector, {timeoutMs: 1000});
    await input.setText('hello');
    return reads;`,
    env,
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.result, 1);
  assert.deepEqual(
    env.calls.map((call) => call.operation),
    ["snapshot", "wait", "snapshot", "setText"],
  );
  assert.equal(env.calls[3].nodeId, 2);
});
test("duplicate matches are enumerable but cannot authorize a unique action", async () => {
  const env = environment();
  const execute = env.execute;
  env.execute = async (request) => {
    const result = await execute(request);
    result.nodes[1].label = "Search";
    return result;
  };
  const result = await run(
    `const page = await android.snapshot();
    page.nodes[0].label = 'edited';
    const query = {label:'Search'};
    const ids = page.findAll(query).map(item => item.info().id);
    try { await page.find(query).click(); }
    catch (error) { return [page.exists(query), ids, error.code]; }`,
    env,
  );
  assert.deepEqual(result.result, [true, [1, 2], "NODE_AMBIGUOUS"]);
  assert.equal(env.calls.length, 1);
});
test("missing and invalid selectors do not perform actions", async () => {
  for (const selector of [{ enabled: false }, { id: 99 }, { label: "missing" }]) {
    const env = environment();
    const result = await run("await (await android.find(args.selector)).click();", env, {
      selector,
    });
    assert.equal(result.ok, false);
    assert.equal(env.calls.length, 1);
  }
  const result = await run("const page = await android.snapshot(); return page.find({});");
  assert.equal(result.ok, false);
});
test("mutation invalidates all prior node handles without automatic retry", async () => {
  const env = environment();
  const result = await run(
    `const page = await android.snapshot(); const button = page.find({id:1});
    await button.click(); await button.click();`,
    env,
  );
  assert.equal(result.ok, false);
  assert.equal(env.calls.length, 2);
  assert.equal(result.code, "STALE_NODE");
});
test("native unknown result is fatal even if script catches it", async () => {
  const env = environment({ execute: async () => ({ state: "unknown" }) });
  const result = await run(`try { await android.capabilities(); } catch {} return 'masked';`, env);
  assert.equal(result.state, "unknown");
  assert.equal(result.code, "UI_RESULT_UNKNOWN");
  assert.equal(Object.hasOwn(result, "result"), false);
});
test("native authorization failure cannot be converted to success", async () => {
  const result = await run(
    `try { await android.capabilities(); } catch {} return true;`,
    environment({
      execute: async () => ({
        state: "failed",
        error: "UI_CAPABILITY_DENIED",
        requiredCategory: "read",
      }),
    }),
  );
  assert.equal(result.ok, false);
  assert.equal(result.code, "UI_CAPABILITY_DENIED");
  assert.equal(result.details.requiredCategory, "read");
});
test("unawaited requests never outlive execution cleanup", async () => {
  let active = 0;
  const result = await run(
    `android.capabilities(); return true;`,
    environment({
      execute: async (request, signal) => {
        active++;
        try {
          await delay(1000, undefined, { signal });
          return { state: "completed" };
        } finally {
          active--;
        }
      },
    }),
  );
  assert.equal(result.ok, false);
  assert.equal(active, 0);
});
test("concurrent device calls are rejected", async () => {
  const result = await run(
    "return await Promise.all([android.capabilities(), android.windows()]);",
  );
  assert.equal(result.ok, false);
});
test("named event types are translated by the SDK", async () => {
  const env = environment();
  const result = await run(
    "return await android.events.read({eventTypes:['windowStateChanged'],timeoutMs:100});",
    env,
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(env.calls[0].eventTypes, [32]);
});
test("system and assistive methods obtain their own fresh snapshots", async () => {
  const env = environment();
  const result = await run(
    "await android.system.back(); return await android.softKeyboard.get();",
    env,
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(
    env.calls.map((call) => call.operation),
    ["snapshot", "back", "snapshot", "softKeyboard"],
  );
});
test("output size and cyclic output fail explicitly", async () => {
  for (const code of ["return 'x'.repeat(300000);", "const a={};a.self=a;return a;"]) {
    assert.equal((await run(code)).ok, false);
  }
});
test("external cancellation terminates synchronous loops", async () => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 100);
  try {
    const result = await run("while(true) {}", environment({ signal: controller.signal }));
    assert.equal(result.ok, false);
    assert.equal(result.code, "SCRIPT_CANCELLED");
  } finally {
    clearTimeout(timer);
  }
});
test("CPU interrupt terminates infinite loops", async () => {
  const result = await run("while(true) {}");
  assert.equal(result.ok, false);
  assert.ok(result.metrics.durationMs < 10000);
});
test("guest memory exhaustion remains inside the worker", async () => {
  const result = await run("const data=[]; while(true) data.push('x'.repeat(100000));");
  assert.equal(result.ok, false);
  assert.equal((await run("return 7;")).result, 7);
});
test("screenshots stay outside the guest and publish only after successful completion", async () => {
  const env = environment();
  const execute = env.execute;
  const published = [];
  env.execute = async (request) =>
    request.operation === "screenshot"
      ? { state: "completed", jpegBase64: Buffer.from([255, 216, 255, 217]).toString("base64") }
      : execute(request);
  env.publishCaptures = async (artifacts) => {
    published.push(...artifacts);
    return { artifactPublication: { status: "published" } };
  };
  const result = await run("return await android.screenshot();", env);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.result.artifactName, published[0].name);
  assert.equal(Object.hasOwn(result.result, "jpegBase64"), false);
  assert.equal(result.artifactPublication.status, "published");
  published.length = 0;
  const stale = await run(
    `const page = await android.snapshot(); await page.screenshot(); await page.screenshot();`,
    env,
  );
  assert.equal(stale.code, "STALE_NODE");
  assert.equal(published.length, 0);
  const failed = await run("await android.screenshot(); throw new Error('failed');", env);
  assert.equal(failed.ok, false);
  assert.equal(published.length, 0);
});
test("revocation after capture discards bytes and publication failure is explicit", async () => {
  let revoked = false;
  let published = 0;
  const env = environment();
  const execute = env.execute;
  env.assertSession = async () => {
    if (revoked) throw new Error("session_revoked");
  };
  env.execute = async (request) => {
    if (request.operation !== "screenshot") return execute(request);
    revoked = true;
    return { state: "completed", jpegBase64: "/9j/2Q==" };
  };
  env.publishCaptures = async () => {
    published++;
    throw new Error("publication_failed");
  };
  const denied = await run("return await android.screenshot();", env);
  assert.equal(denied.ok, false);
  assert.equal(published, 0);
  revoked = false;
  env.execute = async (request) =>
    request.operation === "screenshot"
      ? { state: "completed", jpegBase64: "/9j/2Q==" }
      : execute(request);
  const failed = await run("return await android.screenshot();", env);
  assert.equal(failed.ok, false);
  assert.equal(failed.code, "SCRIPT_RUNTIME_ERROR");
  assert.equal(failed.details.message, "publication_failed");
  assert.equal(published, 1);
});
test("uncoded native exceptions cannot be masked or promoted from diagnostic messages to codes", async () => {
  const result = await run(
    "try { await android.capabilities(); } catch {} return true;",
    environment({
      execute: async () => {
        throw new Error("diagnostic only");
      },
    }),
  );
  assert.equal(result.ok, false);
  assert.equal(result.code, "SCRIPT_RUNTIME_ERROR");
  assert.equal(result.details.message, "diagnostic only");
});
test("malformed native failures are explicit protocol errors", async () => {
  const result = await run(
    "try { await android.capabilities(); } catch {} return true;",
    environment({ execute: async () => ({ state: "failed" }) }),
  );
  assert.equal(result.code, "INVALID_NATIVE_FAILURE");
});
test("publication admission is the irreversible boundary for cancellation and revocation", async () => {
  for (const status of ["published", "snapshot_unconfirmed", "registration_unconfirmed"]) {
    let revoked = false;
    const controller = new AbortController();
    const env = environment({ signal: controller.signal });
    const execute = env.execute;
    env.assertSession = async () => {
      if (revoked) throw new Error("session_revoked");
    };
    env.execute = async (request) =>
      request.operation === "screenshot"
        ? { state: "completed", jpegBase64: "/9j/2Q==" }
        : execute(request);
    const publication = { artifactPublication: { status }, transferEnvelopes: [] };
    env.publishCaptures = async () => {
      revoked = true;
      controller.abort();
      await delay(10);
      return publication;
    };
    const result = await run("return await android.screenshot();", env);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.deepEqual(result.artifactPublication, publication.artifactPublication);
    assert.deepEqual(result.transferEnvelopes, []);
  }
});
test("cancellation during final authorization prevents publication", async () => {
  let captured = false;
  let published = false;
  const controller = new AbortController();
  const env = environment({ signal: controller.signal });
  const execute = env.execute;
  env.execute = async (request) =>
    request.operation === "screenshot"
      ? { state: "completed", jpegBase64: "/9j/2Q==" }
      : execute(request);
  env.assertSession = async () => {
    if (captured) controller.abort();
  };
  env.publishCaptures = async () => {
    published = true;
    return {};
  };
  const original = env.execute;
  env.execute = async (...args) => {
    const result = await original(...args);
    if (args[0].operation === "screenshot") captured = true;
    return result;
  };
  const result = await run("return await android.screenshot();", env);
  assert.equal(result.ok, false);
  assert.equal(published, false);
});
test("invalid fields and nested gesture shapes fail at the protocol boundary", () => {
  for (const params of [
    { operation: "snapshot", nodeId: 1 },
    { operation: "launchApp", packageName: "org..example" },
    {
      operation: "launchApp",
      packageName: "org." + "x".repeat(contract.limits.packageNameLength - 3),
    },
    { operation: "launchApp", packageName: "org.example", snapshotId: crypto.randomUUID() },
    { operation: "events", expectedPackageName: "bad" },
    { operation: "launchApp", packageName: "org.example " },
    { operation: "launchApp", packageName: "org.example", timeoutMs: 0 },
    { operation: "events", cursor: -1 },
    { operation: "events", eventTypes: [64] },
    { operation: "click", snapshotId: crypto.randomUUID() },
    { operation: "magnification", snapshotId: crypto.randomUUID(), reset: true, scale: 2 },
  ])
    assert.throws(() => validateAccessibilityRequest(params), /UI_INVALID_PARAMETERS/u);
});
