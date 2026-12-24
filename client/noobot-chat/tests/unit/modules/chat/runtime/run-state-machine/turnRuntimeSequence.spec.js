/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import {
  resolveLatestContinuableStoppedTurn,
  resolveLatestStoppedTurn,
  selectCurrentTurnRuntime,
  selectTurnMessageRuntime,
} from "../../../../../../src/modules/chat/runtime/run-state-machine/turnRuntimeRegistry.js";
import {
  reduceTurnRuntimeEvent as reduceNormalizedTurnRuntimeEvent,
  TURN_TRANSITION_REASON,
} from "../../../../../../src/modules/chat/runtime/run-state-machine/turnReducer.js";
import { SESSION_RUN_EVENT } from "../../../../../../src/modules/chat/runtime/run-state-machine/constants.js";
import { TURN_EVENT, TURN_PHASE, TURN_STATE } from "@noobot/session-protocol";
import { sessionRunEventFixture } from "../../helpers/sessionRunEventFixture.js";

const reduceTurnRuntimeEvent = (current, rawEvent) =>
  reduceNormalizedTurnRuntimeEvent(current, sessionRunEventFixture(rawEvent, current));

function registryWith(turns) {
  return {
    sessions: {
      s1: {
        activeTurnScopeId: "",
        turns: Object.fromEntries(
          turns.map((turn) => [turn.turnScopeId, { sessionId: "s1", ...turn }]),
        ),
      },
    },
  };
}

describe("turn runtime sequence", () => {
  it("requires a message runtime identity object", () => {
    expect(() => selectTurnMessageRuntime(registryWith([]))).toThrow(TypeError);
  });

  it("keeps time ordering and stable ties among continuable turns", () => {
    const registry = registryWith([
      { turnScopeId: "older", terminal: "user_stopped", lifecycleSeq: 5, finishedAtMs: 1 },
      { turnScopeId: "first", terminal: "user_stopped", lifecycleSeq: 5, finishedAtMs: 2 },
      { turnScopeId: "tie", terminal: "user_stopped", lifecycleSeq: 5, finishedAtMs: 2 },
      { turnScopeId: "lower-sequence", terminal: "user_stopped", lifecycleSeq: 4, finishedAtMs: 9 },
    ]);
    const before = Object.keys(registry.sessions.s1.turns);
    expect(resolveLatestContinuableStoppedTurn(registry, "s1")).toBe(
      registry.sessions.s1.turns.first,
    );
    expect(Object.keys(registry.sessions.s1.turns)).toEqual(before);
  });

  it("excludes consumed turns regardless of continuation insertion order", () => {
    const stopped = (turnScopeId, lifecycleSeq, extra = {}) => ({
      turnScopeId,
      lifecycleSeq,
      terminal: "user_stopped",
      finishedAtMs: 1,
      ...extra,
    });
    const turns = [
      stopped("available", 1),
      stopped("linked", 9, { continuedByTurnScopeId: "successor" }),
      stopped("consumed", 10),
      { turnScopeId: "successor", continuationSource: { turnScopeId: "consumed" } },
    ];
    for (const ordered of [turns, [...turns].reverse()]) {
      const registry = registryWith(ordered);
      expect(resolveLatestContinuableStoppedTurn(registry, "s1")?.turnScopeId).toBe("available");
      expect(resolveLatestContinuableStoppedTurn(registry, "missing")).toBeNull();
      delete registry.sessions.s1.turns.available;
      expect(resolveLatestContinuableStoppedTurn(registry, "s1")).toBeNull();
    }
  });

  it("orders turns by lifecycle sequence only", () => {
    const registry = registryWith([
      { turnScopeId: "older", state: "processing", lifecycleSeq: 0, seq: 99, updatedAtMs: 1 },
      { turnScopeId: "newer", state: "processing", lifecycleSeq: 5, updatedAtMs: 1 },
    ]);
    expect(selectCurrentTurnRuntime(registry, "s1")?.turnScopeId).toBe("newer");
  });

  it("selects the most recently observed turn and preserves insertion-order ties", () => {
    const turns = [
      { turnScopeId: "first", commandPending: true, lifecycleSeq: 5, updatedAtMs: 10 },
      { turnScopeId: "tie", state: "processing", lifecycleSeq: 5, updatedAtMs: 10 },
      { turnScopeId: "newer", terminal: "completed", lifecycleSeq: 5, updatedAtMs: 11 },
      { turnScopeId: "lower-sequence", state: "processing", lifecycleSeq: 4, updatedAtMs: 100 },
    ];
    const registry = registryWith(turns);
    expect(selectCurrentTurnRuntime(registry, "s1")).toBe(registry.sessions.s1.turns.newer);
    const tiedRegistry = registryWith(turns.slice(0, 2).reverse());
    expect(selectCurrentTurnRuntime(tiedRegistry, "s1")).toBe(tiedRegistry.sessions.s1.turns.tie);
  });

  it("selects stopped turns by finish time and retains the first equal-time turn", () => {
    const turns = [
      { turnScopeId: "first", terminal: "user_stopped", finishedAtMs: 10 },
      { turnScopeId: "tie", terminal: "user_stopped", finishedAtMs: 10 },
      { turnScopeId: "newest", terminal: "user_stopped", finishedAtMs: 11 },
    ];
    const registry = registryWith(turns);
    expect(resolveLatestStoppedTurn(registry, "s1")).toBe(registry.sessions.s1.turns.newest);
    const tiedRegistry = registryWith(turns.slice(0, 2).reverse());
    expect(resolveLatestStoppedTurn(tiedRegistry, "s1")).toBe(tiedRegistry.sessions.s1.turns.tie);
    expect(resolveLatestStoppedTurn(registryWith([]), "s1")).toBeNull();
  });

  it("orders stopped turns by lifecycle sequence only", () => {
    const registry = registryWith([
      { turnScopeId: "older", terminal: "user_stopped", lifecycleSeq: 0, seq: 99, finishedAtMs: 1 },
      { turnScopeId: "newer", terminal: "user_stopped", lifecycleSeq: 5, finishedAtMs: 1 },
    ]);
    expect(resolveLatestContinuableStoppedTurn(registry, "s1")?.turnScopeId).toBe("newer");
  });

  it("tracks lifecycle sequence without a duplicate turn seq", () => {
    const identity = { sessionId: "s1", turnScopeId: "t1", dialogProcessId: "dp1" };
    const accepted = reduceTurnRuntimeEvent(null, {
      updatedAt: "2026-01-01T00:00:00.000Z",
      ...identity,
      type: SESSION_RUN_EVENT.BACKEND_TURN_LIFECYCLE,
      eventType: TURN_EVENT.ACTION_ACCEPTED,
      state: TURN_STATE.ACTION_REQUESTING,
      phase: TURN_PHASE.ACTION,
      action: "send",
      seq: 4,
    });
    expect(accepted.applied).toBe(true);
    expect(accepted.next.lifecycleSeq).toBe(4);
    expect(accepted.next).not.toHaveProperty("seq");
    expect(
      reduceTurnRuntimeEvent(accepted.next, {
        ...identity,
        type: SESSION_RUN_EVENT.BACKEND_TURN_LIFECYCLE,
        eventType: TURN_EVENT.ACTION_ACCEPTED,
        state: TURN_STATE.ACTION_REQUESTING,
        phase: TURN_PHASE.ACTION,
        action: "send",
        seq: 3,
      }),
    ).toMatchObject({ applied: false, reason: TURN_TRANSITION_REASON.STALE_SEQUENCE });
  });
});
