/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import {
  ROOT_PARENT_SESSION_ID,
  createReconnectControl,
  createReconnectData,
} from "@noobot/agent-transport-protocol";
import { createExecutionQueryEnvelope } from "@noobot/event-protocol/execution-query";
import { deriveAgentExecutionId } from "@noobot/session-protocol/execution-lifecycle";
import { createReconnectCoordinator } from "../../../../../../src/modules/chat/runtime/session/reconnectCoordinator.js";
import {
  createTurnRuntimeRegistryState,
  selectTurnRuntimeByScope,
} from "../../../../../../src/modules/chat/runtime/run-state-machine/turnRuntimeRegistry.js";
import { applyExecutionProjection } from "../../../../../../src/modules/chat/runtime/run-state-machine/executionRuntimeProjection.js";
import { StreamEventEnum } from "../../../../../../src/modules/chat/model/chatConstants.js";
import { confirmSessionIdentity } from "../../../../../../src/modules/chat/model/sessionIdentity.js";

describe("createReconnectCoordinator", () => {
  it("restores a local draft only after the server confirms its session identity", async () => {
    const activeSession = ref({
      sessionId: "local-1",
      parentSessionId: ROOT_PARENT_SESSION_ID,
      isLocal: true,
      messages: [],
    });
    const chatWebSocketClient = { reconnect: vi.fn(async () => {}), requestJson: vi.fn() };
    const requestSessionNavigation = vi.fn();
    const logSessionSystemEvent = vi.fn();
    const notify = vi.fn();
    const resolveActiveTurn = vi.fn(() => null);
    const coordinator = createReconnectCoordinator({
      activeSession,
      requestSessionNavigation,
      turnRuntimeRegistry: ref(createTurnRuntimeRegistryState()),
      chatWebSocketClient,
      reconnectReplay: {},
      resolveActiveTurn,
      logSessionSystemEvent,
      notify,
      translate: (key) => key,
    });

    expect(await coordinator.handleReconnect()).toBe(false);
    expect(chatWebSocketClient.reconnect).not.toHaveBeenCalled();
    expect(requestSessionNavigation).not.toHaveBeenCalled();
    expect(resolveActiveTurn).not.toHaveBeenCalled();
    expect(logSessionSystemEvent).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();

    confirmSessionIdentity({ sessionItem: activeSession.value, sessionId: "local-1" });
    await coordinator.handleReconnect();
    expect(chatWebSocketClient.reconnect).toHaveBeenCalledTimes(1);
    expect(chatWebSocketClient.reconnect.mock.calls[0][0].identity.sessionId).toBe("local-1");
    expect(requestSessionNavigation).toHaveBeenCalledWith("local-1");
  });

  it("declares the active child session parent identity on reconnect", async () => {
    const chatWebSocketClient = { reconnect: vi.fn(async () => {}), requestJson: vi.fn() };
    const logSessionSystemEvent = vi.fn();
    const notify = vi.fn();
    const requestSessionNavigation = vi.fn();
    const coordinator = createReconnectCoordinator({
      requestSessionNavigation,
      activeSession: ref({
        sessionId: "child-1",
        parentSessionId: "parent-1",
        messages: [],
      }),
      turnRuntimeRegistry: ref(createTurnRuntimeRegistryState()),
      chatWebSocketClient,
      reconnectReplay: {},
      resolveActiveTurn: () => null,
      logSessionSystemEvent,
      notify,
      translate: (key) => key,
    });

    await coordinator.handleReconnect();

    const request = chatWebSocketClient.reconnect.mock.calls[0][0];
    expect(request).toMatchObject({
      identity: {
        sessionId: "child-1",
        parentSessionId: "parent-1",
      },
    });
    expect("userId" in request).toBe(false);
    expect(chatWebSocketClient.requestJson).not.toHaveBeenCalled();
    expect(logSessionSystemEvent).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("finishes the ordered replay queue after a packet rejection", async () => {
    const replayOrder = [];
    const reconnectReplay = {
      applyReconnectData: vi.fn(async () => {
        replayOrder.push("snapshot");
        return { applied: true };
      }),
      applyReconnectEvent: vi.fn(async (event) => {
        replayOrder.push(event);
        if (event === "channel_state") throw new TypeError("projection failed");
        return { applied: true };
      }),
    };
    const chatWebSocketClient = {
      reconnect: vi.fn(async ({ onReconnectData }) => {
        onReconnectData({
          event: "channel_state",
          data: { sessionId: "s-1", turnScopeId: "turn-1", state: "interaction_pending" },
        });
        const control = createReconnectControl({
          requestId: "reconnect-s-1",
          identity: { sessionId: "s-1", parentSessionId: "" },
          knownLifecycleSequenceMap: {},
        });
        onReconnectData({
          event: StreamEventEnum.RECONNECT_DATA,
          data: createReconnectData(control, [
            { sessionId: "s-1", replayBatch: { sessionId: "s-1" } },
          ]),
        });
      }),
    };
    const notify = vi.fn();
    const logSessionSystemEvent = vi.fn();
    const requestSessionNavigation = vi.fn();
    const coordinator = createReconnectCoordinator({
      requestSessionNavigation,
      activeSession: ref({ sessionId: "s-1", messages: [] }),
      turnRuntimeRegistry: ref(createTurnRuntimeRegistryState()),
      chatWebSocketClient,
      reconnectReplay,
      resolveActiveTurn: () => null,
      logSessionSystemEvent,
      notify,
      translate: (key) => key,
    });

    await expect(coordinator.handleReconnect()).resolves.toBe(false);

    expect(replayOrder).toEqual(["channel_state", "snapshot"]);
    expect(logSessionSystemEvent).toHaveBeenCalledWith("reconnect.failed", {
      error: "projection failed",
    });
    expect(notify).toHaveBeenCalledWith({ type: "warning", message: "infra.reconnectFailed" });
  });

  it("applies each requested execution restore response once", async () => {
    const registry = createTurnRuntimeRegistryState();
    registry.sessions["s-1"] = {
      activeTurnScopeId: "turn-1",
      turns: { "turn-1": { sessionId: "s-1", turnScopeId: "turn-1", state: "processing" } },
    };
    const executionId = deriveAgentExecutionId({ turnScopeId: "turn-1" });
    const execution = {
      executionId,
      executionKind: "agent",
      rootExecutionId: executionId,
      sessionId: "s-1",
      turnScopeId: "turn-1",
      revision: 1,
      sequence: 1,
      state: "processing",
    };
    expect(applyExecutionProjection(registry, execution).applied).toBe(true);
    const reconnectReplay = {
      applyReconnectData: vi.fn(),
      applyReconnectEvent: vi.fn(async () => ({ applied: true })),
    };
    const responseFor = (command) =>
      command.commandType === "execution.tree.get"
        ? {
            event: StreamEventEnum.EXECUTION_TREE,
            payload: {
              rootExecutionId: executionId,
              tree: { executions: { [executionId]: execution } },
            },
          }
        : { event: StreamEventEnum.EXECUTION_SNAPSHOT, payload: { execution } };
    const chatWebSocketClient = {
      reconnect: vi.fn(async () => {}),
      requestJson: vi.fn(async (command) => {
        const { event, payload } = responseFor(command);
        const data = createExecutionQueryEnvelope({
          wireEvent: event,
          commandId: command.commandId,
          executionId,
          payload,
          occurredAt: "2026-01-01T00:00:00.000Z",
        });
        return { event, data };
      }),
    };
    const requestSessionNavigation = vi.fn();
    const activeSession = ref({
      sessionId: "s-1",
      parentSessionId: ROOT_PARENT_SESSION_ID,
      messages: [],
    });
    const coordinator = createReconnectCoordinator({
      requestSessionNavigation,
      activeSession,
      turnRuntimeRegistry: ref(registry),
      chatWebSocketClient,
      reconnectReplay,
      resolveActiveTurn: () => selectTurnRuntimeByScope(registry, "s-1", "turn-1"),
      logSessionSystemEvent: vi.fn(),
      notify: vi.fn(),
      translate: (key) => key,
    });

    await expect(coordinator.handleReconnect()).resolves.toBe(true);

    expect(chatWebSocketClient.requestJson).toHaveBeenCalledTimes(2);
    expect(requestSessionNavigation).toHaveBeenCalledTimes(1);
    expect(reconnectReplay.applyReconnectEvent.mock.calls.map(([event]) => event)).toEqual([
      StreamEventEnum.EXECUTION_TREE,
      StreamEventEnum.EXECUTION_SNAPSHOT,
    ]);

    const pending = Promise.withResolvers();
    chatWebSocketClient.requestJson.mockReturnValueOnce(pending.promise);
    const restoring = coordinator.handleReconnect();
    await vi.waitFor(() => expect(chatWebSocketClient.requestJson).toHaveBeenCalledTimes(3));
    activeSession.value = { sessionId: "s-2", messages: [] };
    pending.resolve(await chatWebSocketClient.requestJson.mock.results[0].value);
    await expect(restoring).resolves.toBe(false);
    expect(chatWebSocketClient.requestJson).toHaveBeenCalledTimes(3);
    expect(reconnectReplay.applyReconnectEvent).toHaveBeenCalledTimes(2);
  });

  it.each([false, true])(
    "requires live execution restore only for a running turn; terminal: %s",
    async (terminal) => {
      const registry = createTurnRuntimeRegistryState();
      registry.sessions["s-1"] = {
        activeTurnScopeId: "turn-1",
        turns: {
          "turn-1": {
            sessionId: "s-1",
            turnScopeId: "turn-1",
            state: terminal ? "completed" : "processing",
            terminal: terminal ? "completed" : null,
          },
        },
      };
      const executionId = deriveAgentExecutionId({ turnScopeId: "turn-1" });
      expect(
        applyExecutionProjection(registry, {
          executionId,
          executionKind: "agent",
          rootExecutionId: executionId,
          sessionId: "s-1",
          turnScopeId: "turn-1",
          revision: 1,
          sequence: 1,
          state: "processing",
        }).applied,
      ).toBe(true);
      const logSessionSystemEvent = vi.fn();
      const notify = vi.fn();
      const requestSessionNavigation = vi.fn();
      const requestJson = vi.fn(async () => {
        throw new Error("query rejected");
      });
      const coordinator = createReconnectCoordinator({
        requestSessionNavigation,
        activeSession: ref({
          sessionId: "s-1",
          parentSessionId: ROOT_PARENT_SESSION_ID,
          messages: [],
        }),
        turnRuntimeRegistry: ref(registry),
        chatWebSocketClient: {
          reconnect: vi.fn(async () => {}),
          requestJson,
        },
        reconnectReplay: {
          applyReconnectData: vi.fn(),
          applyReconnectEvent: vi.fn(async () => ({ applied: true })),
        },
        resolveActiveTurn: () => selectTurnRuntimeByScope(registry, "s-1", "turn-1"),
        logSessionSystemEvent,
        notify,
        translate: (key) => key,
      });

      await expect(coordinator.handleReconnect()).resolves.toBe(terminal);
      if (terminal) {
        expect(requestJson).not.toHaveBeenCalled();
        expect(logSessionSystemEvent).not.toHaveBeenCalled();
        expect(notify).not.toHaveBeenCalled();
        return;
      }

      expect(logSessionSystemEvent).toHaveBeenCalledWith("reconnect.execution_restore_failed", {
        executionId,
        rootExecutionId: executionId,
        error: "query rejected",
      });
      expect(notify).toHaveBeenCalledWith({
        type: "warning",
        message: "infra.reconnectExecutionRestoreFailed",
      });
    },
  );
});
