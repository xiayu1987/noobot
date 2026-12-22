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

function stream() {
  let controller;
  const body = new ReadableStream({
    start(value) {
      controller = value;
    },
  });
  return {
    response: { ok: true, body },
    send(data) {
      controller.enqueue(new TextEncoder().encode(`${JSON.stringify(data)}\n`));
    },
    close() {
      controller.close();
    },
  };
}

function fixture(authFetch) {
  const scope = effectScope();
  scopes.push(scope);
  const args = {
    activeSessionId: ref("session"),
    userId: ref("alice"),
    sessions: ref([{ sessionId: "session", isLocal: false }]),
    connected: ref(true),
    authFetch,
    notify: vi.fn(),
  };
  return { ...args, tasks: scope.run(() => useBackgroundTasks(args)) };
}

const running = {
  taskId: "task",
  turnScopeId: "original-turn",
  revision: 1,
  status: "running",
  settledAt: null,
};
const succeeded = { ...running, revision: 2, status: "succeeded", settledAt: 100 };

describe("background task state synchronization", () => {
  it("subscribes on remote activation without a mount callback and releases on switch", async () => {
    const live = stream();
    const fetch = vi.fn(async () => live.response);
    const f = fixture(fetch);
    expect(fetch).toHaveBeenCalledTimes(1);
    live.send({ tasks: [succeeded] });
    await vi.waitFor(() => expect(f.tasks.list("session")).toEqual([succeeded]));
    expect(f.tasks.list("session", running.turnScopeId)).toEqual([succeeded]);
    f.activeSessionId.value = "new-local";
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    expect(f.tasks.list("session")).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("shares source-turn state, rejects older replay and refreshes late artifacts", async () => {
    const live = stream();
    const f = fixture(vi.fn(async () => live.response));
    const changed = vi.fn();
    const unsubscribe = subscribeSessionArtifactChanges(changed);
    try {
      live.send({ tasks: [running] });
      await vi.waitFor(() => expect(f.tasks.list("session")).toHaveLength(1));
      live.send({ task: succeeded });
      live.send({ task: running });
      await vi.waitFor(() => expect(f.tasks.list("session")[0].revision).toBe(2));
      expect(f.tasks.list("session", "original-turn")[0]).toEqual(succeeded);
      expect(f.tasks.list("session", "next-turn")).toEqual([]);
      expect(changed).toHaveBeenCalledExactlyOnceWith("session");
    } finally {
      unsubscribe();
    }
  });

  it("reconnects with an authoritative snapshot and uses authenticated detail and termination", async () => {
    vi.useFakeTimers();
    const first = stream();
    const second = stream();
    const authFetch = vi
      .fn()
      .mockResolvedValueOnce(first.response)
      .mockResolvedValueOnce(second.response)
      .mockResolvedValue({ ok: true, json: async () => ({ task: succeeded }) });
    const f = fixture(authFetch);
    first.send({ tasks: [running] });
    await vi.waitFor(() => expect(f.tasks.list("session")).toHaveLength(1));
    first.close();
    await vi.waitFor(() => expect(f.notify).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(1000);
    second.send({ tasks: [succeeded] });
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
