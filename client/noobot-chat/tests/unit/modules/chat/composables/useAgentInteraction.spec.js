/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useChatStore } from "../../../../../src/modules/chat/stores/useChatStore.js";
import { useAgentInteraction } from "../../../../../src/modules/chat/composables/useAgentInteraction.js";

vi.mock("../../../../../src/shared/i18n/useLocale", () => ({
  useLocale: () => ({
    translate: (key) => key,
  }),
}));

describe("useAgentInteraction", () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    useChatStore().activeSessionId = "s-1";
  });

  it.each(["encryptPayloadBySessionId", "sendJson"])(
    "requires the %s dependency before initialization",
    (name) => {
      const dependencies = { encryptPayloadBySessionId: vi.fn(), sendJson: vi.fn() };
      dependencies[name] = null;
      setActivePinia(undefined);
      expect(() => useAgentInteraction(dependencies)).toThrow(name);
    },
  );

  it("clears only the acknowledged request and rejects cleanup without requestId", () => {
    const interaction = useAgentInteraction({
      encryptPayloadBySessionId: (payload) => payload,
      sendJson: vi.fn(),
    });
    const request = (requestId) => ({ requestId, sessionId: "s-1", channelSessionId: "s-1" });
    interaction.setPendingInteractionRequest(request("req-a"));
    interaction.setPendingInteractionRequest(request("req-b"));
    for (const options of [undefined, {}, { requestId: " " }, { sessionId: "s-1" }]) {
      expect(() => interaction.clearPendingInteractionIfObsolete(options)).toThrow(TypeError);
      expect(interaction.pendingInteractionRequests.value).toHaveLength(2);
    }
    expect(interaction.clearPendingInteractionIfObsolete({ requestId: "req-unknown" })).toBe(false);
    expect(interaction.clearPendingInteractionIfObsolete({ requestId: "req-a" })).toBe(true);
    expect(interaction.pendingInteractionRequests.value).toEqual([request("req-b")]);
    expect(interaction.pendingInteractionRequest.value).toEqual(request("req-b"));
  });

  it("keeps an interaction retryable after response preparation fails", () => {
    const preparationError = new Error("response preparation failed");
    const encryptPayloadBySessionId = vi
      .fn()
      .mockImplementationOnce(() => {
        throw preparationError;
      })
      .mockReturnValue("prepared-response");
    const sendJson = vi.fn();
    const interaction = useAgentInteraction({ encryptPayloadBySessionId, sendJson });
    const request = {
      requestId: "req-retry",
      sessionId: "s-1",
      channelSessionId: "s-1",
      dialogProcessId: "dp-1",
      turnScopeId: "turn-1",
      requireEncryption: true,
    };
    interaction.setPendingInteractionRequest(request);
    expect(() => interaction.submitInteractionResponse({ approved: true })).toThrow(
      preparationError,
    );
    expect(sendJson).not.toHaveBeenCalled();
    expect(interaction.interactionSubmitting.value).toBe(false);
    expect(interaction.pendingInteractionRequest.value).toEqual(request);
    interaction.submitInteractionResponse({ approved: true });
    expect(sendJson).toHaveBeenCalledTimes(1);
    expect(interaction.pendingInteractionRequest.value).toBeNull();
    expect(interaction.interactionSubmitting.value).toBe(false);
    interaction.setPendingInteractionRequest(request);
    expect(interaction.pendingInteractionRequest.value).toBeNull();
  });

  it("deduplicates replayed interaction by requestId after handled", () => {
    const sendJson = vi.fn();
    const interaction = useAgentInteraction({
      encryptPayloadBySessionId: (payload) => payload,
      sendJson,
    });
    const request = {
      requestId: "req-1",
      sessionId: "s-1",
      channelSessionId: "s-1",
      dialogProcessId: "dp-1",
      turnScopeId: "turn-1",
    };

    interaction.setPendingInteractionRequest(request);
    expect(interaction.pendingInteractionRequest.value?.requestId).toBe("req-1");

    interaction.submitInteractionResponse({ ok: true });
    expect(sendJson).toHaveBeenCalledTimes(1);
    expect(interaction.pendingInteractionRequest.value).toBeNull();

    interaction.setPendingInteractionRequest(request);
    expect(interaction.pendingInteractionRequest.value).toBeNull();
  });

  it("does not block a later interaction with a new requestId when the visible signature is unchanged", () => {
    const sendJson = vi.fn();
    const interaction = useAgentInteraction({
      encryptPayloadBySessionId: (payload) => payload,
      sendJson,
    });
    const sharedInteractionFields = {
      sessionId: "s-1",
      channelSessionId: "s-1",
      turnScopeId: "turn-1",
      dialogProcessId: "dp-1",
      interactionType: "user_interaction",
      toolName: "user_interaction",
      connectorType: "agent",
      connectorName: "agent-proxy",
      content: "Please provide input",
    };

    interaction.setPendingInteractionRequest({
      ...sharedInteractionFields,
      requestId: "req-first",
    });
    interaction.submitInteractionResponse({ value: "first" });

    interaction.setPendingInteractionRequest({
      ...sharedInteractionFields,
      requestId: "req-second",
    });

    expect(sendJson).toHaveBeenCalledWith({
      protocolVersion: 2,
      commandType: "interaction.response",
      commandId: "interaction:req-first",
      identity: {
        sessionId: "s-1",
        dialogProcessId: "dp-1",
        turnScopeId: "turn-1",
      },
      interaction: { requestId: "req-first", response: { value: "first" } },
    });
    expect(interaction.pendingInteractionRequest.value?.requestId).toBe("req-second");
    expect(
      interaction.pendingInteractionRequests.value.map((request) => request.requestId),
    ).toEqual(["req-second"]);
  });

  it("queues concurrent interactions and advances after submitting current request", () => {
    const sendJson = vi.fn();
    const interaction = useAgentInteraction({
      encryptPayloadBySessionId: (payload) => payload,
      sendJson,
    });

    interaction.setPendingInteractionRequest({
      requestId: "req-a",
      sessionId: "s-1",
      channelSessionId: "s-1",
      turnScopeId: "turn-1",
      dialogProcessId: "dp-1",
      interactionType: "confirm",
      content: "first?",
    });
    interaction.setPendingInteractionRequest({
      requestId: "req-b",
      sessionId: "s-1",
      channelSessionId: "s-1",
      turnScopeId: "turn-1",
      dialogProcessId: "dp-1",
      interactionType: "confirm",
      content: "second?",
    });

    expect(
      interaction.pendingInteractionRequests.value.map((request) => request.requestId),
    ).toEqual(["req-a", "req-b"]);
    expect(interaction.pendingInteractionRequest.value?.requestId).toBe("req-a");

    interaction.submitInteractionResponse({ approved: true });

    expect(sendJson).toHaveBeenCalledWith({
      protocolVersion: 2,
      commandType: "interaction.response",
      commandId: "interaction:req-a",
      identity: {
        sessionId: "s-1",
        dialogProcessId: "dp-1",
        turnScopeId: "turn-1",
      },
      interaction: { requestId: "req-a", response: { approved: true } },
    });
    expect(interaction.pendingInteractionRequest.value?.requestId).toBe("req-b");
    expect(
      interaction.pendingInteractionRequests.value.map((request) => request.requestId),
    ).toEqual(["req-b"]);
  });

  it("projects only the active session interaction without dropping other session requests", async () => {
    const store = useChatStore();
    const interaction = useAgentInteraction({
      encryptPayloadBySessionId: (payload) => payload,
      sendJson: vi.fn(),
    });

    interaction.setPendingInteractionRequest({
      requestId: "req-old",
      sessionId: "old-session",
      channelSessionId: "old-session",
      dialogProcessId: "dp-1",
      turnScopeId: "turn-1",
    });
    interaction.setPendingInteractionRequest({
      requestId: "req-current",
      sessionId: "s-1",
      channelSessionId: "s-1",
      dialogProcessId: "dp-1",
      turnScopeId: "turn-1",
    });
    expect(interaction.pendingInteractionRequest.value?.requestId).toBe("req-current");
    expect(
      interaction.pendingInteractionRequests.value.map((request) => request.requestId),
    ).toEqual(["req-old", "req-current"]);

    store.activeSessionId = "old-session";
    await Promise.resolve();
    expect(interaction.pendingInteractionRequest.value?.requestId).toBe("req-old");

    store.activeSessionId = "s-1";
    await Promise.resolve();
    expect(interaction.pendingInteractionRequest.value?.requestId).toBe("req-current");
  });

  it("submitInteractionResponse sends encrypted payload and toggles state", () => {
    useChatStore().activeSessionId = "session-2";
    const sendJson = vi.fn();
    const encryptPayloadBySessionId = vi.fn(() => "encrypted-payload");
    const interaction = useAgentInteraction({
      encryptPayloadBySessionId,
      sendJson,
    });

    interaction.setPendingInteractionRequest({
      requestId: "req-2",
      sessionId: "session-2",
      channelSessionId: "session-2",
      dialogProcessId: "dp-1",
      turnScopeId: "turn-1",
      requireEncryption: true,
    });
    interaction.submitInteractionResponse({ approved: true });

    expect(encryptPayloadBySessionId).toHaveBeenCalledWith({ approved: true }, "session-2");
    expect(sendJson).toHaveBeenCalledWith({
      protocolVersion: 2,
      commandType: "interaction.response",
      commandId: "interaction:req-2",
      identity: {
        sessionId: "session-2",
        dialogProcessId: "dp-1",
        turnScopeId: "turn-1",
      },
      interaction: {
        requestId: "req-2",
        response: {
          encrypted: true,
          payload: "encrypted-payload",
        },
      },
    });
    expect(interaction.interactionSubmitting.value).toBe(false);
    expect(interaction.pendingInteractionRequest.value).toBeNull();
  });

  it("keeps an interaction pending and retryable when websocket send fails", () => {
    useChatStore().activeSessionId = "session-retry";
    const sendError = new Error("socket closed");
    const interaction = useAgentInteraction({
      encryptPayloadBySessionId: (payload) => payload,
      sendJson: vi.fn(() => {
        throw sendError;
      }),
    });
    const request = {
      requestId: "req-retry",
      sessionId: "session-retry",
      channelSessionId: "session-retry",
      dialogProcessId: "dialog-retry",
      turnScopeId: "turn-retry",
    };
    interaction.setPendingInteractionRequest(request);

    expect(() => interaction.submitInteractionResponse({ approved: true })).toThrow(sendError);
    expect(interaction.pendingInteractionRequest.value).toEqual(request);
    expect(interaction.pendingInteractionRequests.value).toEqual([request]);
    expect(interaction.interactionSubmitting.value).toBe(false);
  });

  it("projects a child authority interaction on its explicit root channel", () => {
    const sendJson = vi.fn();
    const interaction = useAgentInteraction({
      encryptPayloadBySessionId: (payload) => payload,
      sendJson,
    });
    const request = {
      requestId: "req-child",
      sessionId: "child-session",
      channelSessionId: "s-1",
      dialogProcessId: "child-dialog",
      turnScopeId: "child-turn",
    };

    interaction.setPendingInteractionRequest(request);
    expect(interaction.pendingInteractionRequest.value).toEqual(request);

    interaction.submitInteractionResponse({ verificationCode: "verified" });
    expect(sendJson).toHaveBeenCalledWith({
      protocolVersion: 2,
      commandType: "interaction.response",
      commandId: "interaction:req-child",
      identity: {
        sessionId: "child-session",
        dialogProcessId: "child-dialog",
        turnScopeId: "child-turn",
      },
      interaction: {
        requestId: "req-child",
        response: { verificationCode: "verified" },
      },
    });
  });
});
