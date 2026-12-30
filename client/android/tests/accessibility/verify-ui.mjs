/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import contract from "@noobot/execution-isolation-protocol/android-accessibility-contract" with { type: "json" };
import {
  reportDirectory,
  saveReport,
  verifyInstalledArtifact,
  polling,
  runtimeProcess,
  terminateRuntime,
} from "../../device-tools.mjs";
import {
  appId,
  invoke,
  shell,
  rows,
  tap,
  tapText,
  grantApps,
  fixtureApp,
  fixture,
  request,
  snapshot,
  approve,
  observed,
  deviceStatus,
  delay,
  accessPage as page,
} from "./ui-verification.mjs";

const grantsOnly = process.argv.slice(2).join(" ") === "--grants-only";
const operationsOnly = process.argv.slice(2).join(" ") === "--operations-only";
assert(
  grantsOnly || operationsOnly || process.argv.length === 2,
  "Usage: node verify-ui.mjs [--grants-only|--operations-only]",
);
const directory = await reportDirectory("ui");
const report = {
  appId,
  apk: await verifyInstalledArtifact(),
  model: invoke("shell", "getprop", "ro.product.model"),
  sdk: invoke("shell", "getprop", "ro.build.version.sdk"),
  startedAt: new Date().toISOString(),
  checks: [],
  status: "running",
};
const wait = polling(300);
const apps = [fixtureApp("a"), fixtureApp("b")];
const temporary = fixtureApp("temporary");
let cleanupAllowed = false;
const preferences = () => shell("cat", "shared_prefs/ui_access.xml");
const remembered = () =>
  preferences().match(/<set name="persistent_apps">([\s\S]*?)<\/set>/u)?.[1] ?? "";
async function check(name, run) {
  const start = performance.now();
  try {
    await run();
    report.checks.push({
      name,
      status: "passed",
      elapsedMs: Math.round(performance.now() - start),
    });
  } catch (error) {
    report.checks.push({ name, status: "failed", error: error.message });
    throw error;
  }
}
async function state(ready) {
  return wait(() => {
    const status = deviceStatus();
    return status.accessibilityReady === ready && status;
  });
}
async function restart() {
  await page();
  report.conditions = {
    ...report.conditions,
    restartScope: "foreground runtime process; no automatic service re-enable",
  };
  const pid = invoke("shell", "pidof", runtimeProcess);
  assert.match(pid, /^[1-9]\d*$/u);
  let phase = "terminate-runtime";
  try {
    await terminateRuntime(pid);
    phase = "open-access-page";
    await page();
    phase = "new-runtime-pid";
    await wait(() => {
      const current = invoke("shell", "pidof", runtimeProcess);
      return /^[1-9]\d*$/u.test(current) && current !== pid;
    });
    phase = "accessibility-service-connected";
    await wait(() => !rows().some((row) => row.text.startsWith("服务未连接")));
  } catch (error) {
    throw new Error(
      `Restart failed: ${JSON.stringify({ phase, pid, status: deviceStatus(), view: rows() })}`,
      { cause: error },
    );
  }
}
async function action(
  operation,
  select,
  extra = {},
  review = !(
    ["magnification", "softKeyboard"].includes(operation) && Object.keys(extra).length === 0
  ),
) {
  const snap = await snapshot();
  const node = select?.(snap.nodes);
  if (select) assert(node, `Missing ${operation} target`);
  const result = await request(
    { operation, snapshotId: snap.snapshotId, ...(node ? { nodeId: node.id } : {}), ...extra },
    review ? (inspect) => approve(false, inspect) : undefined,
  );
  assert.equal(result.exitCode, 0, JSON.stringify(result));
  await delay(400);
  return result;
}
async function operations() {
  await fixture("input");
  await check("setText-Chinese", async () => {
    await action("setText", (nodes) => nodes.find((node) => node.editable), { text: "上海天气" });
    assert.equal(observed().value, "上海天气");
  });
  await check("click", async () => {
    await action("click", (nodes) => nodes.find((node) => node.label.toLowerCase() === "search"));
    assert.equal(observed().clicks, 1);
  });
  await check("longClick", async () => {
    await action("longClick", (nodes) =>
      nodes.find((node) => node.label.toLowerCase() === "search"),
    );
    assert.equal(observed().longs, 1);
  });
  await check("scroll", async () => {
    const before = (await snapshot()).nodes.filter((node) => node.label.startsWith("Fixture row"));
    await action("scroll", (nodes) => nodes.find((node) => node.scrollable), {
      direction: "forward",
    });
    assert.notDeepEqual(
      (await snapshot()).nodes.filter((node) => node.label.startsWith("Fixture row")),
      before,
    );
  });
  await check("tap", async () => {
    await action("tap", (nodes) => nodes.find((node) => node.label.toLowerCase() === "search"));
    assert.equal(observed().clicks, 2);
  });
  await check("swipe", async () => {
    await action("swipe", (nodes) => nodes.find((node) => node.scrollable), {
      direction: "backward",
    });
  });
  await fixture();
  await check("wait-timeout", async () => {
    const result = await action("wait", null, { timeoutMs: 100 }, false);
    assert.equal(result.changed, false);
  });
  await check("windows", async () => {
    const result = await request({ operation: "windows" });
    assert.equal(result.exitCode, 0);
    assert(result.windows.length > 0);
  });
  await check("screenshot", async () => {
    const { snapshotId } = await snapshot();
    const result = await request({ operation: "screenshot", snapshotId }, (inspect) =>
      approve(false, inspect),
    );
    assert.equal(result.exitCode, 0);
    assert(Buffer.from(result.jpegBase64, "base64").length > 0);
    const stale = await request({ operation: "wait", snapshotId, timeoutMs: 100 });
    assert.equal(stale.error, "UI_SNAPSHOT_STALE");
  });
  await check("stale-snapshot", async () => {
    const snap = await snapshot();
    await fixture("input");
    const result = await request({
      operation: "click",
      snapshotId: snap.snapshotId,
      nodeId: snap.nodes.find((node) => node.label.toLowerCase() === "search").id,
    });
    assert.equal(result.error, "UI_SNAPSHOT_STALE");
  });
  await check("sensitive-node-redacted", async () => {
    await fixture("sensitive");
    const snap = await snapshot();
    const hidden = snap.nodes.find((node) => node.redacted);
    assert(hidden);
    assert.equal(hidden.label, "");
    assert.deepEqual(hidden.actions, []);
    const result = await request({
      operation: "click",
      snapshotId: snap.snapshotId,
      nodeId: hidden.id,
    });
    assert.equal(result.error, "UI_NODE_RESTRICTED");
  });
  await check("webview", async () => {
    await fixture("web");
    await wait(async () =>
      (await snapshot()).nodes.some((node) => node.label === "Fixture WebView"),
    );
  });
  await fixture();
  await extendedOperations();
  await check("back", () => action("back"));
  await fixture();
  await check("home", () => action("home"));
  await check("launch-from-outside-grant", async () => {
    await page();
    const caps = await request({ operation: "capabilities" });
    assert(caps.authorization[apps[1]].categories.includes("read"));
    const denied = await request({ operation: "launchApp", packageName: temporary });
    assert.equal(denied.error, "UI_ACCESS_DENIED");
    const result = await request({ operation: "launchApp", packageName: apps[1] });
    assert.equal(result.exitCode, 0, JSON.stringify(result));
    assert.equal(result.accepted, true);
    assert.equal(result.verified, true);
    assert.equal(result.packageName, apps[1]);
    assert.equal((await snapshot()).packageName, apps[1]);
  });
  await check("foreground-launch-consumes-page", async () => {
    const { snapshotId } = await snapshot();
    const result = await request({ operation: "launchApp", packageName: apps[1] });
    assert.equal(result.verified, true);
    const stale = await request({ operation: "wait", snapshotId, timeoutMs: 100 });
    assert.equal(stale.error, "UI_SNAPSHOT_STALE");
    for (const operation of ["windows", "events", "snapshot"]) {
      const mismatch = await request({ operation, expectedPackageName: apps[0] });
      assert.equal(mismatch.error, "UI_APP_NOT_FOREGROUND");
    }
  });
}

async function extendedOperations() {
  await check("capabilities-discovery", async () => {
    const result = await request({ operation: "capabilities" });
    assert.equal(result.exitCode, 0);
    assert.deepEqual(result.operations.toSorted(), Object.keys(contract.operations).sort());
    assert(result.globalActions.some((entry) => entry.id === 1));
  });
  await check("snapshot-by-window", async () => {
    const windows = await request({ operation: "windows" });
    const result = await request({
      operation: "snapshot",
      windowId: windows.windows.find((w) => w.active).windowId,
    });
    assert.equal(result.exitCode, 0);
    assert(result.nodes.every((node) => Array.isArray(node.actions)));
  });
  await fixture("input");
  await check("selection-and-focus", async () => {
    const edit = (nodes) => nodes.find((node) => node.editable);
    await action("setText", edit, { text: "上海天气" });
    await action("selectText", edit, { selectionStart: 0, selectionEnd: 2 });
    const selected = (await snapshot()).nodes.find((node) => node.editable);
    assert.equal(selected.selectionStart, 0);
    assert.equal(selected.selectionEnd, 2);
    await action("clearFocus", edit);
    await action("focus", edit);
    assert((await snapshot()).nodes.find((node) => node.editable).focused);
  });
  await check("text-granularity-navigation", async () => {
    const edit = (nodes) => nodes.find((node) => node.editable);
    await action("selectText", edit, { selectionStart: 0, selectionEnd: 0 });
    await action("moveText", edit, { direction: "forward", granularity: 1 });
    assert.equal((await snapshot()).nodes.find((node) => node.editable).selectionEnd, 1);
  });
  await fixture("advanced");
  await check("set-progress", async () => {
    await action(
      "setProgress",
      (nodes) => nodes.find((node) => node.label === "Fixture progress"),
      { progress: 60 },
    );
    assert.equal(observed().progress, 60);
  });
  await check("advertised-custom-node-action", async () => {
    await action(
      "nodeAction",
      (nodes) => nodes.find((node) => node.label === "Fixture custom action"),
      { actionId: 0x01010001 },
    );
    assert.equal(observed().customActions, 1);
  });
  await check("show-on-screen", async () => {
    const lastRow = (nodes) => nodes.filter((node) => node.label.startsWith("Fixture row ")).at(-1);
    const before = lastRow((await snapshot()).nodes);
    assert(before, "Missing scroll child");
    await action("showOnScreen", (nodes) => nodes.find((node) => node.label === before.label));
    const after = (await snapshot()).nodes.find((node) => node.label === before.label);
    assert(after);
    assert.notEqual(after.bounds, before.bounds, "showOnScreen did not move the clipped row");
  });
  await fixture();
  await check("accessibility-focus", async () => {
    const caps = await request({ operation: "capabilities" });
    if (!caps.touchExplorationEnabled) {
      const snap = await snapshot();
      const result = await request({
        operation: "accessibilityFocus",
        snapshotId: snap.snapshotId,
        nodeId: snap.nodes.find((node) => node.label.toLowerCase() === "search").id,
      });
      assert.equal(result.error, "UI_TOUCH_EXPLORATION_REQUIRED");
      report.conditions = {
        ...report.conditions,
        accessibilityFocus:
          "not exercised: touch exploration disabled; explicit rejection verified",
      };
      return;
    }
    const button = (nodes) => nodes.find((node) => node.label.toLowerCase() === "search");
    await action("accessibilityFocus", button);
    assert(
      (await snapshot()).nodes.find((node) => node.label.toLowerCase() === "search")
        .accessibilityFocused,
    );
    await action("clearAccessibilityFocus", button);
  });
  await check("events-cursor-and-filter", async () => {
    const baseline = await request({ operation: "events", timeoutMs: 100 });
    await action("click", (nodes) => nodes.find((node) => node.label.toLowerCase() === "search"));
    const result = await request({
      operation: "events",
      cursor: baseline.cursor,
      eventTypes: [1, 2048],
      timeoutMs: 100,
    });
    assert.equal(result.exitCode, 0);
    assert(result.events.length > 0);
    assert(
      result.events.every(
        (event) => [1, 2048].includes(event.eventType) && !Object.hasOwn(event, "text"),
      ),
    );
  });
  await check("controller-queries-share-one-snapshot", async () => {
    const { snapshotId } = await snapshot();
    const keyboard = await request({ operation: "softKeyboard", snapshotId });
    assert(Number.isInteger(keyboard.mode));
    const magnification = await request({ operation: "magnification", snapshotId });
    assert.equal(magnification.scale, 1);
  });
  await check("soft-keyboard-change-and-restore", async () => {
    const previous = (await action("softKeyboard")).mode;
    try {
      await action("softKeyboard", null, { mode: previous === 1 ? 0 : 1 });
      assert.equal((await action("softKeyboard")).mode, previous === 1 ? 0 : 1);
    } finally {
      await action("softKeyboard", null, { mode: previous });
      assert.equal((await action("softKeyboard")).mode, previous);
    }
  });
  await check("magnification-change-and-restore", async () => {
    assert.equal(
      (await action("magnification")).scale,
      1,
      "Requires initially unmagnified test device",
    );
    try {
      await action("magnification", null, { scale: 1.2 });
      assert(Math.abs((await action("magnification")).scale - 1.2) < 0.01);
    } finally {
      await action("magnification", null, { reset: true });
      assert.equal((await action("magnification")).scale, 1);
    }
  });
  await check("normalized-multistroke-gesture", () =>
    action("gesture", null, {
      strokes: [0.45, 0.55].map((x) => ({
        startMs: 0,
        durationMs: 100,
        points: [
          { x, y: 0.6 },
          { x, y: 0.5 },
        ],
      })),
    }),
  );
  await check("global-action", () => action("globalAction", null, { actionId: 3 }));
  await fixture();
}

async function categoryAuthorization() {
  await check("basic-access-opens-and-reads-without-action-permissions", async () => {
    await page();
    await tapText("撤销所有授权并清空应用");
    await grantApps([apps[0]], true, ["read"]);
    const session = (await state(true)).accessibilitySession;
    await page();
    const caps = await request({ operation: "capabilities" });
    assert.deepEqual(caps.authorization[apps[0]].categories, ["read"]);
    const launch = await request({ operation: "launchApp", packageName: apps[0] });
    assert.equal(launch.exitCode, 0, JSON.stringify(launch));
    assert.equal(launch.verified, true);
    assert.equal(launch.packageName, apps[0]);
    const snap = await snapshot();
    assert.equal(snap.packageName, apps[0]);
    assert.equal(deviceStatus().accessibilitySession, session);
    const before = observed();
    const denied = [
      [
        "click",
        "nodes",
        { nodeId: snap.nodes.find((node) => node.label.toLowerCase() === "search").id },
      ],
      ["home", "system", {}],
      ["screenshot", "capture", {}],
    ];
    for (const [operation, category, extra] of denied) {
      const result = await request({ operation, snapshotId: snap.snapshotId, ...extra });
      assert.equal(result.error, "UI_CAPABILITY_DENIED");
      assert.equal(result.requiredCategory, category);
    }
    assert.deepEqual(observed(), before);
  });
  await check("category-scope-survives-process-restart", async () => {
    const first = (await state(true)).accessibilitySession;
    await restart();
    assert.notEqual((await state(true)).accessibilitySession, first);
    const launch = await request({ operation: "launchApp", packageName: apps[0] });
    assert.equal(launch.verified, true, JSON.stringify(launch));
    assert.equal((await snapshot()).packageName, apps[0]);
    const caps = await request({ operation: "capabilities" });
    assert.deepEqual(caps.authorization[apps[0]].categories, ["read"]);
  });
  await page();
  await tapText("撤销所有授权并清空应用");
  await grantApps(apps, true);
}

try {
  if (!grantsOnly)
    for (const app of apps)
      assert(invoke("shell", "pm", "path", app), `Install ${app} manually first`);
  await page();
  const previous = [...remembered().matchAll(/<string>([^<]+)<\/string>/gu)].map(
    (match) => match[1],
  );
  assert(
    previous.every((app) => [...apps, temporary].includes(app)),
    "Refusing to replace unrelated test-package grants",
  );
  cleanupAllowed = true;
  await tapText("撤销所有授权并清空应用");
  await state(false);
  if (operationsOnly) await grantApps(apps, true);
  else {
    await check("multi-choice-picker", async () => {
      await tapText("选择应用");
      const picker = rows(true);
      assert(picker.some((row) => row.text === "取消"));
      assert(picker.filter((row) => row.role === "android.widget.CheckBox").length >= 3);
      invoke("shell", "input", "keyevent", "4");
      await delay(300);
    });
    await check("persistent-add-preserves-existing", async () => {
      await grantApps([apps[0]], true);
      const first = (await state(true)).accessibilitySession;
      await page();
      await grantApps([apps[1]], true);
      assert.notEqual((await state(true)).accessibilitySession, first);
      for (const app of apps) assert(remembered().includes(app));
    });
    await check("temporary-add-preserves-persistent", async () => {
      await page();
      await grantApps([temporary], false);
      for (const app of apps) assert(remembered().includes(app));
      assert(!remembered().includes(temporary));
    });
    await check("self-ui-denied", async () => {
      await page();
      assert.equal((await request({ operation: "snapshot" })).error, "UI_ACCESS_DENIED");
    });
    await check("pause-survives-process-restart", async () => {
      await tapText("停止授权");
      await state(false);
      await restart();
      await state(false);
      await grantApps([temporary], false);
      await state(true);
      await restart();
      await state(false);
    });
    await check("partial-resume-survives-restart", async () => {
      await tapText("恢复所选应用的持续授权");
      await tapText(apps[0]);
      await tapText("授予持续授权");
      await state(true);
      await restart();
      await state(true);
      if (!grantsOnly) {
        await fixture();
        const caps = await request({ operation: "capabilities" });
        assert.deepEqual(Object.keys(caps.authorization), [apps[0]]);
        await page();
      }
      await tapText("停止授权");
      await state(false);
    });
    await check("explicit-multi-app-resume", async () => {
      await tapText("恢复所选应用的持续授权");
      for (const app of apps) await tapText(app);
      await tapText("授予持续授权");
      await state(true);
    });
    if (grantsOnly)
      await check("persistent-resumes-in-new-session", async () => {
        const first = (await state(true)).accessibilitySession;
        await restart();
        assert.notEqual((await state(true)).accessibilitySession, first);
      });
  }
  if (!grantsOnly) {
    if (!operationsOnly) await categoryAuthorization();
    await operations();
    await check("event-wait-revocation-discards-result", async () => {
      await fixture();
      const first = (await state(true)).accessibilitySession;
      const result = await request(
        { operation: "events", eventTypes: [1], timeoutMs: 10000 },
        async () => {
          await page();
          await tapText("撤销所有授权并清空应用");
        },
      );
      assert.equal(result.error, "UI_RESULT_UNKNOWN");
      assert.equal(Object.hasOwn(result, "events"), false);
      await state(false);
      await grantApps(apps, true);
      assert.notEqual((await state(true)).accessibilitySession, first);
    });
  } else report.operations = "blocked: fixture installation requires device-owner confirmation";
  await check("revoke-one-preserves-other", async () => {
    await page();
    const view = rows(true);
    const heading = view.find((row) => row.text === "持续授权名单（可能已暂停）");
    assert(heading, "Missing grant management section");
    const top = Number(heading.bounds.split(" ")[3]);
    tap(view.find((row) => row.text === apps[0] && Number(row.bounds.split(" ")[1]) >= top));
    assert.equal(rows(true).find((row) => row.role === "android.widget.EditText")?.text, apps[0]);
    const first = (await state(true)).accessibilitySession;
    await tapText("撤销输入的应用");
    await wait(() => !remembered().includes(apps[0]));
    assert(remembered().includes(apps[1]));
    assert.notEqual((await state(true)).accessibilitySession, first);
  });
  report.status = grantsOnly || operationsOnly ? "partial" : "passed";
  report.scope = grantsOnly ? "grants" : operationsOnly ? "operations" : "full";
} catch (error) {
  report.status = "failed";
  report.error = error.message;
  process.exitCode = 1;
} finally {
  try {
    if (cleanupAllowed) {
      await page();
      await tapText("撤销所有授权并清空应用");
      await state(false);
      assert.equal(remembered(), "");
      report.cleanup = "all test grants revoked";
    }
  } catch (error) {
    report.cleanupError = error.message;
    report.status = "failed";
    process.exitCode = 1;
  }
  report.finishedAt = new Date().toISOString();
  await saveReport(directory, report);
}
