/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import { ref } from "vue";
import {
  projectTurnRuntimeToMessages,
  projectTurnRuntimeToSession,
} from "../../../../../../src/modules/chat/runtime/engine/turnProjectionStore.js";
import {
  applyTurnRuntimeEvent,
  createTurnRuntimeRegistryState,
} from "../../../../../../src/modules/chat/runtime/run-state-machine/turnRuntimeRegistry.js";
import {
  AGENT_CHANNEL_STATE,
  FrontendRunState,
  SESSION_RUN_EVENT,
} from "../../../../../../src/modules/chat/runtime/run-state-machine/constants.js";

describe("chatEngine message runtime patch isolation", () => {
  it.each([
    [FrontendRunState.FRONTEND_COMPLETED, "generated"],
    [FrontendRunState.USER_STOP_COMPLETED, "stopped"],
    [FrontendRunState.PROCESSING_ERROR, "failed"],
  ])("projects authoritative %s only into the owning turn", (state, terminalOutcome) => {
    const message = {
      role: "assistant",
      pending: true,
      turnScopeId: "turn-old",
      dialogProcessId: "dialog-old",
      channelState: { state: "sending" },
    };
    const otherMessage = {
      role: "assistant",
      pending: true,
      turnScopeId: "turn-new",
      dialogProcessId: "dialog-new",
      channelState: { state: "sending" },
    };
    const result = projectTurnRuntimeToSession({
      session: { sessionId: "s1", messages: [message, otherMessage] },
      stateSnapshot: {
        sessionId: "s1",
        turnScopeId: "turn-old",
        dialogProcessId: "dialog-old",
        state,
        lifecycleObserved: true,
      },
    });
    expect(result).toMatchObject({ applied: true, patchedMessageCount: 1, matchedMessageCount: 1 });
    expect(message).toMatchObject({ pending: false, terminalOutcome });
    expect(otherMessage).toMatchObject({ pending: true, channelState: { state: "sending" } });
    expect(otherMessage.terminalOutcome).toBeUndefined();
  });

  it("patches the event's background session and matching turn only", () => {
    const aMessage = { role: "assistant", pending: true, turnScopeId: "ta", dialogProcessId: "da" };
    const otherTurn = {
      role: "assistant",
      pending: true,
      turnScopeId: "old",
      dialogProcessId: "old-dialog",
    };
    const bMessage = { role: "assistant", pending: true, turnScopeId: "tb", dialogProcessId: "db" };
    const sessions = ref([
      { sessionId: "a", messages: [aMessage, otherTurn] },
      { sessionId: "b", messages: [bMessage] },
    ]);
    const turnRuntimeRegistry = ref(createTurnRuntimeRegistryState());
    const event = {
      updatedAtMs: 1767225600000,
      type: SESSION_RUN_EVENT.BACKEND_CHANNEL_STATE,
      state: AGENT_CHANNEL_STATE.SENDING,
      sessionId: "a",
      turnScopeId: "ta",
      dialogProcessId: "da",
      seq: 1,
    };
    applyTurnRuntimeEvent(turnRuntimeRegistry.value, {
      timestamp: 1767225600000,
      type: SESSION_RUN_EVENT.LOCAL_SEND_REQUEST_STARTED,
      sessionId: "a",
      turnScopeId: "ta",
      dialogProcessId: "da",
    });
    applyTurnRuntimeEvent(turnRuntimeRegistry.value, event);

    projectTurnRuntimeToMessages({ sessions, turnRuntimeRegistry, turn: event });

    expect(aMessage.channelState).toBeUndefined();
    expect(otherTurn.channelState).toBeUndefined();
    expect(bMessage.channelState).toBeUndefined();
  });

  it("does nothing when event identity conflicts with the owning turn", () => {
    const message = { role: "assistant", pending: true, turnScopeId: "ta", dialogProcessId: "da" };
    const sessions = ref([{ sessionId: "a", messages: [message] }]);
    const turnRuntimeRegistry = ref(createTurnRuntimeRegistryState());
    applyTurnRuntimeEvent(turnRuntimeRegistry.value, {
      timestamp: 1767225600000,
      type: SESSION_RUN_EVENT.LOCAL_SEND_REQUEST_STARTED,
      sessionId: "a",
      turnScopeId: "ta",
      dialogProcessId: "da",
    });
    applyTurnRuntimeEvent(turnRuntimeRegistry.value, {
      updatedAtMs: 1767225600000,
      seq: 1,
      type: SESSION_RUN_EVENT.BACKEND_CHANNEL_STATE,
      state: AGENT_CHANNEL_STATE.SENDING,
      sessionId: "a",
      turnScopeId: "ta",
      dialogProcessId: "da",
    });

    projectTurnRuntimeToMessages({
      sessions,
      turnRuntimeRegistry,
      turn: { sessionId: "b", turnScopeId: "ta", dialogProcessId: "da" },
    });

    expect(message.channelState).toBeUndefined();
  });
});
