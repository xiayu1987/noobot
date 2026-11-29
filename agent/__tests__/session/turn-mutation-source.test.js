/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { readTurnMutationSource } from "../../src/session/services/session-message-service/turn-mutation-source.js";

function fixture(overrides = {}) {
  return {
    readMetadata: async () => ({ aggregateVersion: 7 }),
    readTurnWithFirstMessage: async (scope) => ({
      current: { turnScopeId: scope },
      firstMessage: { role: "user", turnScopeId: scope, content: "input" },
    }),
    ...overrides,
  };
}

test("materializing acceptance reads metadata, current turn and first message concurrently", async () => {
  const base = fixture();
  const pending = [];
  const reader = Object.fromEntries(
    Object.entries(base).map(([name, read]) => [
      name,
      (...args) => new Promise((resolve) => pending.push(() => resolve(read(...args)))),
    ]),
  );
  const result = readTurnMutationSource(reader, "current", true);
  await Promise.resolve();
  assert.equal(pending.length, 2);
  for (const release of pending.reverse()) release();
  const source = await result;
  assert.equal(source.aggregateVersion, 7);
  assert.deepEqual(source.current, { turnScopeId: "current" });
  assert.deepEqual(source.userMessage, {
    role: "user",
    turnScopeId: "current",
    content: "input",
  });
});

for (const synchronous of [false, true]) {
  test(`turn mutation drains independent reads before propagating errors (sync=${synchronous})`, async () => {
    const failure = new Error("read failed");
    let release;
    let drained = false;
    const blocked = new Promise((resolve) => {
      release = resolve;
    });
    const reader = fixture({
      readMetadata: () => {
        if (synchronous) throw failure;
        return Promise.reject(failure);
      },
      readTurnWithFirstMessage: async () => {
        await blocked;
        drained = true;
        return null;
      },
    });
    let settled = false;
    const result = readTurnMutationSource(reader, "current", true);
    const checked = assert.rejects(result, (error) => {
      settled = true;
      assert.equal(drained, true);
      return error === failure;
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(settled, false);
    release();
    await checked;
  });
}

test("a transition without user message materialization reads metadata only", async () => {
  const { readMetadata } = fixture();
  const source = await readTurnMutationSource({ readMetadata }, "current", false);
  assert.deepEqual(source, { aggregateVersion: 7, current: null, userMessage: null });
});
