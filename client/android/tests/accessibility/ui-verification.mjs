/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import contract from "@noobot/execution-isolation-protocol/android-accessibility-contract" with { type: "json" };
import { readFileSync } from "node:fs";
import { DOMParser } from "@xmldom/xmldom";
import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { appId, invoke, shell, deviceTime, polling } from "../../device-tools.mjs";
import { deviceStatus, stage, readRecord, recordPath } from "../../device-bridge.mjs";

assert.equal(appId, "dev.noobot.mobile.uicheck", "UI checks require the isolated .uicheck APK");
export { delay, appId, invoke, shell, deviceStatus };
export const fixtureApp = (variant = "a") => `org.noobot.uifixture.${variant}`;
export async function fixture(mode = "simple", variant = "a") {
  const launch = invoke(
    "shell",
    "am",
    "start",
    "-W",
    "-S",
    "-n",
    `${fixtureApp(variant)}/org.noobot.uifixture.Probe`,
    "--es",
    "mode",
    mode,
  );
  let last;
  try {
    rows(true);
    await polling(200)(async () => {
      const resumed = invoke("shell", "dumpsys", "activity", "activities")
        .split("\n")
        .filter((line) => /mResumedActivity|topResumedActivity/u.test(line));
      last = { resumed };
      if (
        !resumed.some((line) => line.includes(`${fixtureApp(variant)}/org.noobot.uifixture.Probe`))
      )
        return false;
      const result = await request({ operation: "snapshot" });
      last = {
        resumed,
        exitCode: result.exitCode,
        error: result.error,
        packageName: result.packageName,
      };
      return result.exitCode === 0 && result.packageName === fixtureApp(variant);
    });
  } catch (error) {
    const activity = invoke("shell", "dumpsys", "activity", "activities")
      .split("\n")
      .filter((line) => /mResumedActivity|topResumedActivity/u.test(line));
    const window = invoke("shell", "dumpsys", "window", "windows")
      .split("\n")
      .filter((line) => /mCurrentFocus|mFocusedApp/u.test(line));
    throw new Error(
      `Fixture readiness failed: ${JSON.stringify({
        mode,
        variant,
        launch,
        last,
        status: deviceStatus(),
        activity,
        window,
      })}`,
      { cause: error },
    );
  }
}
export function rows(waitForIdle = false) {
  const result = invoke(
    "shell",
    "am",
    "instrument",
    "-w",
    "-r",
    "-e",
    "waitForIdle",
    String(waitForIdle),
    "org.noobot.uifixture.observer/org.noobot.uifixture.Observer",
  );
  const data = result.match(/^INSTRUMENTATION_RESULT: rows=(.+)$/mu)?.[1];
  assert(data, result);
  return JSON.parse(data);
}
export function tap(row) {
  assert(row, "UI target not found");
  const [left, top, right, bottom] = row.bounds.split(" ").map(Number);
  assert(right > left && bottom > top, "UI target has no visible bounds");
  invoke(
    "shell",
    "input",
    "tap",
    String(Math.round((left + right) / 2)),
    String(Math.round((top + bottom) / 2)),
  );
}
export async function tapText(text) {
  tap(await polling(200)(() => rows().find((row) => row.text === text)));
  await delay(300);
}
export async function accessPage() {
  const wait = polling(200);
  const isAccess = (view) => view.some((row) => row.text === "撤销所有授权并清空应用");
  const isEntry = (row) => ["Noobot 无障碍", "Noobot accessibility"].includes(row.text);
  if (isAccess(rows())) return;
  invoke("shell", "am", "start", "-n", `${appId}/dev.noobot.mobile.Main`);
  const view = await wait(() => {
    const current = rows();
    return (
      (isAccess(current) ||
        current.some(isEntry) ||
        current.some((row) => row.text === "执行环境")) &&
      current
    );
  });
  if (isAccess(view)) return;
  if (!view.some(isEntry)) await tapText("执行环境");
  tap(await wait(() => rows().find(isEntry)));
  await wait(() => isAccess(rows()));
}
const resources = new DOMParser().parseFromString(
  readFileSync(
    new URL("../../app/src/main/res/values-zh/accessibility_categories.xml", import.meta.url),
    "utf8",
  ),
  "application/xml",
);
const strings = new Map(
  Array.from(resources.getElementsByTagName("string"), (element) => [
    element.getAttribute("name"),
    element.textContent,
  ]),
);
const categoryLabels = Object.fromEntries(
  Object.keys(contract.categories).map((category) => {
    const label = strings.get("accessibility_" + category);
    assert(label, "Missing category label for " + category);
    return [category, label];
  }),
);
export async function grantApps(apps, persistent = true, categories = Object.keys(categoryLabels)) {
  assert(
    apps.every((app) => /^org\.noobot\.uifixture\.(?:a|b|temporary)$/u.test(app)),
    "Only isolated fixture applications may receive automated test grants",
  );
  const view = rows(true);
  const edit = view.find((row) => row.role === "android.widget.EditText");
  tap(edit);
  invoke("shell", "input", "keycombination", "113", "29");
  invoke("shell", "input", "text", apps.join(","));
  invoke("shell", "input", "keyevent", "111");
  const labels = Object.values(categoryLabels);
  const summaries = rows(true).filter((row) =>
    row.text.split(", ").every((s) => labels.includes(s)),
  );
  assert.equal(summaries.length, 1, "Expected one capability summary");
  const selected = new Set(summaries[0].text.split(", "));
  await tapText("能力类别");
  for (const [category, label] of Object.entries(categoryLabels)) {
    if (selected.has(label) !== categories.includes(category)) await tapText(label);
  }
  await tapText("确认");
  if (persistent) tap(rows().find((row) => row.role === "android.widget.CheckBox"));
  await delay(200);
  await tapText(persistent ? "授予持续授权" : "授权 5 分钟");
  await delay(600);
}
export async function request(params, review) {
  const id = randomUUID();
  const payload = {
    ...params,
    id,
    session: deviceStatus().accessibilitySession,
    target: "accessibility",
    expiresAt: deviceTime() + 45000,
    riskLevel: contract.riskLevel,
    taskScope: "a".repeat(64),
  };
  shell("touch", `files/execution-bridge/${id}.pending`);
  try {
    stage(payload);
    if (review) {
      await delay(500);
      await review(() => readRecord(id, "result"));
    }
    for (let attempt = 0; attempt < 160; attempt++) {
      const result = readRecord(id, "result");
      if (result) return result;
      await delay(100);
    }
    throw new Error(`UI result missing: ${params.operation}`);
  } finally {
    shell(
      "rm",
      "-f",
      `files/execution-bridge/${id}.pending`,
      ...["request", "state", "result"].map((suffix) => recordPath(id, suffix)),
    );
  }
}
export async function snapshot() {
  const result = await request({ operation: "snapshot" });
  assert.equal(result.exitCode, 0, JSON.stringify(result));
  return result;
}
export async function approve(task, inspect) {
  let view;
  const outcome = await polling(200)(() => {
    const result = inspect();
    if (result) return { result };
    view = rows();
    const button = view.find((row) =>
      task
        ? row.text.startsWith("本轮允许")
        : row.text === "仅允许本次" || row.text === "Approve once",
    );
    const finished = inspect();
    return finished ? { result: finished } : button && { button };
  }).catch((error) => {
    throw new Error(`Approval not reached: ${JSON.stringify({ view, result: inspect() })}`, {
      cause: error,
    });
  });
  if (outcome.button) tap(outcome.button);
}
export function observed(variant = "a") {
  return JSON.parse(invoke("shell", "run-as", fixtureApp(variant), "cat", "files/observed.json"));
}
