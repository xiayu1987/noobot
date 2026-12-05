/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { createSessionMutationApplicator } from "../../../../../../src/modules/session/model/list/sessionMutationApply.js";
import { createSessionDisplayApplicator } from "../../../../../../src/modules/session/model/list/sessionDisplayApply.js";
import { createSessionDetailRequests } from "../../../../../../src/modules/session/model/list/sessionDetailRequests.js";
import {
  availableDetailDocument,
  messageDeleteResponse,
} from "../../../../helpers/sessionDetailFixture.js";

const readStart = vi.hoisted(() => vi.fn());
vi.mock("../../../../../../src/infrastructure/api/chat/chatApi.js", () => ({
  getSessionDetailStartApi: (...args) => readStart(...args),
  releaseSessionDisplayPageApi: async () => ({ released: true }),
}));

const message = (uid) => ({
  messageUid: uid,
  userMessageId: uid,
  role: "user",
  content: uid,
  turnScopeId: `turn:${uid}`,
  dialogProcessId: `dialog:${uid}`,
  attachments: [],
});
function window(messages, generation = 9, aggregateVersion = 1, sessionId = "s1") {
  const start = availableDetailDocument({
    sessionId,
    title: "title",
    aggregateVersion,
    generation,
    messages,
    turnTimings: [],
  }).sessions[0];
  return {
    start: {
      ...start,
      snapshotCursor: `snapshot:${generation}`,
      nextCursor: null,
      replayPresentations: [],
    },
    messages: start.messages,
    page: { nextCursor: null },
    newerPage: null,
  };
}
function response(generation = 10) {
  return {
    ...messageDeleteResponse({
      commandId: "delete-1",
      sessionId: "s1",
      aggregateVersion: 2,
      deletedCount: 2,
      anchorIndex: 2,
      deletedTurnScopeIds: ["gone"],
      deduplicated: false,
    }),
    generation,
  };
}
function fixture(generation = 9) {
  const sessions = ref([
    { sessionId: "s1", aggregateVersion: 1, knownGeneration: null, messages: [] },
  ]);
  const onApplied = vi.fn();
  const detail = createSessionDisplayApplicator({
    chatStore: { applyTurnTimingSnapshot: vi.fn() },
    makeViewMessage: (row) => ({ ...row }),
  });
  const applySessionDetail = vi.fn(detail.applySessionDetail);
  applySessionDetail(sessions.value[0], window([message("before")], generation));
  applySessionDetail.mockClear();
  const fetchSessionDetail = vi.fn();
  readStart.mockImplementation(async () => ({
    page: (await fetchSessionDetail()).start,
    serverNow: "2026-01-01T00:00:00.000Z",
  }));
  const requests = createSessionDetailRequests({
    sessions,
    userId: ref("admin"),
    activeSessionId: ref("s1"),
    authFetch: vi.fn(),
    resolveReconcileTurnScopeIds: () => [],
    applySessionDetail,
    onSessionDetailApplied: onApplied,
    onSessionDetailEffectFailure: vi.fn(),
    onRetirementFailure: vi.fn(),
  });
  return {
    sessions,
    applySessionDetail,
    fetchSessionDetail,
    onApplied,
    applySessionMutation: createSessionMutationApplicator({
      sessions,
      fetchSessionDetail: requests.fetchSessionDetail,
    }),
  };
}
describe("session display mutation synchronization", () => {
  it("publishes bounded rows, authoritative counts and snapshot generation together", async () => {
    const f = fixture();
    const refreshed = window([message("remaining")], 10, 2);
    refreshed.start.stats.messageCount = 200;
    f.fetchSessionDetail.mockResolvedValue(refreshed);
    expect(await f.applySessionMutation(response())).toBe(true);
    expect(f.sessions.value[0]).toMatchObject({
      knownGeneration: 10,
      messageCount: 200,
      displaySnapshot: { generation: 10 },
      messages: [{ messageUid: "remaining" }],
    });
    expect(f.onApplied.mock.calls[0][0].sessionItem.messageCount).toBe(200);
    expect(f.fetchSessionDetail).toHaveBeenCalledTimes(1);
  });
  it("keeps applied rows on a failed refresh and permits explicit retry", async () => {
    const f = fixture();
    f.fetchSessionDetail
      .mockRejectedValueOnce(new Error("refresh unavailable"))
      .mockResolvedValueOnce(window([], 10, 2));
    await expect(f.applySessionMutation(response())).rejects.toThrow("refresh unavailable");
    expect(f.sessions.value[0]).toMatchObject({
      knownGeneration: 10,
      displaySnapshot: { generation: 9 },
      messages: [{ messageUid: "before" }],
      messageCount: 1,
    });
    expect(f.applySessionDetail).not.toHaveBeenCalled();
    expect(await f.applySessionMutation(response())).toBe(true);
    expect(f.sessions.value[0].messages).toEqual([]);
  });
  it("does not replay old effects over later edits", async () => {
    const f = fixture(12);
    const before = JSON.stringify(f.sessions.value);
    expect(await f.applySessionMutation({ ...response(12), deduplicated: true })).toBe(true);
    expect(JSON.stringify(f.sessions.value)).toBe(before);
    expect(f.fetchSessionDetail).not.toHaveBeenCalled();
  });
  it("requires synchronization when a known aggregate version has advanced", async () => {
    const f = fixture(12);
    f.sessions.value[0].aggregateVersion = 5;
    f.fetchSessionDetail
      .mockRejectedValueOnce(new Error("failed"))
      .mockResolvedValueOnce(window([], 13, 5));
    await expect(f.applySessionMutation({ ...response(12), deduplicated: true })).rejects.toThrow(
      "failed",
    );
    expect(await f.applySessionMutation({ ...response(12), deduplicated: true })).toBe(true);
    expect(f.sessions.value[0].displaySnapshot.aggregateVersion).toBe(5);
  });
  it("synchronizes a generation gap from the authoritative window", async () => {
    const f = fixture(7);
    f.fetchSessionDetail.mockResolvedValue(window([message("later")], 11, 2));
    expect(await f.applySessionMutation({ ...response(11), deduplicated: true })).toBe(true);
    expect(f.sessions.value[0].messages[0].messageUid).toBe("later");
  });
  it.each(["removed", "recreated"])(
    "does not apply a pending response to a target that was %s",
    async (change) => {
      const f = fixture(7);
      const pending = Promise.withResolvers();
      f.fetchSessionDetail.mockReturnValue(pending.promise);
      const apply = f.applySessionMutation(response());
      f.sessions.value = change === "removed" ? [] : [{ ...f.sessions.value[0] }];
      pending.resolve(window([], 10, 2));
      expect(await apply).toBe(false);
      expect(f.applySessionDetail).not.toHaveBeenCalled();
    },
  );
  it("does not overwrite a newer projection with a late response", async () => {
    const f = fixture(7);
    const pending = Promise.withResolvers();
    f.fetchSessionDetail.mockReturnValue(pending.promise);
    const apply = f.applySessionMutation(response());
    f.applySessionDetail(f.sessions.value[0], window([message("latest")], 12, 2));
    pending.resolve(window([message("late")], 10, 2));
    expect(await apply).toBe(true);
    expect(f.sessions.value[0].messages[0].messageUid).toBe("latest");
  });
  it("does not acknowledge a superseded or stale result", async () => {
    const f = fixture(7);
    f.fetchSessionDetail.mockResolvedValueOnce(window([], 9)).mockResolvedValueOnce(window([], 8));
    expect(await f.applySessionMutation(response())).toBe(false);
    expect(await f.applySessionMutation(response())).toBe(false);
  });
  it("rejects an unreadable result without presenting it as an empty history", async () => {
    const f = fixture(7);
    f.fetchSessionDetail.mockRejectedValue(new Error("SESSION_STORAGE_CORRUPT"));
    await expect(f.applySessionMutation(response())).rejects.toThrow("SESSION_STORAGE_CORRUPT");
    expect(f.sessions.value[0].messages[0].messageUid).toBe("before");
    expect(f.onApplied).not.toHaveBeenCalled();
  });
  it("rejects synchronization from a different session", async () => {
    const f = fixture(7);
    f.fetchSessionDetail.mockResolvedValue(window([], 10, 2, "other"));
    await expect(f.applySessionMutation(response())).rejects.toThrow(
      "Display session identity mismatch",
    );
    expect(f.applySessionDetail).not.toHaveBeenCalled();
  });
});
