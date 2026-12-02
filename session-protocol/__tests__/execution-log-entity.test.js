/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  bindExecutionLogIdentity,
  normalizeExecutionLogEntity,
  prepareExecutionLogRecord,
  encodeExecutionLogBatch,
} from "../src/index.js";

test("canonical execution entities retain admitted identity across normalization and scope binding", () => {
  const canonical = normalizeExecutionLogEntity({
    dialogProcessId: "d1",
    userId: "u1",
    sessionId: "s1",
    parentSessionId: "parent",
    data: { value: "original" },
    ts: "2026-11-15T00:00:00.000Z",
  });
  const { record } = prepareExecutionLogRecord(canonical);
  assert.strictEqual(normalizeExecutionLogEntity(record), record);
  assert.strictEqual(bindExecutionLogIdentity(record, { userId: "u1", sessionId: "s1" }), record);
  assert.strictEqual(bindExecutionLogIdentity(record, { parentSessionId: "parent" }), record);
  const rebound = bindExecutionLogIdentity(record, { parentSessionId: "resolved" });
  assert.notStrictEqual(rebound, record);
  assert.equal(record.parentSessionId, "parent");
  assert.equal(JSON.parse(encodeExecutionLogBatch([rebound])[0].line).parentSessionId, "resolved");
  assert.throws(() => bindExecutionLogIdentity(record, { data: {} }), TypeError);
});

test("execution normalization removes extra fields, retains timestamp validation and is idempotent", () => {
  const normalized = normalizeExecutionLogEntity({
    dialogProcessId: " d1 ",
    event: " event ",
    extra: true,
    ts: "2026-11-15T00:00:00.000Z",
  });
  assert.equal(normalized.dialogProcessId, "d1");
  assert.equal(normalized.event, "event");
  assert.equal(Object.hasOwn(normalized, "extra"), false);
  assert.strictEqual(normalizeExecutionLogEntity(normalized), normalized);
  assert.throws(() => normalizeExecutionLogEntity({ ts: "invalid" }), TypeError);
});
