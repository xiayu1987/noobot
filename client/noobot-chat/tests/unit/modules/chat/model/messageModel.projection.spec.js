/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import {
  buildAppendMessage,
  buildViewMessage,
  findVisibleLastMessage,
} from "../../../../../src/modules/chat/model/messageModel.js";
import { MESSAGE_REMOVED_FIELD_NAME } from "@noobot/session-protocol";

const LEGACY_MESSAGE_ID = MESSAGE_REMOVED_FIELD_NAME.MESSAGE_ID;

describe("messageModel projections", () => {
  it("builds uncommitted drafts without ts and rejects a self-made draft ts", () => {
    const draft = buildAppendMessage({
      sessionId: "session-1",
      role: "user",
      content: "hi",
      attachments: [],
      options: { userMessageId: "user-1" },
    });
    expect(draft).not.toHaveProperty("ts");
    expect(() =>
      buildAppendMessage({
        sessionId: "session-1",
        role: "user",
        content: "hi",
        attachments: [],
        options: { ts: "2026-01-01T00:00:00.000Z" },
      }),
    ).toThrow(TypeError);
  });

  it("requires the canonical Authority ts on committed view messages", () => {
    expect(() =>
      buildViewMessage({ role: "user", content: "hi" }, { sessionId: "session-1" }),
    ).toThrow(TypeError);
    expect(
      buildViewMessage(
        { role: "user", content: "hi", ts: "2026-01-01T00:00:00.000Z" },
        { sessionId: "session-1" },
      ).ts,
    ).toBe("2026-01-01T00:00:00.000Z");
  });

  it("does not admit workflow running view models into canonical messages", () => {
    const message = buildViewMessage(
      {
        ts: "2026-01-01T00:00:00.000Z",
        role: "assistant",
        type: "message",
        content: "",
        pending: true,
        synthetic: true,
        placeholder: true,
        turnPlaceholder: true,
        workflowNodeRunningPlaceholder: true,
      },
      { sessionId: "session-1" },
    );

    expect(message).toMatchObject({
      pending: true,
      synthetic: true,
      placeholder: true,
      turnPlaceholder: true,
    });
    expect(message).not.toHaveProperty("workflowNodeRunningPlaceholder");
  });

  it("keeps turn UI state out of message projections", () => {
    expect(
      buildViewMessage(
        { ts: "2026-01-01T00:00:00.000Z", role: "assistant", content: "", pending: true },
        { sessionId: "session-1" },
      ),
    ).not.toHaveProperty("thinkingOpenNames");
    expect(
      buildViewMessage(
        { ts: "2026-01-01T00:00:00.000Z", role: "assistant", content: "" },
        { sessionId: "session-1" },
      ),
    ).not.toHaveProperty("expandedToolDetailKeys");
    expect(
      buildViewMessage(
        { ts: "2026-01-01T00:00:00.000Z", role: "user", content: "" },
        { sessionId: "session-1" },
      ),
    ).not.toHaveProperty("thinkingOpenNames");
  });

  it("finds the last user-visible message and skips harness injected relay messages", () => {
    const userMessage = { ts: "2026-01-01T00:00:00.000Z", role: "user", content: "real request" };
    const assistantMessage = {
      ts: "2026-01-01T00:00:00.000Z",
      role: "assistant",
      content: "real answer",
    };
    const harnessRelay = {
      ts: "2026-01-01T00:00:00.000Z",
      role: "user",
      content: "[来自harness外部模型输出/planning] hidden relay",
      injectedMessage: true,
      injectedBy: "harness-plugin",
    };

    expect(findVisibleLastMessage([userMessage, assistantMessage, harnessRelay])).toBe(
      assistantMessage,
    );
    expect(findVisibleLastMessage([harnessRelay])).toBe(null);
  });

  it("keeps thinking timing fields out of backend view messages after refresh", () => {
    const message = buildViewMessage(
      {
        ts: "2026-01-01T00:00:00.000Z",
        role: "assistant",
        content: "running",
        thinkingStartedAt: "2026-06-22T10:00:00.000Z",
        thinkingFinishedAt: "2026-06-22T10:00:12.000Z",
      },
      { sessionId: "session-1" },
    );

    expect(message.thinkingStartedAt).toBeUndefined();
    expect(message.thinkingFinishedAt).toBeUndefined();
  });

  it("does not expose backend turn/message identity aliases", () => {
    const message = buildViewMessage(
      {
        ts: "2026-01-01T00:00:00.000Z",
        role: "user",
        content: "edit me",
        userMessageId: "storage-id-1",
        turnScopeId: "client-turn:backend-scope-1",
      },
      { sessionId: "session-1" },
    );

    expect(message.userMessageId).toBe("storage-id-1");
    expect(message[LEGACY_MESSAGE_ID]).toBeUndefined();
    expect(message.id).toBeUndefined();
    expect(message.turnScopeId).toBe("client-turn:backend-scope-1");
  });

  it("preserves parent dialog process id for related attachment aggregation", () => {
    const message = buildViewMessage(
      {
        ts: "2026-01-01T00:00:00.000Z",
        role: "assistant",
        content: "done",
        dialogProcessId: "child-dp",
        parentDialogProcessId: "root-dp",
      },
      { sessionId: "session-1" },
    );

    expect(message.parentDialogProcessId).toBe("root-dp");
  });

  it("preserves summary thinking entry fields on view messages", () => {
    const message = buildViewMessage(
      {
        ts: "2026-01-01T00:00:00.000Z",
        role: "assistant",
        content: "done",
        hasThinkingDetails: true,
        thinkingDetailCount: 2,
        thinkingDetailGeneration: 3,
      },
      { sessionId: "session-1" },
    );

    expect(message.hasThinkingDetails).toBe(true);
    expect(message.thinkingDetailCount).toBe(2);
    expect(message.thinkingDetailGeneration).toBe(3);
  });
});
