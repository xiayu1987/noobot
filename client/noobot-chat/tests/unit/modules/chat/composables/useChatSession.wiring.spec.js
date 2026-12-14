/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { RoleEnum } from "../../../../../src/modules/chat/model/chatConstants.js";
import { createChatSession } from "./useChatSession.test-helpers.js";
import { jsonResponse } from "../../../helpers/jsonResponse.js";
import {
  availableDetailEntry,
  availableSummaryEntry,
  displayStartResponse,
  sessionsSummaryResponse,
} from "../../../helpers/sessionDetailFixture.js";

const SESSION_ID = "s-wiring";
const TURN_SCOPE_ID = "client-turn:wiring";
const DIALOG_PROCESS_ID = "dp-wiring";
const LIST_UPDATED_AT = "2026-07-15T10:01:00.000Z";

function createAuthFetch() {
  return vi.fn(async (url) => {
    if (String(url) === `/api/internal/connectors/u-1/sessions/${SESSION_ID}`) {
      return jsonResponse({ ok: true, connectors: [], selectedConnectorIds: [] });
    }
    if (String(url).startsWith("/api/internal/sessions/")) {
      return sessionsSummaryResponse({
        userId: "u-1",
        updatedAt: LIST_UPDATED_AT,
        sessions: [
          availableSummaryEntry({
            sessionId: SESSION_ID,
            title: SESSION_ID,
            aggregateVersion: 1,
            messageCount: 1,
            updatedAt: LIST_UPDATED_AT,
          }),
        ],
      });
    }
    if (String(url).startsWith(`/api/internal/session/u-1/${SESSION_ID}`)) {
      return displayStartResponse(
        availableDetailEntry({
          sessionId: SESSION_ID,
          title: SESSION_ID,
          aggregateVersion: 1,
          messages: [
            {
              messageUid: "wiring-user",
              userMessageId: "wiring-user",
              ts: "2026-01-01T00:00:00.000Z",
              role: RoleEnum.USER,
              content: "q",
              turnScopeId: TURN_SCOPE_ID,
              dialogProcessId: DIALOG_PROCESS_ID,
            },
          ],
          turnTimings: [
            {
              turnScopeId: TURN_SCOPE_ID,
              dialogProcessId: DIALOG_PROCESS_ID,
              thinkingFinishedAt: "2026-07-15T10:00:05.000Z",
            },
          ],
        }),
      );
    }
    return jsonResponse({ ok: true });
  });
}

describe("useChatSession production wiring", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it("loads session detail through the assembled chat list and store", async () => {
    const authFetch = createAuthFetch();
    const notify = vi.fn();
    const chatSession = createChatSession({ authFetch, notify });

    await expect(
      chatSession.fetchSessions(SESSION_ID, { forceCurrentSessionRerender: true }),
    ).resolves.toBe(true);

    expect(notify).not.toHaveBeenCalledWith(expect.objectContaining({ type: "error" }));
    expect(authFetch).toHaveBeenCalledWith(
      `/api/internal/session/u-1/${SESSION_ID}/detail-start`,
      expect.objectContaining({ method: "POST" }),
      "u-1",
    );
    expect(
      chatSession.turnRuntimeRegistry.value.sessions[SESSION_ID].turns[TURN_SCOPE_ID],
    ).toMatchObject({ timing: { thinkingFinishedAt: "2026-07-15T10:00:05.000Z" } });
  });
});
