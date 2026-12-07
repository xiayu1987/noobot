/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { isSessionDisplaySnapshotCurrent } from "@noobot/session-protocol/session-detail";
import { createSessionDetailRequests } from "../../../../../../src/modules/session/model/list/sessionDetailRequests.js";

const api = vi.hoisted(() => ({
  start: vi.fn(),
  release: vi.fn(),
  page: vi.fn(),
  content: vi.fn(),
}));
vi.mock("../../../../../../src/infrastructure/api/chat/chatApi.js", () => ({
  getSessionDetailStartApi: (...args) => api.start(...args),
  releaseSessionDisplayPageApi: (...args) => api.release(...args),
  getSessionDisplayPageApi: (...args) => api.page(...args),
  getSessionMessageContentPageApi: (...args) => api.content(...args),
}));

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function response(version = 2, generation = 10, cursor = "retained") {
  return {
    serverNow: new Date().toISOString(),
    page: {
      sessionId: "s1",
      aggregateVersion: version,
      generation,
      snapshotCursor: `snapshot:${cursor}`,
      nextCursor: cursor,
      messages: [],
      replayPresentations: [],
    },
  };
}
function fixture() {
  const sessions = ref([{ sessionId: "s1", aggregateVersion: 2, knownGeneration: 10 }]);
  const userId = ref("admin");
  const activeSessionId = ref("s1");
  const navigationTurnScopeId = ref("turn-a");
  const reconcile = vi.fn(() => []);
  const applySessionDetail = vi.fn(
    (target, { start }) => !target.isUnavailable && isSessionDisplaySnapshotCurrent(start, target),
  );
  const onSessionDetailApplied = vi.fn();
  const onSessionDetailEffectFailure = vi.fn();
  const requests = createSessionDetailRequests({
    sessions,
    userId,
    activeSessionId,
    applySessionDetail,
    onSessionDetailApplied,
    onSessionDetailEffectFailure,
    onRetirementFailure: vi.fn(),
    authFetch: vi.fn(),
    resolveReconcileTurnScopeIds: reconcile,
    resolveNavigationTurnScopeId: () => navigationTurnScopeId.value,
  });
  return {
    sessions,
    userId,
    activeSessionId,
    navigationTurnScopeId,
    reconcile,
    applySessionDetail,
    onSessionDetailApplied,
    onSessionDetailEffectFailure,
    ...requests,
  };
}
const createRouteTarget = ({ sessionId, aggregateVersion, generation }) => ({
  sessionId,
  aggregateVersion,
  knownGeneration: generation,
});
async function startRequest(requests) {
  const promise = requests.fetchSessionDetail("s1");
  await Promise.resolve();
  return { promise };
}

describe("session display requests", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    api.release.mockResolvedValue({ released: true });
  });

  it("shares a pending read only for the same owner, observed version and reconciliation", async () => {
    const f = fixture();
    const pending = deferred();
    api.start.mockReturnValue(pending.promise);
    const { promise: first } = await startRequest(f);
    const joined = f.fetchSessionDetail("s1");
    expect(api.start).toHaveBeenCalledTimes(1);
    pending.resolve(response());
    const [left, right] = await Promise.all([first, joined]);
    expect(left).toBe(right);
    expect(api.content).not.toHaveBeenCalled();
  });

  it("does not join a pre-completion read at the same aggregate version and generation", async () => {
    const f = fixture();
    const old = deferred();
    const fresh = deferred();
    api.start.mockReturnValueOnce(old.promise).mockReturnValueOnce(fresh.promise);
    const { promise: before } = await startRequest(f);
    const after = f.fetchSessionDetail("s1", "completion-1");
    const joined = f.fetchSessionDetail("s1", "completion-1");
    fresh.resolve(response(2, 10, "fresh"));
    expect(await after).toBe(await joined);
    old.resolve(response(2, 10, "stale"));
    await expect(before).resolves.toBeNull();
    expect(api.start).toHaveBeenCalledTimes(2);
    expect(f.applySessionDetail).toHaveBeenCalledOnce();
    await f.disposeSessionDisplay();
  });

  it("keeps the first-page failure until a replacement is admitted", async () => {
    const f = fixture();
    const failure = new Error("first page failed");
    api.start.mockRejectedValueOnce(failure).mockResolvedValueOnce(response());
    const first = f.fetchSessionDetail("s1");
    expect(f.isStarting("s1")).toBe(true);
    await expect(first).rejects.toBe(failure);
    expect(f.isStarting("s1")).toBe(false);
    expect(f.getStartFailure("s1")).toBe(failure);
    const retry = f.fetchSessionDetail("s1");
    expect(f.getStartFailure("s1")).toBe(failure);
    await retry;
    expect(f.getStartFailure("s1")).toBeNull();
  });

  it.each(["account", "session"])(
    "isolates late first-page failures after a %s switch",
    async (kind) => {
      const f = fixture();
      const old = Promise.withResolvers();
      const next = Promise.withResolvers();
      api.start.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
      const { promise } = await startRequest(f);
      const originalFailure = new Error("old request failed");
      const oldSettled = expect(promise).rejects.toBe(originalFailure);
      const currentId = kind === "account" ? "s1" : "s2";
      if (kind === "account") f.userId.value = "other";
      else {
        f.sessions.value.push({ sessionId: currentId, aggregateVersion: 2, knownGeneration: 10 });
        f.activeSessionId.value = currentId;
      }
      const current = f.fetchSessionDetail(currentId);
      old.reject(originalFailure);
      await oldSettled;
      expect(f.isStarting(currentId)).toBe(true);
      expect(f.getStartFailure("s1")).toBeNull();
      const currentResponse = response();
      currentResponse.page.sessionId = currentId;
      next.resolve(currentResponse);
      await expect(current).resolves.not.toBeNull();
      expect(f.isStarting(currentId)).toBe(false);
    },
  );

  it.each(["success", "failure"])(
    "does not publish an old target's %s after changing the route turn before starting another read",
    async (outcome) => {
      const f = fixture();
      const old = Promise.withResolvers();
      api.start.mockReturnValueOnce(old.promise);
      const { promise } = await startRequest(f);
      f.navigationTurnScopeId.value = "turn-b";
      if (outcome === "failure") {
        const error = new Error("old turn failed");
        old.reject(error);
        await expect(promise).rejects.toBe(error);
      } else {
        old.resolve(response());
        await expect(promise).resolves.toBeNull();
        expect(api.release).toHaveBeenCalledTimes(1);
      }
      expect(f.getStartFailure("s1")).toBeNull();
      expect(f.displayWindow.getCurrent()).toBeNull();
      expect(f.applySessionDetail).not.toHaveBeenCalled();
    },
  );

  it.each(["aggregateVersion", "knownGeneration"])(
    "isolates an old request after %s advances",
    async (field) => {
      const f = fixture();
      const old = deferred();
      const next = deferred();
      api.start.mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
      const { promise: first } = await startRequest(f);
      f.sessions.value[0][field] += 1;
      const { promise: second } = await startRequest(f);
      old.resolve(response());
      expect(await first).toBeNull();
      const joined = f.fetchSessionDetail("s1");
      expect(api.start).toHaveBeenCalledTimes(2);
      next.resolve(
        response(f.sessions.value[0].aggregateVersion, f.sessions.value[0].knownGeneration, "new"),
      );
      const [left, right] = await Promise.all([second, joined]);
      expect(left).toBe(right);
      expect(api.release).toHaveBeenCalledExactlyOnceWith(
        { userId: "admin", request: { sessionId: "s1", cursor: "snapshot:retained" } },
        expect.anything(),
      );
    },
  );

  it.each(["removed", "recreated", "advanced", "unavailable"])(
    "retires a response whose target was %s",
    async (change) => {
      const f = fixture();
      const pending = deferred();
      api.start.mockReturnValue(pending.promise);
      const { promise } = await startRequest(f);
      if (change === "removed") f.sessions.value = [];
      if (change === "recreated") f.sessions.value = [{ ...f.sessions.value[0] }];
      if (change === "advanced") f.sessions.value[0].knownGeneration += 1;
      if (change === "unavailable") f.sessions.value[0].isUnavailable = true;
      pending.resolve(response());
      expect(await promise).toBeNull();
      expect(f.displayWindow.getCurrent()).toBeNull();
      expect(api.release).toHaveBeenCalledTimes(1);
    },
  );

  it("retires an in-flight read when switching to a local session", async () => {
    const f = fixture();
    const pending = deferred();
    api.start.mockReturnValue(pending.promise);
    const { promise } = await startRequest(f);
    f.activeSessionId.value = "local";
    expect(f.displayWindow.getCurrent()).toBeNull();
    pending.resolve(response());
    expect(await promise).toBeNull();
    expect(f.displayWindow.getCurrent()).toBeNull();
    expect(api.release).toHaveBeenCalledTimes(1);
  });

  it("rejects a late snapshot after an account switch and releases it for its original account", async () => {
    const f = fixture();
    const old = deferred();
    api.start.mockReturnValueOnce(old.promise);
    const { promise } = await startRequest(f);
    f.userId.value = "other";
    old.resolve(response());
    expect(await promise).toBeNull();
    expect(f.displayWindow.getCurrent()).toBeNull();
    expect(api.release).toHaveBeenCalledExactlyOnceWith(
      { userId: "admin", request: { sessionId: "s1", cursor: "snapshot:retained" } },
      expect.anything(),
    );
  });

  it("refreshes an already loaded window instead of caching full-history facts", async () => {
    const f = fixture();
    api.start.mockResolvedValue(response());
    await f.fetchSessionDetail("s1");
    await f.fetchSessionDetail("s1");
    expect(api.start).toHaveBeenCalledTimes(2);
    expect(api.release).toHaveBeenCalledTimes(1);
  });

  it("permits an explicit route absent from the list and isolates reconciliation changes", async () => {
    const f = fixture();
    f.sessions.value = [];
    const old = deferred();
    api.start.mockReturnValueOnce(old.promise).mockResolvedValueOnce(response());
    const promise = f.fetchRoutedSessionDetail("s1", createRouteTarget);
    await Promise.resolve();
    f.reconcile.mockReturnValue(["turn"]);
    const current = await f.fetchRoutedSessionDetail("s1", createRouteTarget);
    old.resolve(response());
    expect(await promise).toBeNull();
    expect(current.start.sessionId).toBe("s1");
    expect(f.sessions.value[0].sessionId).toBe("s1");
    expect(api.start.mock.calls[1][0].request.reconcileTurnScopeIds).toEqual(["turn"]);
  });

  it.each(["throw", "reject"])(
    "reports post-commit effect failure without rejecting the snapshot: %s",
    async (mode) => {
      const f = fixture();
      const error = new Error("extension hydration failed");
      if (mode === "throw")
        f.onSessionDetailApplied.mockImplementationOnce(() => {
          throw error;
        });
      else f.onSessionDetailApplied.mockRejectedValueOnce(error);
      api.start.mockResolvedValue(response());
      const committed = await f.fetchSessionDetail("s1");
      expect(committed).not.toBeNull();
      expect(f.displayWindow.getCurrent()).toBe(committed);
      expect(f.getStartFailure("s1")).toBeNull();
      expect(f.onSessionDetailEffectFailure).toHaveBeenCalledExactlyOnceWith(error);
      expect(api.release).not.toHaveBeenCalled();
    },
  );

  it.each(["rejected", "failed"])(
    "keeps the applied body, resources and continuation when an explicit route is %s",
    async (outcome) => {
      const f = fixture();
      const initial = response();
      const bytes = new Uint8Array(new TextEncoder().encode(JSON.stringify("current body")));
      const row = { role: "user", messageUid: "current", contentBytes: bytes.length };
      initial.page.messages.push(row);
      const candidate = response(2, 10, "route");
      candidate.page.sessionId = "s2";
      api.start.mockResolvedValueOnce(initial).mockResolvedValueOnce(candidate);
      const current = await f.fetchSessionDetail("s1");
      if (outcome === "failed") {
        f.applySessionDetail.mockImplementationOnce(() => {
          throw new Error("projection failed");
        });
      } else f.applySessionDetail.mockReturnValueOnce(false);
      const route = f.fetchRoutedSessionDetail("s2", createRouteTarget);
      if (outcome === "failed") await expect(route).rejects.toThrow("projection failed");
      else await expect(route).resolves.toBeNull();
      expect(f.activeSessionId.value).toBe("s1");
      expect(f.sessions.value.map(({ sessionId }) => sessionId)).toEqual(["s1"]);
      expect(f.displayWindow.getCurrent()).toBe(current);
      expect(api.release.mock.calls.map(([input]) => input.request.cursor)).toEqual([
        "snapshot:route",
      ]);
      api.content.mockResolvedValue({ bytes, nextByteOffset: bytes.length, hasMore: false });
      api.page.mockResolvedValue({
        ...initial,
        page: { ...initial.page, messages: [], nextCursor: null },
      });
      await expect(f.displayWindow.readMessageContent(row)).resolves.toBe("current body");
      await expect(
        f.displayWindow.readResources(current, ({ snapshotCursor }) => snapshotCursor),
      ).resolves.toBe("snapshot:retained");
      await expect(f.displayWindow.loadOlder()).resolves.toBe(current);
    },
  );
});
