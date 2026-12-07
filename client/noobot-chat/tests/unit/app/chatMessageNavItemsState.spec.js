/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it, vi } from "vitest";
import { computed, reactive } from "vue";
import {
  buildChatMessageNavItem,
  buildChatMessageNavItems,
  normalizeChatMessageNavContent,
  resolveChatMessageNavRoleLabelKey,
  resolveChatMessageNavTarget,
} from "../../../src/app/state/chatMessageNavItemsState.js";
import { getMessageAnchorId } from "../../../src/modules/chat/model/messageAnchor.js";
import { buildViewMessage } from "../../../src/modules/chat/model/messageModel.js";

const LABELS = Object.freeze({
  "message.me": "我",
  "message.ai": "AI",
  "message.tool": "工具",
  "common.session": "会话",
});

function translate(key) {
  if (!Object.hasOwn(LABELS, key)) throw new Error(`unexpected i18n key ${key}`);
  return LABELS[key];
}

describe("chatMessageNavItemsState", () => {
  it("collapses whitespace of string content and rejects non-string content", () => {
    expect(normalizeChatMessageNavContent({ content: " hello\n  world " })).toBe("hello world");
    expect(() => normalizeChatMessageNavContent({ text: "legacy" })).toThrow(
      "chat_message_nav_content_not_string",
    );
  });

  it.each(["unloaded", "loading", "error"])(
    "uses the retained preview while the body is %s",
    (contentState) => {
      const message = reactive(
        buildViewMessage(
          {
            role: "user",
            messageUid: "message-1",
            turnScopeId: "client-turn:00000000-0000-4000-8000-000000000001",
            contentReference: "content-version-1",
            contentPreview: " hello\n  world ",
            contentBytes: 32,
            ts: "2026-12-04T00:00:00.000Z",
            attachments: [],
          },
          { sessionId: "session-1", userId: "user-1" },
        ),
      );
      message.contentState = contentState;
      const items = computed(() =>
        buildChatMessageNavItems({
          messages: [message],
          shouldRenderMessageInChat: () => true,
          translate,
        }),
      );

      expect(message.content).toBeNull();
      expect(items.value).toHaveLength(1);
      const anchor = items.value[0].id;
      expect(anchor).toBe(getMessageAnchorId(message, 0));
      expect(items.value[0].preview).toBe("hello world");
      expect(resolveChatMessageNavTarget(items.value, message.turnScopeId).id).toBe(anchor);

      Object.assign(message, { contentState: "loaded", content: "hello world and more" });
      expect(items.value[0]).toMatchObject({
        id: anchor,
        content: "hello world",
        preview: "hello world",
      });
    },
  );

  it.each([
    { content: null },
    { turnStatusPlaceholder: true, content: null },
    { turnStatusPlaceholder: true, contentReference: "ref" },
    { content: null, contentState: "unloaded" },
    { content: null, contentReference: "ref", contentState: "loaded" },
    { content: null, contentReference: "ref", contentState: "invalid" },
    { content: 42, contentReference: "ref", contentState: "loading" },
  ])("rejects invalid navigation content $contentState", (message) => {
    expect(() => normalizeChatMessageNavContent(message)).toThrow(
      "chat_message_nav_content_not_string",
    );
  });

  it("keeps a bodyless terminal notice navigable without adding text to its body", () => {
    const message = {
      role: "assistant",
      turnScopeId: "turn-1",
      presentationMessageId: "turn-status-placeholder:turn-1",
      turnStatusPlaceholder: true,
      turnStatus: { status: "error", failureMessage: "provider down" },
    };
    const item = buildChatMessageNavItem({ messageItem: message, messageIndex: 0, translate });

    expect(item).toMatchObject({
      id: getMessageAnchorId(message, 0),
      messageKey: message.presentationMessageId,
      content: "",
      preview: "",
      title: "1. AI",
    });
    expect(message).not.toHaveProperty("content");
  });

  it("maps every role to a single i18n key", () => {
    expect(resolveChatMessageNavRoleLabelKey("user")).toBe("message.me");
    expect(resolveChatMessageNavRoleLabelKey("assistant")).toBe("message.ai");
    expect(resolveChatMessageNavRoleLabelKey("tool")).toBe("message.tool");
    expect(resolveChatMessageNavRoleLabelKey("system")).toBe("common.session");
  });

  it("builds an item whose id is the list panel anchor of the same message and index", () => {
    const message = {
      role: "assistant",
      presentationMessageId: "assistant-presentation",
      sessionId: "session-1",
      turnScopeId: "client-turn:00000000-0000-4000-8000-000000000001",
      content: "abcdefghijklmnopqrstuvwxyz0123456789",
    };

    expect(buildChatMessageNavItem({ messageItem: message, messageIndex: 2, translate })).toEqual({
      id: getMessageAnchorId(message, 2),
      messageKey: message.presentationMessageId,
      turnScopeId: message.turnScopeId,
      role: "assistant",
      roleLabel: "AI",
      content: "abcdefghijklmnopqrstuvwxyz0123456789",
      preview: "abcdefghijklmnopqrstuvwxyz01",
      title: "3. AI：abcdefghijklmnopqrstuvwxyz0123456789",
    });
  });

  it("keeps source indexes of renderable messages so anchors match the list panel", () => {
    const shouldRenderMessageInChat = vi.fn((message) => message.role !== "system");
    const messages = [
      { role: "user", content: "hello" },
      { role: "system", content: "hidden" },
      { role: "tool", content: "result" },
    ];

    const items = buildChatMessageNavItems({ messages, shouldRenderMessageInChat, translate });

    expect(items.map((item) => [item.id, item.roleLabel, item.title])).toEqual([
      [getMessageAnchorId(messages[0], 0), "我", "1. 我：hello"],
      [getMessageAnchorId(messages[2], 2), "工具", "3. 工具：result"],
    ]);
    expect(shouldRenderMessageInChat).toHaveBeenCalledTimes(3);
  });

  it("rejects missing dependencies and non-array message sources", () => {
    expect(() =>
      buildChatMessageNavItems({ messages: [], shouldRenderMessageInChat: () => true }),
    ).toThrow();
    expect(() =>
      buildChatMessageNavItems({
        messages: null,
        shouldRenderMessageInChat: () => true,
        translate,
      }),
    ).toThrow("chat_message_nav_messages_not_array");
    expect(() => getMessageAnchorId({ role: "user", content: "x" }, -1)).toThrow(
      "message_anchor_index_invalid",
    );
  });

  it("resolves the navigation target to the start of the requested or latest turn", () => {
    const items = [
      { id: "a-1", turnScopeId: "turn-1" },
      { id: "a-2", turnScopeId: "turn-1" },
      { id: "a-3", turnScopeId: "turn-2" },
      { id: "a-4", turnScopeId: "turn-2" },
    ];
    expect(resolveChatMessageNavTarget(items, "turn-1").id).toBe("a-1");
    expect(resolveChatMessageNavTarget(items, "").id).toBe("a-3");
    expect(resolveChatMessageNavTarget(items, "turn-missing")).toBeNull();
    expect(resolveChatMessageNavTarget([], "")).toBeNull();
    expect(() => resolveChatMessageNavTarget(null, "")).toThrow("chat_message_nav_items_not_array");
  });
});
