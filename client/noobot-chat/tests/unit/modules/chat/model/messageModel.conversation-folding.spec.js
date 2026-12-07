/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import {
  buildViewMessage as buildMessage,
  foldConversationMessages,
} from "../../../../../src/modules/chat/model/messageModel.js";
import { selectActivityTimelineLogs } from "../../../../../src/modules/chat/runtime/engine/activityTimeline.js";
import { canonicalActivityFact } from "../helpers/messageEventFixture.js";

const buildViewMessage = (message, options) =>
  buildMessage(message, { ...options, userId: "admin" });

describe("messageModel conversation folding", () => {
  it("preserves the latest authoritative thinking count in either fragment order", () => {
    const fragment = {
      ts: "2026-01-01T00:00:00.000Z",
      role: "assistant",
      turnScopeId: "client-turn:count",
      dialogProcessId: "dp-count",
      content: "answer",
    };
    const older = { ...fragment, thinkingDetailCount: 3, thinkingDetailGeneration: 4 };
    const newer = { ...fragment, thinkingDetailCount: 0, thinkingDetailGeneration: 5 };
    for (const fragments of [
      [older, newer],
      [newer, older],
    ]) {
      const messages = foldConversationMessages(fragments, (message) =>
        buildViewMessage(message, { sessionId: "session-1" }),
      );
      expect(messages).toHaveLength(1);
      expect(messages[0]).toMatchObject({ thinkingDetailCount: 0, thinkingDetailGeneration: 5 });
    }
  });

  it("does not merge a new pending assistant placeholder with previous turn state", () => {
    const messages = foldConversationMessages(
      [
        {
          ts: "2026-01-01T00:00:00.000Z",
          role: "assistant",
          content: "previous answer",
          dialogProcessId: "dp-same-until-stream-arrives",
          attachments: [
            {
              attachmentId: "att-prev",
              sessionId: "child-session",
              attachmentSource: "test",
              name: "previous.md",
            },
          ],
          tool_calls: [{ id: "tool-prev" }],
          executionLogTotal: 1,
        },
        {
          ts: "2026-01-01T00:00:00.000Z",
          role: "assistant",
          content: "",
          dialogProcessId: "dp-same-until-stream-arrives",
          pending: true,
          attachments: [],
          tool_calls: [],
          executionLogTotal: 0,
          terminalOutcome: "",
        },
      ],
      (message) => buildViewMessage(message, { sessionId: "session-1" }),
    );

    expect(messages).toHaveLength(2);
    expect(messages[1].pending).toBe(true);
    expect(messages[1].attachments).toEqual([]);
    expect(messages[1]).not.toHaveProperty("toolTimeline");
    expect(messages[1]).not.toHaveProperty("activityTimeline");
    expect(messages[1].tool_calls).toEqual([]);
    expect(messages[1].terminalOutcome).toBe("");
  });

  it("fills the new assistant turn only after non-pending stream events arrive", () => {
    const messages = foldConversationMessages(
      [
        {
          ts: "2026-01-01T00:00:00.000Z",
          role: "assistant",
          content: "new partial answer",
          turnScopeId: "client-turn:new-stream",
          dialogProcessId: "dp-new-stream",
          attachments: [
            {
              attachmentId: "att-new",
              sessionId: "child-session",
              attachmentSource: "test",
              name: "new.md",
            },
          ],
          activityTimeline: [
            canonicalActivityFact({
              eventId: "new-log-1",
              text: "new tool log",
              turnScopeId: "client-turn:new-stream",
            }),
          ],
          tool_calls: [{ id: "tool-new" }],
          executionLogTotal: 1,
        },
        {
          ts: "2026-01-01T00:00:00.000Z",
          role: "assistant",
          content: "new continuation",
          turnScopeId: "client-turn:new-stream",
          dialogProcessId: "dp-new-stream",
          activityTimeline: [
            canonicalActivityFact({
              eventId: "new-log-2",
              text: "new tool log 2",
              sequence: 2,
              turnScopeId: "client-turn:new-stream",
            }),
          ],
          executionLogTotal: 2,
        },
      ],
      (message) => buildViewMessage(message, { sessionId: "session-1" }),
    );

    expect(messages).toHaveLength(1);
    expect(messages[0].content).toContain("new partial answer");
    expect(messages[0].content).toContain("new continuation");
    expect(messages[0].attachments).toHaveLength(1);
    expect(messages[0].attachments[0]).toMatchObject({ attachmentId: "att-new" });
    expect(selectActivityTimelineLogs(messages[0])).toHaveLength(2);
    expect(messages[0].tool_calls).toHaveLength(1);
  });

  it("keeps the user message and merges assistant projections with the same stable id", () => {
    const messages = foldConversationMessages(
      [
        {
          messageUid: "storage-user-1",
          ts: "2026-01-01T00:00:00.000Z",
          role: "user",
          content: "question",
          turnScopeId: "client-turn:render-1",
        },
        {
          presentationMessageId: "storage-assistant-1",
          ts: "2026-01-01T00:00:00.000Z",
          role: "assistant",
          content: "answer part 1",
          dialogProcessId: "dp-render-1",
          turnScopeId: "client-turn:render-1",
        },
        {
          presentationMessageId: "storage-assistant-1",
          ts: "2026-01-01T00:00:00.000Z",
          role: "assistant",
          content: "answer part 2",
          dialogProcessId: "dp-render-1",
          turnScopeId: "client-turn:render-1",
        },
      ],
      (message) => buildViewMessage(message, { sessionId: "session-1" }),
    );

    expect(messages).toHaveLength(2);
    expect(messages[0]).toEqual(
      expect.objectContaining({
        role: "user",
        content: "question",
      }),
    );
    expect(messages[1].role).toBe("assistant");
    expect(messages[1].content).toContain("answer part 1");
    expect(messages[1].content).toContain("answer part 2");
  });
});
