/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia, storeToRefs } from "pinia";
import { nextTick } from "vue";
import {
  AGENT_CHANNEL_STATE,
  AGENT_CHANNEL_STATE_SCOPE,
  AGENT_COMMAND,
} from "@noobot/agent-transport-protocol";
import { useChatStore } from "../../../../../src/modules/chat/stores/useChatStore.js";
import { useAgentInteraction } from "../../../../../src/modules/chat/composables/useAgentInteraction.js";
import { createChatEngineConversationState } from "../../../../../src/modules/chat/runtime/engine/conversationState.js";

vi.mock("../../../../../src/shared/i18n/useLocale.js", () => ({
  useLocale: () => ({ translate: (key) => key }),
}));

describe("interaction session switching", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    const store = useChatStore();
    store.sessions = ["a", "b"].map((sessionId) => ({ sessionId, messages: [] }));
    store.activeSessionId = "a";
  });

  const request = { requestId: "one", channelSessionId: "a", sessionId: "child", content: "OK?" };
  const dependencies = { requestJson: vi.fn(), encryptPayloadBySessionId: vi.fn() };

  it("keeps submission state scoped to the original request when switching sessions", async () => {
    const store = useChatStore();
    const first = Promise.withResolvers();
    const requestJson = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce({});
    const interaction = useAgentInteraction({ ...dependencies, requestJson });
    const item = { ...request, dialogProcessId: "dialog", turnScopeId: "turn" };
    const other = { ...item, requestId: "two", channelSessionId: "b" };
    interaction.setPendingInteractionRequest(item);
    interaction.setPendingInteractionRequest(other);
    const sending = interaction.submitInteractionResponse({ ok: true });
    expect(store.interactionSubmitting).toBe(true);
    store.activeSessionId = "b";
    expect(store.interactionSubmitting).toBe(false);
    await interaction.submitInteractionResponse({ ok: true });
    store.activeSessionId = "a";
    expect(store.interactionSubmitting).toBe(true);
    first.resolve({});
    await sending;
    expect(store.pendingInteractionRequests).toEqual([]);
  });

  it("replaces only the channel covered by a pending interaction snapshot", () => {
    const store = useChatStore();
    const interaction = useAgentInteraction(dependencies);
    const other = { ...request, requestId: "two", channelSessionId: "b" };
    interaction.setPendingInteractionRequest(request);
    interaction.setPendingInteractionRequest(other);
    store.replacePendingInteractions("a", []);
    expect(store.pendingInteractionRequests).toEqual([other]);
  });

  it("settles only the answered request while another remains pending in a background turn", () => {
    const store = useChatStore();
    const interaction = useAgentInteraction(dependencies);
    const engine = createChatEngineConversationState({
      ...interaction,
      activeSession: storeToRefs(store).activeSession,
      onConversationState: vi.fn(),
      notify: vi.fn(),
      translate: (key) => key,
    });
    const other = { ...request, requestId: "two" };
    interaction.setPendingInteractionRequest(request);
    interaction.setPendingInteractionRequest(other);
    store.activeSessionId = "b";
    engine.applyConversationState({
      scope: AGENT_CHANNEL_STATE_SCOPE.TURN,
      state: AGENT_CHANNEL_STATE.INTERACTION_PENDING,
      sourceEvent: AGENT_COMMAND.INTERACTION_RESPONSE,
      requestId: request.requestId,
      sessionId: "child",
      turnScopeId: "turn",
    });
    expect(store.pendingInteractionRequests).toEqual([other]);
  });

  it.each(["payload", "turn", "session"])("isolates background waits: %s", (completion) => {
    vi.useFakeTimers();
    const store = useChatStore();
    const interaction = useAgentInteraction(dependencies);
    const notify = vi.fn();
    const engine = createChatEngineConversationState({
      ...interaction,
      activeSession: storeToRefs(store).activeSession,
      onConversationState: vi.fn(),
      notify,
      translate: (key) => key,
    });
    const pending = {
      scope: AGENT_CHANNEL_STATE_SCOPE.TURN,
      state: AGENT_CHANNEL_STATE.INTERACTION_PENDING,
      sessionId: "a",
      turnScopeId: "shared",
    };
    try {
      engine.applyConversationState(pending);
      store.activeSessionId = "b";
      engine.applyConversationState({ ...pending, sessionId: "b" });
      expect(vi.getTimerCount()).toBe(2);
      if (completion === "payload") {
        interaction.setPendingInteractionRequest({
          ...request,
          sessionId: "a",
          turnScopeId: "shared",
        });
      } else if (completion === "turn") {
        engine.applyConversationState({ ...pending, state: AGENT_CHANNEL_STATE.COMPLETED });
      } else {
        engine.applyConversationState({
          sessionId: "a",
          scope: AGENT_CHANNEL_STATE_SCOPE.SESSION,
          state: AGENT_CHANNEL_STATE.NO_CONVERSATION,
        });
      }
      vi.runAllTimers();
      expect(notify).toHaveBeenCalledTimes(1);
    } finally {
      engine.disposeConversationState();
      vi.useRealTimers();
    }
  });

  it("removes the old selection synchronously without losing queued requests", async () => {
    const store = useChatStore();
    const interaction = useAgentInteraction(dependencies);
    interaction.setPendingInteractionRequest(request);
    expect(() => interaction.setPendingInteractionRequest(null)).toThrow(TypeError);
    store.activeSessionId = "b";
    expect(store.pendingInteractionRequest).toBeNull();
    await expect(interaction.submitInteractionResponse()).rejects.toThrow();
    store.activeSessionId = "a";
    expect(store.pendingInteractionRequest).toEqual(request);
  });

  it("never sends plaintext when encryption lacks its session identity", async () => {
    const requestJson = vi.fn();
    const interaction = useAgentInteraction({ ...dependencies, requestJson });
    interaction.setPendingInteractionRequest({
      ...request,
      sessionId: "",
      requireEncryption: true,
    });
    await expect(interaction.submitInteractionResponse()).rejects.toThrow(
      "infra.interactionChannelUnavailable",
    );
    expect(requestJson).not.toHaveBeenCalled();
    expect(interaction.interactionSubmitting.value).toBe(false);
    expect(interaction.pendingInteractionRequest.value.requestId).toBe(request.requestId);
  });

  it.each([true, false])("restores A after B ends (received before switch: %s)", async (before) => {
    const store = useChatStore();
    const interaction = useAgentInteraction(dependencies);
    const engine = createChatEngineConversationState({
      ...interaction,
      activeSession: storeToRefs(store).activeSession,
      onConversationState: vi.fn(),
      notify: vi.fn(),
      translate: (key) => key,
    });
    if (before) interaction.setPendingInteractionRequest(request);
    store.activeSessionId = "b";
    await nextTick();
    if (!before) interaction.setPendingInteractionRequest(request);
    expect(store.pendingInteractionRequest).toBeNull();
    interaction.setPendingInteractionRequest({ requestId: "two", channelSessionId: "b" });
    engine.applyConversationState({
      scope: AGENT_CHANNEL_STATE_SCOPE.SESSION,
      state: AGENT_CHANNEL_STATE.NO_CONVERSATION,
      sessionId: "b",
    });
    expect(store.pendingInteractionRequest).toBeNull();
    store.activeSessionId = "a";
    await nextTick();
    expect(store.pendingInteractionRequest).toEqual(request);
    expect(store.pendingInteractionRequests).toEqual([request]);
  });

  it("only removes confirmed turns on their original channel", () => {
    const store = useChatStore();
    const interaction = useAgentInteraction(dependencies);
    const first = { ...request, turnScopeId: "t1" };
    const other = { ...first, requestId: "two", turnScopeId: "t2" };
    const background = { ...first, requestId: "three", channelSessionId: "b" };
    for (const item of [first, other, background]) interaction.setPendingInteractionRequest(item);
    store.activeSessionId = "b";
    interaction.clearPendingInteraction({ channelSessionId: "a", turnScopeIds: ["t1"] });
    expect(store.pendingInteractionRequests).toEqual([other, background]);
    expect(store.pendingInteractionRequest).toEqual(background);
    store.activeSessionId = "a";
    expect(store.pendingInteractionRequest).toEqual(other);
  });

  it("clears a background terminal session and hides requests without a selection", async () => {
    const store = useChatStore();
    const interaction = useAgentInteraction(dependencies);
    interaction.setPendingInteractionRequest(request);
    interaction.setPendingInteractionRequest({ requestId: "two", channelSessionId: "b" });
    createChatEngineConversationState({
      ...interaction,
      activeSession: storeToRefs(store).activeSession,
      onConversationState: vi.fn(),
      notify: vi.fn(),
      translate: (key) => key,
    }).applyConversationState({
      scope: AGENT_CHANNEL_STATE_SCOPE.SESSION,
      state: AGENT_CHANNEL_STATE.NO_CONVERSATION,
      sessionId: "b",
    });
    expect(store.pendingInteractionRequest).toEqual(request);
    store.activeSessionId = "";
    await nextTick();
    expect(store.pendingInteractionRequest).toBeNull();
    expect(store.pendingInteractionRequests).toEqual([request]);
  });
});
