/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, expect, it, vi } from "vitest";
import { AGENT_TRANSPORT_EVENT, SESSION_EVENT } from "@noobot/agent-transport-protocol";
import { createSessionEventRouter } from "../../../../src/infrastructure/websocket/sessionEventRouter.js";
import { createBackgroundTaskStore } from "../../../../src/modules/chat/composables/backgroundTaskStore.js";

let router;
afterEach(() => {
  router?.release();
  vi.useRealTimers();
});

function setup() {
  vi.useFakeTimers();
  const ws = { send: vi.fn() };
  const fail = vi.fn();
  const rows = { value: [] };
  const store = createBackgroundTaskStore("owner", "s", rows, vi.fn());
  router = createSessionEventRouter({
    current: () => ws,
    connect: () => ws,
    owner: () => "owner",
    timeoutMs: 5000,
    fail,
  });
  router.subscribeSessionEvents({ ...store, owner: "owner", sessionId: "s", error: vi.fn() });
  const receive = (subscriptionId, type, payload) =>
    router.route(ws, {
      event: AGENT_TRANSPORT_EVENT.SESSION,
      data: { sessionId: "s", subscriptionId, sequence: 0, type, payload },
    });
  return { ws, fail, receive, rows };
}

it("bounds a stalled handshake before transport_ready", () => {
  const { ws, fail } = setup();
  vi.advanceTimersByTime(5000);
  expect(fail).toHaveBeenCalledExactlyOnceWith(ws);
  expect(ws.send).not.toHaveBeenCalled();
});

it("coalesces resume, visibility and online and restores authorized rows after denial", () => {
  const { ws, fail, receive, rows } = setup();
  const task = { userId: "owner", sessionId: "s", taskId: "t", revision: 1, settledAt: null };
  router.ready(ws);
  receive(1, SESSION_EVENT.SNAPSHOT, { tasks: [task] });
  window.dispatchEvent(new Event("online"));
  window.dispatchEvent(new Event("noobot:resume"));
  document.dispatchEvent(new Event("visibilitychange"));
  vi.advanceTimersByTime(100);
  expect(ws.send).toHaveBeenCalledTimes(2);
  receive(2, SESSION_EVENT.ERROR, { status: 403 });
  expect(rows.value).toEqual([]);
  window.dispatchEvent(new Event("online"));
  vi.advanceTimersByTime(100);
  receive(3, SESSION_EVENT.SNAPSHOT, { tasks: [task] });
  expect(rows.value).toEqual([task]);
  vi.advanceTimersByTime(1800000);
  expect(ws.send).toHaveBeenCalledTimes(3);
  expect(fail).not.toHaveBeenCalled();
});
