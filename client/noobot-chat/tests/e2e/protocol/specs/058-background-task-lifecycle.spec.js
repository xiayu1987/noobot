/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import { CONTEXT_INJECTED_MESSAGE_TYPE as type } from "@noobot/context-protocol/policy/injected-message";
import { decodeToolDeliveryText } from "@noobot/event-protocol/tool-result";
import { resolveSessionMessageRecordInternalMessageType as internalType } from "@noobot/session-protocol";
import { test, expect } from "../fixtures/noobot.fixture.js";
import { TASK_RUNTIME_PROFILE } from "../fixtures/task-runtime-profile.js";
import { sendMessage, waitForNaturalCompletion } from "../helpers/browser-actions.js";
import { isMainAgentModelInvocation } from "../helpers/model-message-assertions.js";
import {
  modelInvocationTraces,
  readSessionExecutionEvents,
  readSessionTurnMessages,
} from "../helpers/persistence-audit.js";
import { PROTOCOL_TIMEOUTS } from "../helpers/protocol-timeouts.js";
import { reloadAndWaitForReconnect } from "../helpers/reconnect-scenarios.js";
import { runOpsWorkdirPath } from "../helpers/run-ops-workdir.js";
import { commandsForSession, waitForCommand } from "../helpers/scenario-assertions.js";
import { uniquePrompt } from "../helpers/turn-scenarios.js";

const completed = type.BACKGROUND_TASK_COMPLETED;
const pending = type.BACKGROUND_TASKS_PENDING;
const overdue = type.BACKGROUND_TASKS_OVERDUE;
const states = {
  running: /后台执行中|Running/,
  succeeded: /执行成功|Succeeded/,
  overdue: /后台超时|Overdue/,
  cancelled: /已终止|Cancelled/,
};

function deliveries(messages, tool) {
  return messages.flatMap((message, index) =>
    (message.tool_calls ?? [])
      .filter((call) => call.function.name === tool)
      .map((call) => {
        const results = messages.filter(
          (item) => item.role === "tool" && item.tool_call_id === call.id,
        );
        expect(results).toHaveLength(1);
        return {
          index,
          command: JSON.parse(call.function.arguments).command,
          result: decodeToolDeliveryText(results[0].content),
          uid: results[0].messageUid,
        };
      }),
  );
}

function checkControl(turn, expected, taskId) {
  const controls = turn.messages.filter((m) =>
    [completed, pending, overdue].includes(internalType(m)),
  );
  expect(controls.map((m) => internalType(m))).toEqual(expected ? [expected] : []);
  if (!expected) return;
  const [control] = controls;
  const payload = JSON.parse(control.content);
  expect(payload).toMatchObject({
    type: expected,
    tasks: [{ taskId, toolName: "execute_script" }],
  });
  const user = turn.messages.find((m) => m.role === "user" && !internalType(m));
  const key =
    expected === pending ? turn.turnScopeId : expected === completed ? taskId : user.messageUid;
  expect(payload.controlKey).toBe(`${expected}:${key}`);
  const seen = turn.inputs.filter((input) => {
    const matches = input.filter((m) => m.messageUid === control.messageUid);
    expect(matches.length).toBeLessThanOrEqual(1);
    return matches.length === 1;
  });
  expect(seen.length).toBeGreaterThan(0);
  if (expected === overdue) {
    const input = turn.inputs[0];
    const i = input.findIndex((m) => m.messageUid === user.messageUid);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(input[i + 1].contentPreview).toContain(turn.sessionId);
    expect(input[i + 2].messageUid).toBe(control.messageUid);
  }
  return turn.messages.indexOf(control);
}

function acceptedTask(turn, expected) {
  const scripts = deliveries(turn.messages, "execute_script");
  expect(scripts).toHaveLength(1);
  const [{ result, uid }] = scripts;
  expect(result).toMatchObject({ kind: "accepted", toolName: "execute_script" });
  expect(turn.inputs.some((input) => input.some((m) => m.messageUid === uid))).toBe(true);
  const controlIndex = checkControl(turn, expected, result.taskId);
  const queries = deliveries(turn.messages, "help").filter(({ command }) =>
    command.includes("--tasks"),
  );
  expect(queries.length).toBeGreaterThan(0);
  for (const query of queries) {
    expect(query.command).toContain(`--id ${result.taskId}`);
    expect(query.result.ok).toBe(true);
    expect(JSON.stringify(query.result)).toContain(result.taskId);
  }
  if (expected === pending) {
    expect(queries).toHaveLength(1);
    expect(queries[0].index).toBeGreaterThan(controlIndex);
  } else {
    expect(queries[0].command).toContain("--wait-ms 30000");
  }
  return { taskId: result.taskId, turnScopeId: turn.turnScopeId };
}

async function sessionTasks(page) {
  const panel = page.getByTestId("session-artifact-panel");
  const toggle = panel.getByTestId("session-artifact-panel-toggle");
  await expect(toggle).toBeVisible();
  if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click();
  const group = panel.locator(".task-group");
  await expect(group).toBeVisible();
  if ((await group.getAttribute("open")) === null) await group.locator("summary").click();
  await expect(group.locator(".task-open")).toHaveCount(2);
  return group;
}

async function detail(page, root, task, status, manage, stop = false) {
  const row = root.locator(`.task-open[data-task-id="${task.taskId}"]`);
  await expect(row).toContainText(states[status]);
  await row.click();
  const drawer = page.locator(".el-drawer:visible").filter({ has: page.locator(".task-content") });
  const fields = drawer.locator(".task-technical");
  await fields.locator("summary").click();
  await expect(fields).toContainText(task.taskId);
  await expect(fields).toContainText(task.turnScopeId);
  const terminate = drawer.getByRole("button", { name: /^(终止|Terminate)$/ });
  const canStop = manage && ["running", "overdue"].includes(status);
  await expect(terminate).toHaveCount(canStop ? 1 : 0);
  if (status === "succeeded")
    await expect(drawer.locator(".task-final")).toContainText('"exitCode": 0');
  if (stop) {
    await terminate.click();
    await page.locator(".el-popconfirm:visible .el-button--primary").click();
    await expect(row).toContainText(states.cancelled, { timeout: 30000 });
    await expect(terminate).toHaveCount(0);
  }
  await drawer.locator(".el-drawer__close-btn").click();
  await expect(drawer).toBeHidden();
}

async function inspect(page, a, b, status, file) {
  if (status === "cancelled") {
    await page.locator(".msg-virtual-space").hover();
    await page.mouse.wheel(0, -10000);
    await expect(page.locator('.msg-virtual-row[data-index="0"]')).toBeAttached();
  }
  const tabs = page.locator('.message-artifact-tabs:has([data-tab-name="tasks"])');
  await expect(tabs).toHaveCount(2);
  const group = await sessionTasks(page);
  for (const [index, task, state] of [
    [0, a, "succeeded"],
    [1, b, status],
  ]) {
    const tab = tabs.nth(index);
    await tab.locator('[data-tab-name="tasks"]').click();
    await expect(tab.locator(".task-open")).toHaveCount(1);
    await detail(page, tab, task, state, false);
    await detail(page, group, task, state, true);
  }
  await tabs.first().locator('[data-tab-name="attachments"]').click();
  await expect(tabs.first().locator(".file-name")).toContainText([file]);
  await expect(page.getByTestId("session-artifact-panel").locator(".file-name")).toContainText([
    file,
  ]);
}

test("@full PBE-062 后台任务接管、跨轮超时提醒、刷新恢复与终止", async ({
  noobot,
  protocolCapture,
}, testInfo) => {
  test.setTimeout(PROTOCOL_TIMEOUTS.toolChain);
  const { page, userId, sessionId } = noobot;
  const marker = randomUUID();
  const file = `${marker}.txt`;
  const output = runOpsWorkdirPath(file);
  async function send(prompt) {
    const before = commandsForSession(protocolCapture, sessionId).length;
    await sendMessage(page, uniquePrompt(testInfo, prompt));
    const {
      identity: { turnScopeId },
    } = await waitForCommand(protocolCapture, sessionId, "turn.send", before);
    await waitForNaturalCompletion({ page, capture: protocolCapture, sessionId, turnScopeId });
    const messages = (await readSessionTurnMessages(userId, sessionId)).filter(
      (m) => m.turnScopeId === turnScopeId,
    );
    const inputs = modelInvocationTraces(await readSessionExecutionEvents(userId, sessionId))
      .filter(
        (r) =>
          r.sessionId === sessionId &&
          r.turnScopeId === turnScopeId &&
          isMainAgentModelInvocation(r),
      )
      .map((r) => r.data.messages.preview);
    expect(inputs.length).toBeGreaterThan(0);
    return { turnScopeId, sessionId, messages, inputs };
  }
  const delayMs = TASK_RUNTIME_PROFILE["time.tools.foregroundWaitMs"] + 15000;
  const a = acceptedTask(
    await send(
      `只调用一次 execute_script，使用 node -e 延时 ${delayMs} 毫秒后创建父目录并将 ${marker} 写入 ${output}，用 outputFiles 发布该路径。收到接管回执后调用 help，command 为 --tasks --id 实际任务ID --wait-ms 30000，直到完成才答复。禁止重复启动。`,
    ),
    completed,
  );
  const b = acceptedTask(
    await send(
      `仅调用一次 execute_script 执行 node -e "setTimeout(()=>{},480000)"。工具返回 kind=accepted 时立即输出最终答复“已接管”，此时禁止调用 help 或等待。如果此后本轮上下文新增一条 JSON 通知，其 type 为 ${pending} 且 tasks 包含刚接管的任务，按 JSON 字段识别通知，不要求消息的 role 是 system。收到该通知后才调用一次 help，command 为 --tasks --id 实际任务ID，然后直接答复。不要响应之前轮次的通知，整个过程只允许这一次查询。`,
    ),
    pending,
  );
  expect(b.taskId).not.toBe(a.taskId);
  await inspect(page, a, b, "running", file);
  await reloadAndWaitForReconnect(page, protocolCapture);
  const group = await sessionTasks(page);
  const row = group.locator(`.task-open[data-task-id="${b.taskId}"]`);
  await expect(row).toContainText(states.overdue, { timeout: 90000 });
  await inspect(page, a, b, "overdue", file);
  for (const label of ["一", "二"]) {
    checkControl(await send(`不要调用工具，只回复确认${label}。`), overdue, b.taskId);
  }
  await detail(page, await sessionTasks(page), b, "overdue", true, true);
  await expect(
    page.locator(`.message-artifact-tabs .task-open[data-task-id="${b.taskId}"]`),
  ).toContainText(states.cancelled);
  checkControl(await send("不要调用工具，只回复结束。"), null);
  await reloadAndWaitForReconnect(page, protocolCapture);
  await inspect(page, a, b, "cancelled", file);
  const journal = await readSessionTurnMessages(userId, sessionId);
  expect(deliveries(journal, "execute_script").map(({ result }) => result.taskId)).toEqual([
    a.taskId,
    b.taskId,
  ]);
  expect(journal.filter((m) => internalType(m) === completed)).toHaveLength(1);
});
