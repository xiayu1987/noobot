/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { expect, it, vi } from "vitest";
import { AGENT_TRANSPORT_EVENT, SESSION_EVENT } from "@noobot/agent-transport-protocol";
import { TASK_HANDOFF } from "@noobot/session-protocol";
import { createSessionEventRouter } from "../../../../src/infrastructure/websocket/sessionEventRouter.js";
import { createBackgroundTaskStore } from "../../../../src/modules/chat/composables/backgroundTaskStore.js";

function start({ onTestFinished }) {
  vi.useFakeTimers();
  const ws = { send: vi.fn() };
  const rows = { value: [] };
  const settled = vi.fn();
  const router = createSessionEventRouter({
    current: () => ws,
    connect: () => ws,
    owner: () => "u",
    timeoutMs: 5000,
    fail: vi.fn(),
  });
  onTestFinished(() => {
    router.release();
    vi.useRealTimers();
  });
  router.subscribeSessionEvents({
    ...createBackgroundTaskStore("u", "s", rows, settled),
    owner: "u",
    sessionId: "s",
    error: vi.fn(),
  });
  router.ready(ws);
  const receive = (subscriptionId, sequence, type, payload) =>
    router.route(ws, {
      event: AGENT_TRANSPORT_EVENT.SESSION,
      data: { sessionId: "s", subscriptionId, sequence, type, payload },
    });
  const handoff = (task, channelSessionId = "s") =>
    router.route(ws, {
      event: TASK_HANDOFF,
      channelSessionId,
      data: { sessionId: "s", task },
    });
  return { ws, receive, handoff, rows, settled };
}

const task = { userId: "u", sessionId: "s", taskId: "a", revision: 1, settledAt: null };

it("shows a handoff after idle and repairs a gap without reverting a concurrent settlement", (ctx) => {
  const { ws, receive, handoff, rows, settled } = start(ctx);
  receive(1, 4, SESSION_EVENT.SNAPSHOT, { tasks: [] });
  vi.advanceTimersByTime(1800000);
  expect(ws.send).toHaveBeenCalledTimes(1);
  handoff(task, "other");
  handoff({ ...task, userId: "other" });
  expect(rows.value).toEqual([]);
  handoff(task);
  expect(rows.value).toEqual([task]);
  const done = { ...task, revision: 2, settledAt: 123 };
  receive(1, 6, SESSION_EVENT.UPSERT, done);
  receive(1, 7, SESSION_EVENT.REMOVE, task);
  expect(ws.send).toHaveBeenCalledTimes(2);
  const second = { ...task, taskId: "b", acceptedAt: 1 };
  handoff(second);
  receive(2, 6, SESSION_EVENT.SNAPSHOT, { tasks: [done] });
  receive(2, 7, SESSION_EVENT.UPSERT, done);
  handoff(task);
  expect(rows.value).toEqual(expect.arrayContaining([done, second]));
  expect(settled).toHaveBeenCalledTimes(1);
  receive(2, 8, SESSION_EVENT.REMOVE, task);
  handoff(task);
  expect(rows.value).toEqual([second]);
});

it("rejects buffered snapshots and new handoffs after denial until reauthorized", (ctx) => {
  const { receive, handoff, rows } = start(ctx);
  receive(1, 0, SESSION_EVENT.ERROR, { status: 403 });
  receive(1, 1, SESSION_EVENT.SNAPSHOT, { tasks: [task] });
  handoff(task);
  expect(rows.value).toEqual([]);
  window.dispatchEvent(new Event("online"));
  vi.advanceTimersByTime(100);
  handoff(task);
  expect(rows.value).toEqual([]);
  receive(2, 1, SESSION_EVENT.SNAPSHOT, { tasks: [] });
  handoff(task);
  expect(rows.value).toEqual([task]);
});
