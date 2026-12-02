/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { expect, it } from "vitest";
import { mount } from "@vue/test-utils";
import { defineComponent, h, reactive } from "vue";
import { useThinkingRuntime } from "../../../../../../src/modules/chat/composables/thinkingPanelRuntime.js";
import {
  createInitialSessionRunState,
  FrontendRunState,
  resolveSessionRunMessageRuntimePatch,
  resolveSessionRunStateForMessage,
} from "../../../../../../src/modules/chat/runtime/sessionRunStateMachine.js";
import {
  applyTurnLifecycleSnapshot,
  createTurnRuntimeRegistryState,
  pruneTerminalTurns,
  applyTurnTimingSnapshot,
  selectTurnMessageRuntime,
} from "../../../../../../src/modules/chat/runtime/run-state-machine/turnRuntimeRegistry.js";
import { lifecycle, settleTerminal, snapshot } from "./turnRuntimeRegistryTestFixtures.js";

it.each(["", undefined, "other-session", " s1 "])(
  "does not project a run with session identity %s into an active session",
  (sessionId) => {
    const messageItem = {
      role: "assistant",
      pending: true,
      dialogProcessId: "dp1",
      turnScopeId: "t1",
      channelState: { state: "sending" },
    };
    const activeSession = {
      sessionId: "s1",
      messages: [messageItem, { role: "assistant", pending: false }],
    };
    const stateSnapshot = {
      ...createInitialSessionRunState(),
      sessionId,
      state: FrontendRunState.PROCESSING,
      dialogProcessId: "dp1",
      turnScopeId: "t1",
    };
    expect(
      resolveSessionRunStateForMessage({ stateSnapshot, messageItem, activeSession }),
    ).toBeNull();
    expect(
      resolveSessionRunMessageRuntimePatch({ stateSnapshot, messageItem, activeSession }),
    ).toEqual({ action: "none" });
  },
);

it.each(["stop_completed", "processing_failed", "completion_failed"])(
  "renders identical %s thinking duration from live resolution and reconnect snapshot",
  async (state) => {
    const live = reactive(createTurnRuntimeRegistryState());
    const hydrated = reactive(createTurnRuntimeRegistryState());
    const identity = { sessionId: "s1", turnScopeId: "t1", dialogProcessId: "dp1" };
    const messageItem = { ...identity, role: "assistant", pending: true };
    const panel = (registry) =>
      mount(
        defineComponent({
          setup() {
            const runtime = useThinkingRuntime({ messageItem }, () =>
              selectTurnMessageRuntime(registry, identity),
            );
            return () => h("span", runtime.getThinkingDurationLabel());
          },
        }),
      );
    expect(lifecycle(live).applied).toBe(true);
    const livePanel = panel(live);
    let replayPanel;
    try {
      const thinkingFinishedAt = "2026-01-01T00:00:02.000Z";
      if (state === "completion_failed") {
        expect(
          applyTurnTimingSnapshot(live, {
            sessionId: "s1",
            turnTimings: [{ turnScopeId: "t1", dialogProcessId: "dp1", thinkingFinishedAt }],
          }).applied,
        ).toBe(true);
      }
      const resolved = settleTerminal(live, {
        state,
        finishedAt: "2026-01-01T00:00:09.000Z",
      });
      expect(resolved.applied).toBe(true);
      expect(
        applyTurnLifecycleSnapshot(
          hydrated,
          snapshot({
            activeTurn: null,
            activeTurnScopeId: "",
            sequence: 100,
            recentTerminalTurns: [
              {
                turnScopeId: "t1",
                dialogProcessId: "dp1",
                state,
                finishedAt: "2026-01-01T00:00:09.000Z",
                ...(state === "completion_failed" ? { thinkingFinishedAt } : {}),
              },
            ],
          }),
        ).applied,
      ).toBe(true);
      replayPanel = panel(hydrated);
      await livePanel.vm.$nextTick();
      const expected = state === "completion_failed" ? "00:02" : "00:09";
      expect(livePanel.text()).toBe(expected);
      expect(replayPanel.text()).toBe(expected);
      expect(selectTurnMessageRuntime(live, identity).running).toBe(false);
      expect(selectTurnMessageRuntime(hydrated, identity).running).toBe(false);
    } finally {
      livePanel.unmount();
      replayPanel?.unmount();
    }
  },
);

it("uses the authoritative finish time for both event and snapshot retention", () => {
  const live = createTurnRuntimeRegistryState();
  const hydrated = createTurnRuntimeRegistryState();
  const finishedAt = "2026-01-01T00:00:01.000Z";
  const resolved = settleTerminal(live, { turnScopeId: "old", finishedAt });
  expect(resolved.applied).toBe(true);
  expect(resolved.turn.finishedAtMs).toBe(Date.parse(finishedAt));
  const document = snapshot({
    activeTurn: null,
    activeTurnScopeId: "",
    sequence: 100,
    recentTerminalTurns: [
      {
        turnScopeId: "old",
        dialogProcessId: "dp1",
        state: "completed",
        finishedAt,
        updatedAt: "2026-01-01T00:00:03.000Z",
      },
    ],
  });
  expect(applyTurnLifecycleSnapshot(hydrated, document).applied).toBe(true);
  expect(hydrated.sessions.s1.turns.old.finishedAtMs).toBe(resolved.turn.finishedAtMs);
  for (const registry of [live, hydrated]) {
    settleTerminal(registry, {
      turnScopeId: "latest",
      dialogProcessId: "dp-latest",
      sequence: 101,
      finishedAt: "2026-01-01T00:00:04.000Z",
    });
    expect(
      pruneTerminalTurns(registry, {
        sessionId: "s1",
        referencedTurnScopeIds: [],
        maxAgeMs: 1500,
        nowMs: Date.parse("2026-01-01T00:00:04.000Z"),
      }).removedTurnScopeIds,
    ).toEqual(["old"]);
  }
});
