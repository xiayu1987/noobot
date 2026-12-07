/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { effectScope, ref } from "vue";
import { SESSION_ERROR_CODE } from "@noobot/session-protocol";
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";

const getSessionThinkingDetailApi = vi.fn();
vi.mock("../../../../../../src/infrastructure/api/chat/chatApi.js", () => ({
  getSessionThinkingDetailApi: (...args) => getSessionThinkingDetailApi(...args),
}));
const { configureAuthenticatedFetcher } =
  await import("../../../../../../src/infrastructure/http/authenticatedHttpService.js");
const { createSessionDetailRequests } =
  await import("../../../../../../src/modules/session/model/list/sessionDetailRequests.js");
const { loadThinkingDetail } =
  await import("../../../../../../src/modules/chat/model/thinkingDetailRequest.js");

function response(payload, { status = 200 } = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}
function createRequests() {
  const scope = effectScope();
  onTestFinished(() => scope.stop());
  const params = {
    sessions: ref([]),
    activeSessionId: ref(""),
    userId: ref("admin"),
    authFetch: vi.fn(),
    resolveReconcileTurnScopeIds: () => [],
  };
  return scope.run(() => createSessionDetailRequests(params));
}
describe("session thinking detail requests", () => {
  beforeEach(() => {
    configureAuthenticatedFetcher(vi.fn());
  });
  afterEach(() => {
    getSessionThinkingDetailApi.mockReset();
    vi.restoreAllMocks();
  });

  it("propagates missing detail and permits an explicit new request", async () => {
    const detailPayload = {
      ok: true,
      exists: true,
      sessionId: "session-eventual-detail",
      dialogProcessId: "dp-eventual-detail",
      turnScopeId: "client-turn:eventual-detail",
      generation: 3,
      thinkingDetailCount: 1,
      messageCount: 1,
      lifecycle: null,
      activityTimeline: [],
      nextCursor: null,
      messages: [
        {
          role: "assistant",
          sessionId: "session-eventual-detail",
          turnScopeId: "client-turn:eventual-detail",
          dialogProcessId: "dp-eventual-detail",
          presentationMessageId: "presentation-eventual-detail",
          modelMessageId: "model-eventual-detail",
          messageUid: "message-eventual-detail",
          thinkingContentTimeline: [
            {
              contentId: "message:interjection-uid-command-1",
              contentKind: "user_interjection",
              sourceMessageUid: "interjection-uid-command-1",
              text: "continue with the accepted correction",
              sequence: 1,
            },
          ],
        },
      ],
    };
    getSessionThinkingDetailApi
      .mockResolvedValueOnce(response({ ok: true, exists: false }))
      .mockResolvedValueOnce(response(detailPayload));
    const { fetchThinkingDetail } = createRequests();
    const request = {
      sessionId: "session-eventual-detail",
      messageItem: {
        sessionId: "session-eventual-detail",
        turnScopeId: "client-turn:eventual-detail",
        dialogProcessId: "dp-eventual-detail",
      },
      fetchThinkingDetail: (selection) => fetchThinkingDetail({ userId: "admin", ...selection }),
    };
    await expect(loadThinkingDetail(request)).rejects.toMatchObject({ code: "not_found" });
    expect(getSessionThinkingDetailApi).toHaveBeenCalledTimes(1);
    const detail = await loadThinkingDetail(request);
    expect(getSessionThinkingDetailApi).toHaveBeenCalledTimes(2);
    expect(getSessionThinkingDetailApi.mock.calls[0][0]).toEqual({
      userId: "admin",
      sessionId: "session-eventual-detail",
      dialogProcessId: "dp-eventual-detail",
      turnScopeId: "client-turn:eventual-detail",
      cursor: null,
      limit: QUANTITY_THRESHOLDS.sessionStorage.messageReadPageSize,
    });
    expect(detail).toMatchObject({
      exists: true,
      sessionId: detailPayload.sessionId,
      messageItem: {
        thinkingDetailCount: 1,
        thinkingDetailGeneration: 3,
        thinkingContentTimeline: detailPayload.messages[0].thinkingContentTimeline,
      },
      page: {
        generation: 3,
        thinkingDetailCount: 1,
        messageCount: 1,
        presentationMessageId: "presentation-eventual-detail",
        after: 0,
        count: 1,
        nextCursor: null,
      },
    });
  });
  it("passes the server failure envelope through unchanged", async () => {
    getSessionThinkingDetailApi.mockResolvedValue(
      response({ ok: false, error: "denied" }, { status: 503 }),
    );
    const { fetchThinkingDetail } = createRequests();
    await expect(
      fetchThinkingDetail({
        userId: "admin",
        sessionId: "s1",
        turnScopeId: "t1",
        dialogProcessId: "dp-1",
      }),
    ).rejects.toMatchObject({ code: "http", status: 503, message: "denied" });
  });
  it("keeps the missing-detail code from the thinking detail service", async () => {
    getSessionThinkingDetailApi.mockResolvedValue(response({ ok: true, exists: false }));
    const { fetchThinkingDetail } = createRequests();
    await expect(
      fetchThinkingDetail({
        userId: "admin",
        sessionId: "s1",
        turnScopeId: "t1",
        dialogProcessId: "dp-1",
      }),
    ).rejects.toMatchObject({ code: "not_found", message: "thinking detail not found" });
  });
  it("rejects messages without the complete protocol Turn lookup key", async () => {
    const { fetchThinkingDetail } = createRequests();
    for (const messageItem of [
      { sessionId: "s1", turnScopeId: "t1" },
      { sessionId: "s1", dialogProcessId: "dp-1" },
      { sessionId: "s1", turnScopeId: "t1", dialogProcessId: " dp-1 " },
    ]) {
      await expect(
        loadThinkingDetail({ sessionId: "s1", messageItem, fetchThinkingDetail }),
      ).rejects.toMatchObject({ code: SESSION_ERROR_CODE.TURN_LOOKUP_KEY_INVALID });
    }
    expect(getSessionThinkingDetailApi).not.toHaveBeenCalled();
  });
});
