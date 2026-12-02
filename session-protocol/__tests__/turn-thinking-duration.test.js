/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { resolveTurnThinkingDurationMs } from "../src/index.js";

const startedAt = "2026-12-02T00:00:00.000Z";
const thinkingFinishedAt = "2026-12-02T00:00:05.000Z";
const finishedAt = "2026-12-02T00:00:09.000Z";
const nowMs = Date.parse("2026-12-02T00:00:30.000Z");

test("thinking interval ends at the earliest recorded boundary, independent of running state", () => {
  for (const running of [true, false]) {
    for (const boundaries of [
      { thinkingFinishedAt },
      { finishedAt: thinkingFinishedAt },
      { thinkingFinishedAt, finishedAt },
      { thinkingFinishedAt: finishedAt, finishedAt: thinkingFinishedAt },
    ]) {
      assert.equal(
        resolveTurnThinkingDurationMs({ startedAt, ...boundaries, nowMs, running }),
        5000,
      );
    }
  }
});

test("a terminated turn needs neither processing completion nor a server clock to have duration", () => {
  assert.equal(resolveTurnThinkingDurationMs({ startedAt, finishedAt }), 9000);
  assert.equal(resolveTurnThinkingDurationMs({ startedAt, finishedAt: startedAt }), 0);
});

test("postprocessing or a later failure cannot extend completed thinking", () => {
  const turn = Object.freeze({ startedAt, thinkingFinishedAt, finishedAt });
  assert.equal(resolveTurnThinkingDurationMs(turn), 5000);
  assert.equal(
    resolveTurnThinkingDurationMs({ ...turn, finishedAt: new Date(nowMs).toISOString() }),
    5000,
  );
  assert.deepEqual(turn, { startedAt, thinkingFinishedAt, finishedAt });
});

test("only an open running interval uses the observed server clock", () => {
  assert.equal(resolveTurnThinkingDurationMs({ startedAt, running: true, nowMs }), 30000);
  assert.equal(resolveTurnThinkingDurationMs({ startedAt, running: false, nowMs }), null);
  assert.equal(resolveTurnThinkingDurationMs({ startedAt, running: true }), null);
  assert.equal(
    resolveTurnThinkingDurationMs({ startedAt, running: true, nowMs: Date.parse(startedAt) - 1 }),
    null,
  );
});

test("missing authority facts remain unknown, never inferred from message or transport times", () => {
  assert.equal(resolveTurnThinkingDurationMs(), null);
  assert.equal(resolveTurnThinkingDurationMs({ finishedAt, nowMs }), null);
  assert.equal(
    resolveTurnThinkingDurationMs({
      messageStartedAt: startedAt,
      messageFinishedAt: finishedAt,
      channelStartedAt: startedAt,
      channelFinishedAt: finishedAt,
      cachedStartedAt: startedAt,
      cachedFinishedAt: finishedAt,
      nowMs,
    }),
    null,
  );
});

test("malformed authority facts and reversed boundaries are explicit protocol errors", () => {
  for (const input of [
    { startedAt: "invalid" },
    { startedAt, thinkingFinishedAt: "invalid" },
    { startedAt, finishedAt: "invalid" },
    { startedAt, finishedAt: "2026-12-01T23:59:59.000Z" },
    { startedAt, thinkingFinishedAt: "2026-12-01T23:59:59.000Z", finishedAt },
    { startedAt, running: true, nowMs: Number.NaN },
  ]) {
    assert.throws(() => resolveTurnThinkingDurationMs(input), {
      code: "SESSION_TURN_TIMING_INVALID",
    });
  }
});
