/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { ref } from "vue";
import { describe, expect, it, vi } from "vitest";
import { useReconnect } from "../../../../../../src/modules/chat/composables/connectivity/useReconnect.js";
import { mountComposable } from "../../../../fixtures/mountComposable.js";

describe("useReconnect", () => {
  it("deduplicates reconnect calls while promise is pending", async () => {
    const connected = ref(true);
    const hasActiveSession = vi.fn(() => true);
    let resolveReconnect;
    const handleReconnect = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveReconnect = resolve;
        }),
    );

    const { result, unmount } = mountComposable(() =>
      useReconnect({
        connected,
        activeSession: ref({ sessionId: "session-1" }),
        hasActiveSession,
        handleReconnect,
      }),
    );
    const { reconnectActiveSession, reconnecting } = result;

    expect(reconnecting.value).toBe(false);
    const p1 = reconnectActiveSession();
    const p2 = reconnectActiveSession();
    expect(reconnecting.value).toBe(true);
    expect(handleReconnect).toHaveBeenCalledTimes(1);
    let secondCallSettled = false;
    void p2.then(() => {
      secondCallSettled = true;
    });
    await Promise.resolve();
    expect(secondCallSettled).toBe(false);
    resolveReconnect();
    await Promise.all([p1, p2]);
    expect(reconnecting.value).toBe(false);
    unmount();
  });

  it("clears the pending state and propagates replay failures", async () => {
    const failure = new Error("replay failed");
    const { result, unmount } = mountComposable(() =>
      useReconnect({
        connected: ref(true),
        activeSession: ref({ sessionId: "session-1" }),
        hasActiveSession: () => true,
        handleReconnect: () => Promise.reject(failure),
      }),
    );
    const pending = result.reconnectActiveSession();
    expect(result.reconnecting.value).toBe(true);
    await expect(pending).rejects.toBe(failure);
    expect(result.reconnecting.value).toBe(false);
    expect(result.reconnectFailed.value).toBe(true);
    unmount();
  });

  it("keeps failed recovery unavailable until a successful retry without blocking another session", async () => {
    const activeSession = ref({ sessionId: "session-1" });
    const failedSession = activeSession.value;
    const handleReconnect = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const { result, unmount } = mountComposable(() =>
      useReconnect({
        connected: ref(true),
        activeSession,
        hasActiveSession: () => true,
        handleReconnect,
      }),
    );

    await expect(result.reconnectActiveSession()).resolves.toBe(false);
    expect(result.reconnecting.value).toBe(false);
    expect(result.reconnectFailed.value).toBe(true);
    activeSession.value = { sessionId: "session-2" };
    expect(result.reconnectFailed.value).toBe(false);
    activeSession.value = failedSession;
    expect(result.reconnectFailed.value).toBe(true);
    await expect(result.reconnectActiveSession({ force: true })).resolves.toBe(true);
    expect(result.reconnectFailed.value).toBe(false);
    unmount();
  });

  it("force=true bypasses cooldown and reconnects again", async () => {
    const connected = ref(true);
    const hasActiveSession = vi.fn(() => true);
    const handleReconnect = vi.fn(async () => {});

    const { result, unmount } = mountComposable(() =>
      useReconnect({
        connected,
        activeSession: ref({ sessionId: "session-1" }),
        hasActiveSession,
        handleReconnect,
      }),
    );
    const { reconnectActiveSession } = result;

    await reconnectActiveSession();
    await reconnectActiveSession();
    await reconnectActiveSession({ force: true });

    expect(handleReconnect).toHaveBeenCalledTimes(2);
    unmount();
  });

  it("does not reconnect when there is no active session with a backend identity", async () => {
    const connected = ref(true);
    const hasActiveSession = vi.fn(() => false);
    const handleReconnect = vi.fn(async () => {});

    const { result, unmount } = mountComposable(() =>
      useReconnect({
        connected,
        activeSession: ref(null),
        hasActiveSession,
        handleReconnect,
      }),
    );
    const { reconnectActiveSession } = result;

    await expect(reconnectActiveSession({ force: true })).resolves.toBe(false);

    expect(hasActiveSession).toHaveBeenCalledTimes(1);
    expect(handleReconnect).not.toHaveBeenCalled();
    unmount();
  });
});
