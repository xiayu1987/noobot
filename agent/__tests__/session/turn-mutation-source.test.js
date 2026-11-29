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
    readLifecycleHead: async () => ({ activeTurnScopeId: "active", sequence: 9 }),
    readTurnState: async (scope) => (scope === "current" ? null : { turnScopeId: scope }),
    readCommand: async () => ({ turnScopeId: "active", commandId: "command" }),
    readFirstTurnMessage: async () => ({ role: "user", content: "input" }),
    readTurnTiming: async () => ({ turnScopeId: "current", startedAt: 123 }),
    ...overrides,
  };
}

test("turn mutation reads independent snapshot facts concurrently and deduplicates dependent turns", async () => {
  const base = fixture();
  const pending = [];
  const scopes = [];
  const reader = Object.fromEntries(
    Object.entries(base).map(([name, read]) => [
      name,
      (...args) => {
        if (name === "readTurnState" && args[0] !== "current") {
          scopes.push(args[0]);
          return read(...args);
        }
        return new Promise((resolve) => pending.push(() => resolve(read(...args))));
      },
    ]),
  );
  const result = readTurnMutationSource(reader, {
    turnScopeId: "current",
    commandId: "command",
    continuationSource: { turnScopeId: "continued" },
  });
  await Promise.resolve();
  assert.equal(pending.length, 6);
  for (const release of pending.reverse()) release();
  const source = await result;
  assert.deepEqual(scopes, ["active", "continued"]);
  assert.equal(source.aggregateVersion, 7);
  assert.deepEqual(source.messages, [{ role: "user", content: "input" }]);
  assert.deepEqual(source.turnTimings, [{ turnScopeId: "current", startedAt: 123 }]);
  assert.deepEqual(source.turnLifecycle.turns, {
    active: { turnScopeId: "active" },
    continued: { turnScopeId: "continued" },
  });
  assert.deepEqual(source.turnLifecycle.commandReceipts, [
    { turnScopeId: "active", commandId: "command" },
  ]);
});

for (const synchronous of [false, true]) {
  test(`turn mutation drains independent reads before propagating errors (sync=${synchronous})`, async () => {
    const failure = new Error("read failed");
    let release;
    let drained = false;
    const blocked = new Promise((resolve) => {
      release = resolve;
    });
    const dependent = [];
    const reader = fixture({
      readMetadata: () => {
        if (synchronous) throw failure;
        return Promise.reject(failure);
      },
      readTurnTiming: async () => {
        await blocked;
        drained = true;
        return null;
      },
      readTurnState: async (scope) => {
        dependent.push(scope);
        return null;
      },
    });
    let settled = false;
    const result = readTurnMutationSource(reader, { turnScopeId: "current" });
    const checked = assert.rejects(result, (error) => {
      settled = true;
      assert.equal(drained, true);
      return error === failure;
    });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(settled, false);
    release();
    await checked;
    assert.deepEqual(dependent, ["current"]);
  });
}

test("turn mutation uses the stored continuation and skips absent command lookups", async () => {
  const scopes = [];
  const source = await readTurnMutationSource(
    fixture({
      readLifecycleHead: async () => ({ activeTurnScopeId: "current" }),
      readTurnState: async (scope) => {
        scopes.push(scope);
        return { turnScopeId: scope, continuationSource: { turnScopeId: "stored" } };
      },
      readCommand: () => {
        assert.fail("no command identity supplied");
      },
      readFirstTurnMessage: async () => ({ role: "assistant" }),
      readTurnTiming: async () => null,
    }),
    { turnScopeId: "current", continuationSource: { turnScopeId: "ignored" } },
  );
  assert.deepEqual(scopes, ["current", "stored"]);
  assert.deepEqual(source.messages, []);
  assert.deepEqual(source.turnTimings, []);
  assert.deepEqual(source.turnLifecycle.commandReceipts, []);
});
