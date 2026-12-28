/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AGENT_CHANNEL_STATE,
  AGENT_CHANNEL_STATE_SCOPE,
  AGENT_COMMAND,
  createReconnectControl,
  createReconnectData,
} from "@noobot/agent-transport-protocol";
import {
  createCanonicalAssistant,
  createFixture,
  createInteractionEnvelope,
} from "../helpers/useReconnectReplayHelper.js";
import { RoleEnum, StreamEventEnum } from "../../../../../src/modules/chat/model/chatConstants.js";

const reconnectControl = createReconnectControl({
  requestId: "reconnect-s-1",
  identity: { sessionId: "s-1", parentSessionId: "" },
  knownLifecycleSequenceMap: {},
});

afterEach(() => {
  vi.useRealTimers();
});

describe("useReconnectReplay", () => {
  it("projects a live interaction completion after reconnect through the shared reducer", async () => {
    const { api, mocks } = createFixture();
    const state = {
      scope: AGENT_CHANNEL_STATE_SCOPE.TURN,
      state: AGENT_CHANNEL_STATE.SENDING,
      sourceEvent: AGENT_COMMAND.INTERACTION_RESPONSE,
      sessionId: "child",
      turnScopeId: "turn-1",
      requestId: "request-1",
    };
    await expect(api.applyReconnectEvent(StreamEventEnum.CHANNEL_STATE, state)).resolves.toEqual({
      applied: true,
      reason: "interaction_response_projected",
    });
    expect(mocks.applyConversationState).toHaveBeenCalledExactlyOnceWith(state);
  });

  it("transport channel_state has no Authority or message side effects", async () => {
    const { api, refs } = createFixture();
    const assistant = createCanonicalAssistant({
      presentationMessageId: "message-order",
      dialogProcessId: "dp-order",
      turnScopeId: "turn-order",
    });
    refs.activeSession.value.messages = [
      { ts: "2026-01-01T00:00:00.000Z", role: RoleEnum.USER, content: "q" },
      assistant,
    ];
    const result = await api.applyReconnectEvent(StreamEventEnum.CHANNEL_STATE, {
      sessionId: "s-1",
      dialogProcessId: "dp-order",
      turnScopeId: "turn-order",
      state: "error",
      seq: 3,
    });

    expect(result).toEqual({ applied: false, reason: "transport_channel_state_ignored" });
    expect(assistant.content).toBe("");
  });

  it("a reconnect entry without a valid Replay Batch is reconciled without creating a Turn", async () => {
    vi.useFakeTimers();
    const { api, refs, mocks } = createFixture();
    refs.activeSession.value.messages = [
      { ts: "2026-01-01T00:00:00.000Z", role: RoleEnum.USER, content: "q" },
      {
        ts: "2026-01-01T00:00:00.000Z",
        role: RoleEnum.ASSISTANT,
        content: "",
        pending: true,
        terminalOutcome: "",
        turnScopeId: "turn-missing",
      },
    ];

    await api.applyReconnectData(
      createReconnectData(reconnectControl, [
        { sessionId: "s-1", replayBatch: { sessionId: "s-1" } },
      ]),
    );

    const assistant = refs.activeSession.value.messages.find(
      (message) => message.role === RoleEnum.ASSISTANT,
    );
    expect(refs.sending.value).toBe(false);

    await vi.advanceTimersByTimeAsync(1200);
    expect(assistant?.terminalOutcome).toBe("");
    expect(assistant?.error).toBeUndefined();
    expect(mocks.clearPendingInteraction).not.toHaveBeenCalled();
    vi.useRealTimers();
  });

  it("an interaction request is only accepted as a complete protocol record", async () => {
    vi.useFakeTimers();
    const { api, refs, mocks } = createFixture();
    refs.activeSession.value.messages = [
      { ts: "2026-01-01T00:00:00.000Z", role: RoleEnum.USER, content: "q" },
      {
        ts: "2026-01-01T00:00:00.000Z",
        role: RoleEnum.ASSISTANT,
        content: "",
        pending: true,
        terminalOutcome: "",
        turnScopeId: "turn-missing",
      },
    ];

    const interaction = createInteractionEnvelope(
      {
        requestId: "req-late",
        dialogProcessId: "dp-late",
        interactionType: "confirm",
        content: "continue?",
      },
      { sessionId: "s-1", turnScopeId: "turn-missing" },
    );
    const result = await api.applyReconnectEvent(interaction.identity.eventType, interaction, {
      channelSessionId: "s-1",
    });

    expect(result).toEqual({ applied: true, reason: "interaction_request_projected" });
    expect(mocks.setPendingInteractionRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: "req-late",
        dialogProcessId: "dp-late",
        channelSessionId: "s-1",
      }),
    );

    expect(refs.sending.value).toBe(false);
    vi.useRealTimers();
  });

  it("rejects interaction replay when the pending interaction consumer fails", async () => {
    const { api, mocks } = createFixture();
    const error = new Error("interaction consumer failed");
    mocks.setPendingInteractionRequest.mockImplementation(() => {
      throw error;
    });
    const interaction = createInteractionEnvelope({
      requestId: "req-rejected",
      dialogProcessId: "dp-rejected",
      interactionType: "confirm",
      content: "continue?",
    });

    await expect(
      api.applyReconnectEvent(interaction.identity.eventType, interaction, {
        channelSessionId: "s-1",
      }),
    ).rejects.toBe(error);
    expect(mocks.clearPendingInteraction).not.toHaveBeenCalled();
  });
});
