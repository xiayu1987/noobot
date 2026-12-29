/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { effectScope, ref } from "vue";
import { useBackgroundTasks } from "../../../../src/modules/chat/composables/useBackgroundTasks.js";
import { subscribeSessionArtifactChanges } from "../../../../src/modules/session/model/list/sessionArtifactChanges.js";

const scopes = [];
afterEach(() => {
  scopes.splice(0).forEach((scope) => scope.stop());
  vi.useRealTimers();
});

import { createSessionEventRouter } from "../../../../src/infrastructure/websocket/sessionEventRouter.js";
import { SESSION_EVENT as E, parseAgentTransportFrame } from "@noobot/agent-transport-protocol";
import { TASK_HANDOFF } from "@noobot/session-protocol";

function fixture(authFetch = vi.fn()) {
  vi.useFakeTimers();
  const socket = { send: vi.fn() };
  const router = createSessionEventRouter({
    connect: () => socket,
    current: () => socket,
    owner: () => args.userId.value,
    timeoutMs: 5000,
    fail: vi.fn(),
  });
  const scope = effectScope();
  scopes.push(scope);
  const args = {
    subscribeSessionEvents: router.subscribeSessionEvents,
    activeSessionId: ref("session"),
    userId: ref("alice"),
    sessions: ref([{ sessionId: "session", isLocal: false }]),
    connected: ref(true),
    authFetch,
    notify: vi.fn(),
  };
  const tasks = scope.run(() => useBackgroundTasks(args));
  router.ready(socket);
  const send = (type, payload, sequence = 0, subscriptionId = 1) =>
    router.route(
      socket,
      parseAgentTransportFrame(
        type === TASK_HANDOFF
          ? {
              event: type,
              channelSessionId: "session",
              data: { sessionId: "session", task: payload },
            }
          : {
              event: "session.event",
              data: { sessionId: "session", subscriptionId, sequence, type, payload },
            },
      ),
    );
  return { ...args, tasks, send, socket, router };
}

const running = {
  userId: "alice",
  sessionId: "session",
  toolName: "execute_script",
  toolCallId: "call",
  dialogProcessId: "d",
  taskId: "task",
  turnScopeId: "original-turn",
  revision: 1,
  status: "running",
  settledAt: null,
};
const succeeded = { ...running, revision: 2, status: "succeeded", settledAt: 100 };

describe("background task state synchronization", () => {
  it("accepts newer activity at the same revision and ignores late activity", () => {
    const f = fixture();
    f.send(E.SNAPSHOT, { tasks: [{ ...running, title: "Compile", activityRevision: 100 }] });
    f.send(E.UPSERT, { ...running, activityRevision: 102, latestOutput: "ready" }, 1);
    f.send(E.UPSERT, { ...running, activityRevision: 101, latestOutput: "stale" }, 2);
    expect(f.tasks.list("session")[0]).toMatchObject({
      title: "Compile",
      activityRevision: 102,
      latestOutput: "ready",
    });
    f.send(E.UPSERT, succeeded, 3);
    f.send(E.UPSERT, { ...running, activityRevision: 103 }, 4);
    expect(f.tasks.list("session")[0].status).toBe("succeeded");
  });
  it("routes management actions through the selected authenticated session", async () => {
    const authFetch = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ task: running }) });
    const f = fixture(authFetch);
    f.send(E.SNAPSHOT, { tasks: [running] });
    for (const action of ["reconcile", "force_stop", "archive", "restore", "hide"]) {
      await f.tasks.detail(f.tasks.list("session")[0], action);
      expect(authFetch).toHaveBeenLastCalledWith(
        "/api/internal/session/alice/session/background-tasks/task/" + action,
        expect.objectContaining({ method: "POST", retryAdmission: false }),
        "alice",
      );
    }
  });
  it("recovers from admission throttling and shows the first handoff in both views", async () => {
    const f = fixture();
    f.send(E.ERROR, { status: 429 });
    vi.advanceTimersByTime(1000);
    f.send(E.SNAPSHOT, { tasks: [] }, 0, 2);
    vi.advanceTimersByTime(1800000);
    f.send(TASK_HANDOFF, running);
    expect(f.tasks.list("session")).toEqual([running]);
    expect(f.tasks.list("session", running.turnScopeId)).toEqual([running]);
    expect(f.socket.send).toHaveBeenCalledTimes(2);
    expect(f.authFetch).not.toHaveBeenCalled();
  });

  it("resnapshots on gaps and preserves concurrent handoffs", () => {
    const f = fixture();
    f.send(E.SNAPSHOT, { tasks: [] }, 10);
    f.send(E.UPSERT, succeeded, 12);
    expect(f.socket.send).toHaveBeenCalledTimes(2);
    f.send(TASK_HANDOFF, running);
    f.send(E.SNAPSHOT, { tasks: [] }, 12, 2);
    f.send(E.UPSERT, { ...running, taskId: "second", turnScopeId: "other" }, 13, 2);
    expect(f.tasks.list("session", running.turnScopeId)).toEqual([running]);
    expect(f.tasks.list("session")).toHaveLength(2);
    f.send(E.REMOVE, running, 14, 2);
    f.send(TASK_HANDOFF, running);
    expect(f.tasks.list("session", running.turnScopeId)).toEqual([]);
  });

  it("subscribes on remote activation without a mount callback and releases on switch", async () => {
    const f = fixture();
    f.send(E.SNAPSHOT, { tasks: [succeeded] });
    await vi.waitFor(() => expect(f.tasks.list("session")).toEqual([succeeded]));
    expect(f.tasks.list("session", running.turnScopeId)).toEqual([succeeded]);
    f.userId.value = "bob";
    f.send(TASK_HANDOFF, running);
    f.send(E.UPSERT, succeeded, 1);
    expect(f.tasks.list("session")).toEqual([]);
    f.activeSessionId.value = "new-local";
    expect(JSON.parse(f.socket.send.mock.lastCall[0]).sessionId).toBe("");
  });

  it("shares source-turn state, rejects older replay and refreshes late artifacts", async () => {
    const f = fixture();
    const changed = vi.fn();
    const unsubscribe = subscribeSessionArtifactChanges(changed);
    try {
      f.send(E.SNAPSHOT, { tasks: [running] });
      await vi.waitFor(() => expect(f.tasks.list("session")).toHaveLength(1));
      f.send(E.UPSERT, succeeded, 1);
      f.send(E.UPSERT, running, 2);
      f.send(TASK_HANDOFF, running);
      await vi.waitFor(() => expect(f.tasks.list("session")[0].revision).toBe(2));
      expect(f.tasks.list("session", "original-turn")[0]).toEqual(succeeded);
      expect(f.tasks.list("session", "next-turn")).toEqual([]);
      expect(changed).toHaveBeenCalledExactlyOnceWith("session");
    } finally {
      unsubscribe();
    }
  });

  it("reconnects with an authoritative snapshot and uses authenticated detail and termination", async () => {
    const authFetch = vi
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ task: succeeded }) });
    const f = fixture(authFetch);
    f.send(E.SNAPSHOT, { tasks: [running] });
    await vi.waitFor(() => expect(f.tasks.list("session")).toHaveLength(1));
    f.router.closed(f.socket);
    f.router.ready(f.socket);
    f.send(E.SNAPSHOT, { tasks: [succeeded] }, 1, 2);
    await vi.waitFor(() => expect(f.tasks.list("session")[0].status).toBe("succeeded"));
    const selected = f.tasks.list("session")[0];
    expect(await f.tasks.detail(selected)).toEqual(succeeded);
    expect(await f.tasks.detail(selected, true)).toEqual(succeeded);
    expect(authFetch).toHaveBeenLastCalledWith(
      "/api/internal/session/alice/session/background-tasks/task/terminate",
      expect.objectContaining({ method: "POST", retryAdmission: false }),
      "alice",
    );
    f.connected.value = false;
    expect(f.tasks.list("session")).toEqual([]);
    await expect(f.tasks.detail(selected)).rejects.toThrow("expired");
  });
});

it("uses server descriptions even without conversation history", () => {
  const scope = effectScope();
  scopes.push(scope);
  const task = {
    sessionId: "session",
    userId: "alice",
    turnScopeId: "turn",
    toolCallId: "call",
    toolName: "execute_script",
  };
  const entry = {
    tool: "execute_script",
    toolCallId: "call",
    call: {},
    args: { command: "npm run test" },
  };
  const sessions = ref([
    {
      sessionId: "session",
      isLocal: false,
      messages: [{ turnScopeId: "turn", toolTimeline: [entry] }],
    },
  ]);
  const directory = scope.run(() =>
    useBackgroundTasks({
      sessions,
      activeSessionId: ref("session"),
      userId: ref("alice"),
      connected: ref(true),
      subscribeSessionEvents: () => () => {},
    }),
  );
  task.title = "npm run test";
  expect(directory.describe(task)).toBe("npm run test");
  expect(directory.describe({ ...task, userId: "bob" })).toBe("");
  expect(directory.describe({ ...task, title: "" })).toBe("");
  expect(directory.describe({ ...task, sessionId: "other" })).toBe("");
  sessions.value[0].messages = [];
  expect(directory.describe(task)).toBe("npm run test");
});
