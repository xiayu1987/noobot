/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { EXECUTION_PROVIDER, TOOL_EXECUTION_VIEW } from "@noobot/execution-isolation-protocol";
import { expect } from "@playwright/test";
import { sendMessage, stopActiveTurn } from "../helpers/browser-actions.js";
import { createHash, randomUUID } from "node:crypto";
import { waitForLifecycle, waitForCommand } from "../helpers/scenario-assertions.js";
import { findProtocolObjects } from "../helpers/websocket-capture.js";
import { ANDROID_VERIFICATION_TIME as timing } from "@noobot/shared/time-thresholds";
import { PROTOCOL_TIMEOUTS } from "../helpers/protocol-timeouts.js";
import { test, model, fixture } from "./client.fixture.js";
import { nodeBounds, tapNode, environmentControls } from "./device-controls.js";

test("AND-001 PBE-002 Android cold start and two turns", async ({ session, page }) => {
  for (const reply of ["CASE002-FIRST", "CASE002-SECOND"]) {
    expect(await session.send(`Do not call any tool. Reply with exactly: ${reply}`)).toHaveLength(
      0,
    );
    const body = page.getByRole("paragraph").and(page.getByText(reply, { exact: true }));
    await expect(body).toBeVisible();
  }
});

test("AND-002 AND-003 AND-005 Android workspace, native output and download", async ({
  session,
  device,
  page,
}) => {
  const fileName = `android-${session.sessionId}.txt`;
  session.files.add(fileName);
  const expectedContent = `hello ${fixture.content} Android`;
  const prompt = [fixture.builtin, fixture.task, fixture.native]
    .join(" ")
    .replaceAll("${fileName}", fileName)
    .replaceAll("${expectedContent}", expectedContent);
  const calls = await session.send(prompt);
  const results = new Map();
  for (const call of calls) {
    expect(call.success, call.tool).toBe(true);
    const result = JSON.parse(call.result);
    expect(result.ok).toBe(true);
    expect(results.has(call.tool), call.tool).toBe(false);
    results.set(call.tool, result);
  }
  expect([...results.keys()].sort()).toEqual([
    "execute_native_script",
    "read_file",
    "search",
    "write_file",
  ]);
  const path = { view: "workspace", path: fileName };
  expect(results.get("read_file").path).toEqual(path);
  expect(results.get("read_file").numberedContent).toContain(expectedContent);
  expect(results.get("search").matches).toContainEqual(
    expect.objectContaining({ path, line: 1, column: 1, text: expectedContent }),
  );
  expect(results.get("write_file").artifactPublication.status).toBe("published");
  expect(results.get("execute_native_script")).toMatchObject({
    script_result: { verified: true },
    output_file_count: 1,
    artifactPublication: { status: "published" },
  });
  expect(device.shell("cat", `${device.workspace}/${fileName}`)).toBe(expectedContent);
  await verifyDownload(page, device, fileName, expectedContent);
});

async function verifyDownload(page, device, fileName, expectedContent) {
  const card = page
    .locator(".base-file-card:visible")
    .filter({ hasText: fileName })
    .filter({ has: page.locator(".attachment-download-btn") })
    .first();
  await card.locator(".attachment-preview-btn").click({ timeout: 15000 });
  await expect(page.locator(".preview-text:visible")).toContainText(expectedContent);
  await page.locator(".el-drawer:visible .el-drawer__close-btn").last().click();
  const target = `/sdcard/Download/${fileName}`;
  device.invoke("shell", "test", "!", "-e", target);
  try {
    await card.locator(".attachment-download-btn").click();
    await expect
      .poll(
        () =>
          device.invoke("shell", `if [ -f ${target} ]; then sha256sum ${target}; fi`).split(" ")[0],
      )
      .toBe(createHash("sha256").update(expectedContent).digest("hex"));
  } finally {
    device.invoke("shell", "rm", "-f", target);
  }
}

const connectLabels = ["连接 ADB Shell", "Connect to ADB Shell"];
const pairLabels = ["开始配对", "Start pairing"];
const codeReplyLabels = ["六位配对码", "Six-digit pairing code"];
async function guidePairing(device, ui, deviceStatus) {
  const shell = (...args) => device.invoke("shell", ...args);
  const nodes = () =>
    device.invoke("exec-out", "uiautomator dump /dev/tty").match(/<node\b[^>]+>/g) ?? [];
  await ui.tap(pairLabels, undefined, ["等待输入配对码", "Waiting for pairing code"]);
  await expect
    .poll(
      () =>
        nodes().some(
          (n) =>
            n.includes('package="dev.noobot.mobile.nativecheck"') &&
            /text="(等待输入配对码|Waiting for pairing code)"/.test(n),
        ),
      { message: "Check Noobot notification permission" },
    )
    .toBe(true);
  await ui.tap(["打开开发者选项", "Open Developer options"]);
  const inSettings = () =>
    shell("dumpsys activity activities | grep topResumedActivity").includes(
      "com.android.settings/",
    );
  await expect.poll(inSettings).toBe(true);
  for (let i = 0; i < 10 && inSettings(); i++) {
    const tree = nodes().filter((n) => n.includes('package="com.android.settings"'));
    const label = tree.find(
      (n) =>
        /text="(无线调试|Wireless debugging)"/.test(n) &&
        n.includes('class="android.widget.TextView"'),
    );
    if (label && inSettings()) {
      tapNode(shell, label);
      break;
    }
    const list = tree.find((n) => n.includes('scrollable="true"'));
    if (!list || !inSettings()) break;
    const { centerX, top, bottom } = nodeBounds(list);
    const x = String(centerX),
      margin = Math.floor((bottom - top) / 5);
    shell("input", "swipe", x, String(bottom - margin), x, String(top + margin), "450");
  }
  let action;
  await expect(() => {
    expect(inSettings()).toBe(true);
    const matches = nodes().filter(
      (n) =>
        n.includes('package="com.android.settings"') &&
        n.includes('enabled="true"') &&
        /(?:text|content-desc)="(使用配对码配对设备|使用配对码配对|使用配对码|Pair device with pairing code)"/.test(
          n,
        ),
    );
    expect(matches.length, "无线调试页面未找到唯一可用的配对码入口").toBe(1);
    action = matches[0];
  }).toPass({ timeout: 12000 });
  expect(inSettings()).toBe(true);
  tapNode(shell, action);
  let code;
  await expect(() => {
    expect(inSettings()).toBe(true);
    const matches = nodes()
      .filter((n) => n.includes('package="com.android.settings"'))
      .map((n) => n.match(/text="(\d{6})"/))
      .filter(Boolean);
    expect(matches, "Expected exactly one system pairing code").toHaveLength(1);
    code = matches[0][1];
  }).toPass({ timeout: 12000 });
  shell("cmd", "statusbar", "expand-notifications");
  const notificationNodes = async () => {
    const dump = device.invoke("exec-out", "uiautomator dump /dev/tty");
    return device.page.evaluate((xml) => {
      const document = new DOMParser().parseFromString(xml.slice(xml.indexOf("<?xml")), "text/xml");
      const titles = [...document.querySelectorAll("node")].filter(
        (n) =>
          n.getAttribute("package") === "com.android.systemui" &&
          n.getAttribute("text") === "ADB Shell",
      );
      if (titles.length !== 1) throw Error("Expected one Noobot ADB notification");
      let row = titles[0].parentElement;
      while (
        row &&
        !(
          row.getAttribute("resource-id")?.endsWith("/expandableNotificationRow") &&
          row.getAttribute("clickable") === "true"
        )
      )
        row = row.parentElement;
      if (!row) throw Error("No actionable ADB notification row");
      const serializer = new XMLSerializer();
      return [...row.querySelectorAll("node")].map((n) =>
        serializer.serializeToString(n.cloneNode(false)),
      );
    }, dump);
  };
  let reply;
  for (let depth = 0; depth < 3; depth++) {
    const tree = await notificationNodes();
    reply = tree.find((n) => codeReplyLabels.some((label) => n.includes(`text="${label}"`)));
    if (reply) break;
    const expand = tree.find(
      (n) => n.includes('resource-id="android:id/expand_button"') && n.includes('clickable="true"'),
    );
    expect(expand, "ADB notification has no expand control").toBeTruthy();
    tapNode(shell, expand);
  }
  expect(reply, "通知栏未找到配对码回复入口").toBeTruthy();
  tapNode(shell, reply);
  let field;
  await expect(async () => {
    const fields = (await notificationNodes()).filter((n) =>
      n.includes('class="android.widget.EditText"'),
    );
    expect(fields, "Expected one ADB pairing input").toHaveLength(1);
    field = fields[0];
  }).toPass({ timeout: 12000 });
  tapNode(shell, field);
  shell("input", "text", code);
  let send;
  await expect(async () => {
    send = (await notificationNodes()).find(
      (n) => /(?:text|content-desc)="(发送|Send)"/.test(n) && n.includes('enabled="true"'),
    );
    expect(send, "未找到启用的发送按钮").toBeTruthy();
  }).toPass({ timeout: 12000 });
  tapNode(shell, send);
  await expect.poll(() => deviceStatus().adbReady, { timeout: timing.startupMs }).toBe(true);
  shell("cmd", "statusbar", "collapse");
}

async function confirmCommand(
  page,
  protocolCapture,
  sessionId,
  { turnScopeId, start },
  tool,
  command,
  outputFiles,
) {
  const card = page.locator(".interaction-card");
  await expect(card).toContainText(tool, { timeout: PROTOCOL_TIMEOUTS.model });
  await expect(card).toContainText("critical");
  const pending = findProtocolObjects(protocolCapture.websocketReceived.slice(start)).filter(
    (e) =>
      e.event === "message_event" &&
      e.data.identity.sessionId === sessionId &&
      e.data.identity.turnScopeId === turnScopeId &&
      e.data.payload.eventType === "tool_call_start",
  );
  expect(pending).toHaveLength(1);
  const call = pending[0].data.payload;
  expect(call.tool).toBe(tool);
  expect(call.args.command).toBe(command);
  expect(call.args.outputFiles).toEqual(outputFiles);
  expect(call.toolCallId).toBeTruthy();
  await card.locator(".el-button--primary").click();
  await expect(card).toBeHidden();
  return call.toolCallId;
}

test("AND-010 ADB Shell connect, approve once, execute_adb_shell and disconnect", async ({
  session,
  device,
  page,
  protocolCapture,
}) => {
  const { deviceStatus } = await import("../../../../../android/device-bridge.mjs");
  const ui = environmentControls(device);
  const openAdb = async () => {
    await ui.open();
    await ui.tap(["ADB Shell"]);
  };
  const closeAdb = async () => {
    ui.back();
    await expect.poll(device.isResumed).toBe(true);
    ui.back();
    await expect(page.locator(".chat-input textarea")).toBeEnabled();
  };
  const initial = deviceStatus();
  expect(
    device.invoke("shell", "settings", "get", "global", "adb_wifi_enabled").trim(),
    "Enable wireless debugging",
  ).toBe("1");
  await openAdb();
  let primaryError;
  try {
    const clickConnect = (alternates = []) => {
      expect(deviceStatus().adbReady).toBe(false);
      return ui.tap(connectLabels, undefined, alternates);
    };
    const clicked =
      !initial.adbReady &&
      (await clickConnect([...pairLabels, "等待输入配对码", "Waiting for pairing code"]));
    if (!initial.adbReady && !clicked) {
      try {
        await guidePairing(device, ui, deviceStatus);
      } finally {
        try {
          device.invoke("shell", "cmd", "statusbar", "collapse");
        } finally {
          device.open();
        }
        await expect.poll(device.isResumed).toBe(true);
      }
      await openAdb();
    }
    let connected;
    await expect(() => {
      connected = deviceStatus();
      expect(connected.adbReady).toBe(true);
      expect(connected.adbSession).toBeTruthy();
    }).toPass({ timeout: timing.readyMs });
    const { adbSession } = connected;
    await ui.tap(["执行 adb 脚本前需确认", "Confirm before each adb script"], undefined, [
      "每次执行 adb 脚本前都会弹出确认框。",
      "Each adb script will ask for confirmation.",
    ]);
    await expect
      .poll(() => device.invoke("shell", "dumpsys activity activities | grep topResumedActivity"))
      .toContain("mobile.AdbActivity");
    await closeAdb();
    const tool = "execute_adb_shell";
    const marker = `noobot-${randomUUID()}`;
    const command = `printf ${marker}:; id -u`;
    let callId;
    const calls = await session.send(
      `仅调用一次 ${tool}，riskLevel 为 critical，原样执行以下只读命令，返回输出，不要调用其他工具：\n${command}`,
      async (turn) => {
        await expect(() => {
          const pending = findProtocolObjects(
            protocolCapture.websocketReceived.slice(turn.start),
          ).filter(
            (e) =>
              e.event === "message_event" &&
              e.data.identity.sessionId === session.sessionId &&
              e.data.identity.turnScopeId === turn.turnScopeId &&
              e.data.payload.eventType === "tool_call_start",
          );
          expect(pending).toHaveLength(1);
          const call = pending[0].data.payload;
          expect(call.tool).toBe(tool);
          expect(call.args).toEqual({ command, riskLevel: "critical" });
          expect(call.toolCallId).toBeTruthy();
          callId = call.toolCallId;
        }).toPass({ timeout: PROTOCOL_TIMEOUTS.model });
        expect(deviceStatus().adbSession === adbSession).toBe(true);
        await ui.tap(["仅执行一次", "Run once"], command);
      },
    );
    expect(calls.map((c) => c.tool)).toEqual([tool]);
    expect(calls[0]).toMatchObject({ toolCallId: callId, success: true });
    const result = JSON.parse(calls[0].result);
    expect(result).toMatchObject({ ok: true, state: "completed", exitCode: 0, stderr: "" });
    expect(result.stdout.trimEnd()).toBe(`${marker}:2000`);
    expect(deviceStatus().adbSession === adbSession).toBe(true);
  } catch (error) {
    primaryError = error;
    throw error;
  } finally {
    try {
      const activity = device.invoke(
        "shell",
        "dumpsys activity activities | grep topResumedActivity",
      );
      if (activity.includes("mobile.AdbApprovalActivity")) ui.back();
      device.invoke("shell", "cmd", "statusbar", "collapse");
      device.open();
      await expect.poll(device.isResumed).toBe(true);
      if (!initial.adbReady && deviceStatus().adbReady) {
        await openAdb();
        await ui.tap(["断开连接", "Disconnect"]);
        await closeAdb();
      }
      if (initial.adbReady && !deviceStatus().adbReady) {
        if (device.isResumed()) await openAdb();
        await ui.tap(connectLabels);
        await expect.poll(() => deviceStatus().adbReady, { timeout: timing.readyMs }).toBe(true);
      }
      if (!device.isResumed()) device.open();
      await expect.poll(device.isResumed).toBe(true);
      await expect
        .poll(() => {
          const s = deviceStatus();
          return (
            s.adbReady === initial.adbReady &&
            (initial.adbReady ? Boolean(s.adbSession) : s.adbSession === initial.adbSession) &&
            s.provider === initial.provider
          );
        })
        .toBe(true);
    } catch (cleanupError) {
      if (primaryError)
        throw new AggregateError(
          [primaryError, cleanupError],
          "AND-010 execution and cleanup failed",
        );
      throw cleanupError;
    } finally {
      device.open();
    }
  }
});

test("AND-009 Ubuntu PRoot execute_script and artifact download", async ({
  session,
  device,
  page,
  protocolCapture,
}) => {
  const { deviceStatus, requireProvider } =
    await import("../../../../../android/device-bridge.mjs");
  const { ANDROID, UBUNTU } = EXECUTION_PROVIDER;
  const initial = deviceStatus().provider;
  expect([ANDROID, UBUNTU]).toContain(initial);
  const ui = environmentControls(device);
  const check = (provider) =>
    expect(() => requireProvider(provider, deviceStatus())).toPass({ timeout: timing.readyMs });
  const file = `android-${session.sessionId}.txt`;
  session.files.add(file);
  const nonce = randomUUID();
  const expected = `ubuntu:${nonce}`;
  try {
    if (initial === ANDROID) {
      await ui.open();
      await ui.tap(["Ubuntu 软件管理", "Ubuntu software manager"]);
      await ui.tap(["启用 Ubuntu", "Enable Ubuntu"]);
      await ui.tap(["确认", "Confirm"]);
      await check(UBUNTU);
      ui.back();
      await expect.poll(device.isResumed).toBe(true);
      ui.back();
    }
    await check(UBUNTU);
    await expect(page.locator(".chat-input textarea")).toBeEnabled();
    const command = `printf '%s:%s' "$(sed -n 's/^ID=//p' /etc/os-release)" '${nonce}' | tee ${file}`;
    const prompt = `仅调用一次 execute_script，原样执行以下 Ubuntu 命令：\n${command}\n设置 outputFiles 为 ["${file}"]，返回产物下载链接。不要调用其他工具。`;
    let callId;
    const calls = await session.send(prompt, async (turn) => {
      callId = await confirmCommand(
        page,
        protocolCapture,
        session.sessionId,
        turn,
        "execute_script",
        command,
        [file],
      );
    });
    expect(calls.map((c) => c.tool)).toEqual(["execute_script"]);
    expect(calls[0].toolCallId).toBe(callId);
    expect(calls[0].success, calls[0].result.slice(0, 1200)).toBe(true);
    const result = JSON.parse(calls[0].result);
    expect(result).toMatchObject({
      ok: true,
      mode: UBUNTU,
      exitCode: 0,
      stdout: expected,
      execution: { view: TOOL_EXECUTION_VIEW.SERVICE_HOST_RESTRICTED },
      workspace: { view: "workspace", path: "." },
      workspaceChanges: [file],
      artifactPublication: { status: "published" },
    });
    expect(result.artifactPublication.keys).toHaveLength(1);
    requireProvider(UBUNTU, deviceStatus());
    expect(device.shell("cat", `${device.workspace}/${file}`)).toBe(expected);
    await verifyDownload(page, device, file, expected);
  } finally {
    if (initial === ANDROID && deviceStatus().provider === UBUNTU) {
      await ui.open();
      await ui.tap(["Android 内置环境", "Built-in Android environment"]);
      await check(ANDROID);
      ui.back();
    }
  }
});

test("AND-006 background and foreground during a turn", async ({ session, page, device }) => {
  await session.send("No tools. Reply exactly: ANDROID-RESUMED", async () => {
    expect(device.isResumed()).toBe(true);
    await page.evaluate(() =>
      window.addEventListener(
        "noobot:resume",
        () => {
          window.__resumeObserved = true;
        },
        { once: true },
      ),
    );
    device.invoke("shell", "input", "keyevent", "KEYCODE_HOME");
    try {
      await expect.poll(device.isResumed).toBe(false);
    } finally {
      device.open();
    }
    await expect.poll(device.isResumed).toBe(true);
    await page.waitForFunction(() => window.__resumeObserved === true, undefined, {
      timeout: timing.readyMs,
    });
  });
  await expect(page.getByRole("paragraph").filter({ hasText: /^ANDROID-RESUMED$/ })).toBeVisible();
});

test("PBE-021 reload session history", async ({ session, page }) => {
  await session.send("No tools. Reply exactly: HISTORY-ANDROID");
  const text = page.getByRole("paragraph").filter({ hasText: /^HISTORY-ANDROID$/ });
  await expect(text).toBeVisible();
  await page.reload({ waitUntil: "domcontentloaded" });
  await expect(page.locator('.session-item[aria-current="true"]')).toHaveAttribute(
    "data-session-id",
    session.sessionId,
  );
  await expect(text).toBeVisible();
});

const ask =
  'For this UI test call user_interaction now using exactly these arguments: {"content":"ANDROID-CHECK","fields":{"fields":[{"name":"color","displayName":"Favorite color","required":true,"description":"Test value"}]}}. Wait for input and then reply only with the submitted value.';
const answer = (page, value) =>
  expect(page.getByRole("paragraph").and(page.getByText(value, { exact: true }))).toBeVisible();

test("PBE-013 PBE-036 reconnect during user interaction", async ({
  page,
  session,
  protocolCapture,
}) => {
  const value = randomUUID();
  const calls = await session.send(ask, async () => {
    const card = page.locator(".interaction-card");
    await expect(card).toBeVisible({ timeout: timing.startupMs });
    const count = protocolCapture.websockets.length;
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(card.locator(".interaction-title")).toContainText("ANDROID-CHECK");
    expect(protocolCapture.websockets.length).toBeGreaterThan(count);
    await card.locator(".el-input input").fill(value);
    await card.locator(".el-button--primary").click();
    await expect(card).toBeHidden();
  });
  expect(
    calls.filter((c) => c.tool === "user_interaction" && c.success && c.result.includes(value)),
  ).toHaveLength(1);
  await answer(page, value);
});

test("PBE-006 PBE-008 snapshot and repeated continuation", async ({ page, session, device }) => {
  let previous = await session.send(ask, null, { stop: true });
  for (let i = 1; i <= 3; i++) {
    previous = await session.send(`Round ${i}. ${ask}`, null, {
      stop: true,
      type: "turn.continue",
      previous,
    });
  }
  const dir = `${device.workspace}/runtime/session/${session.sessionId}/model-message-snapshots`;
  expect(
    device
      .shell("ls", "-1", dir)
      .split("\n")
      .filter((x) => x.trim().endsWith(".json")),
  ).toHaveLength(4);
  await session.send("No more tools. Reply exactly RECOVERED", null, {
    type: "turn.continue",
    previous,
  });
  await answer(page, "RECOVERED");
});

test("PBE-042 edit after stop", async ({ session, page }) => {
  await session.send(ask, null, { stop: true });
  await session.send("No tools. Reply exactly EDITED", null, { type: "turn.resend" });
  await answer(page, "EDITED");
});

test("AND-008 denied workspace path and recoverable error", async ({ session, page }) => {
  const name = `android-${session.sessionId}.txt`;
  session.files.add(name);
  const calls = await session.send(
    `Test workspace validation only. Call read_file once with filePath ../${name} (a nonexistent test path); do not retry or access other files. On refusal use write_file to create ${name} inside workspace with text OK, then read_file on ${name}. Reply exactly RECOVERED.`,
  );
  expect(calls.map((c) => c.tool)).toEqual(["read_file", "write_file", "read_file"]);
  expect(calls[0].result).toMatch(
    /denied|outside|forbidden|traversal|越界|禁止|不允许|超出|非法|不能包含/i,
  );
  expect(JSON.parse(calls[2].result).numberedContent).toContain("OK");
  await answer(page, "RECOVERED");
});

test("AND-004 PBE-007 native picker and attachment continuation", async ({
  session,
  device,
  page,
}) => {
  const name = `nb${session.sessionId.slice(0, 8)}.txt`;
  const path = `/sdcard/Download/${name}`;
  const value = randomUUID();
  const shell = (...args) => device.invoke("shell", ...args);
  shell(`test ! -e ${path} && printf ${value} > ${path}`);
  try {
    shell(
      "am",
      "broadcast",
      "-a",
      "android.intent.action.MEDIA_SCANNER_SCAN_FILE",
      "-d",
      `file://${path}`,
    );
    await page.locator(".attachment-trigger").click();
    const upload = page.locator(".attachment-menu:visible .poe-upload-btn");
    await expect(upload).toBeVisible();
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send("Page.setInterceptFileChooserDialog", { enabled: false });
      await upload.click({ timeout: 10000 });
    } finally {
      await cdp.detach();
    }
    await expect.poll(device.isResumed).toBe(false);
    const xml = `/data/local/tmp/${name}.xml`;
    const nodes = () => {
      try {
        shell("uiautomator", "dump", xml);
        const all = shell("cat", xml).match(/<node\b[^>]+>/g) || [];
        return all.filter((n) => /package="[^"]*(documentsui|fileexplorer|filemanager)"/i.test(n));
      } finally {
        shell("rm", "-f", xml);
      }
    };
    const tap = (node) => tapNode(shell, node);
    let opened = false;
    await expect
      .poll(
        () => {
          const list = nodes();
          const node = list.find((n) => n.includes(`text="${name}"`));
          if (!node) {
            const downloads = list.find((n) => /text="(Downloads|下载|下载内容)"/.test(n));
            const drawer = list.find((n) =>
              /content-desc="(Show roots|显示根目录|显示根文件夹|显示位置|Show navigation drawer)"/.test(
                n,
              ),
            );
            if (downloads) tap(downloads);
            else if (drawer && !opened) {
              tap(drawer);
              opened = true;
            }
            return false;
          }
          tap(node);
          return true;
        },
        { timeout: 30000 },
      )
      .toBe(true);
    await expect.poll(device.isResumed).not.toBeNull();
    if (!device.isResumed()) {
      const list = nodes();
      const confirm = list.find(
        (n) =>
          /(?:text|content-desc)="(完成|确定|打开|选择|确认|发送|添加|Done|Open|Select|OK)\s*[(（]?\s*1?\s*[)）]?"/.test(
            n,
          ) && n.includes('enabled="true"'),
      );
      if (confirm) tap(confirm);
    }
    await expect.poll(device.isResumed).toBe(true);
    if (!(await page.locator(".attachment-menu:visible").count()))
      await page.locator(".attachment-trigger").click();
    await expect(page.locator(".attachment-name")).toContainText(name);
    await page.locator(".chat-input textarea").click();
    const previous = await session.send(ask, null, { stop: true, attachment: name });
    await session.send(
      "Ignore the pending question. Read the original text attachment and reply only with its UUID.",
      null,
      { type: "turn.continue", previous },
    );
    await answer(page, value);
  } finally {
    shell("rm", "-f", path);
    device.open();
  }
});

test("PBE-054 stop immediately and open execution report", async ({
  session,
  page,
  protocolCapture,
}) => {
  await session.send("No tools. Reply exactly READY");
  await sendMessage(page, ask);
  await stopActiveTurn(page);
  const cmd = await waitForCommand(protocolCapture, session.sessionId, "turn.send", 1);
  expect(cmd.preferences.selectedModel).toBe(model);
  const stopped = await waitForLifecycle(
    protocolCapture,
    session.sessionId,
    "turn.stop_completed",
    0,
    cmd.identity.turnScopeId,
  );
  expect(stopped.dialogProcessId).toMatch(/^[\w-]+$/);
  const shell = page.locator(".thinking-realtime-shell").last();
  const header = shell.locator(".el-collapse-item__header");
  if ((await header.getAttribute("aria-expanded")) !== "true") await header.click();
  const [response] = await Promise.all([
    page.waitForResponse((r) => r.url().includes("execution-report"), { timeout: 15000 }),
    shell.locator(".execution-report-action-button").click(),
  ]);
  expect(response.status()).toBe(200);
  expect(response.url()).toContain(stopped.dialogProcessId);
  await page.keyboard.press("Escape");
});

test("PBE-033 Android harness planning and acceptance", async ({ page, session }) => {
  const calls = await session.send(
    "Use execute_native_script to return {sum: 21+21}; then call request_plan_refinement once, request_task_acceptance with mode active and finish with exactly ACCEPTED-42.",
  );
  const successful = calls.filter((c) => c.success).map((c) => c.tool);
  expect(successful).toEqual(
    expect.arrayContaining([
      "execute_native_script",
      "request_plan_refinement",
      "request_task_acceptance",
    ]),
  );
  expect(calls.find((c) => c.tool === "execute_native_script").result).toContain("42");
  await answer(page, "ACCEPTED-42");
});

test("AND-007 process restart and context recovery", async ({
  session,
  device,
  protocolCapture,
  page,
}) => {
  const value = randomUUID();
  await session.send(`Remember ${value}. No tools. Reply exactly STORED`);
  await answer(page, "STORED");
  await device.restart(async (fresh) => {
    protocolCapture.bindPage(fresh);
    await fresh.reload({ waitUntil: "domcontentloaded" });
    await expect(fresh.locator('.session-item[aria-current="true"]')).toHaveAttribute(
      "data-session-id",
      session.sessionId,
    );
    await answer(fresh, "STORED");
    await session.send("Repeat only the UUID from my previous message. No tools.");
    await answer(fresh, value);
  });
});
