/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  prepareExecutionLogRecord,
  encodeExecutionLogBatch,
  executionLogByteBudget,
} from "../src/index.js";

test("admission captures immutable JSON once for queue and storage", () => {
  let serializations = 0;
  const source = {
    dialogProcessId: "dp-1",
    data: { values: ["original"] },
    toJSON() {
      serializations += 1;
      return { dialogProcessId: this.dialogProcessId, data: this.data };
    },
  };
  const admitted = prepareExecutionLogRecord(source);
  source.data.values[0] = "changed";
  assert.equal(serializations, 1);
  assert.ok(Object.isFrozen(admitted.record));
  assert.ok(Object.isFrozen(admitted.record.data));
  assert.ok(Object.isFrozen(admitted.record.data.values));
  assert.throws(() => {
    admitted.record.data.values.push("changed");
  }, TypeError);
  assert.strictEqual(prepareExecutionLogRecord(admitted.record).record, admitted.record);
  const [encoded] = encodeExecutionLogBatch([admitted.record]);
  assert.deepEqual(JSON.parse(encoded.line), {
    dialogProcessId: "dp-1",
    data: { values: ["original"] },
  });
  assert.equal(encoded.bytes, admitted.bytes);
  assert.equal(serializations, 1);
});

test("mutable inputs are recaptured and canonical identity is still validated", () => {
  const source = { dialogProcessId: "dp-1", value: "before" };
  const before = prepareExecutionLogRecord(source);
  source.value = "after";
  const after = prepareExecutionLogRecord(source);
  assert.notStrictEqual(before.record, after.record);
  assert.equal(before.record.value, "before");
  assert.equal(after.record.value, "after");
  assert.throws(
    () =>
      prepareExecutionLogRecord({
        dialogProcessId: "dp-1",
        toJSON: () => ({ dialogProcessId: "dp-other" }),
      }),
    { code: "EXECUTION_EVENT_JSONL_CORRUPTED" },
  );
});

test("reusing admitted records never bypasses aggregate byte admission", () => {
  const { batchBytes } = executionLogByteBudget();
  const { record } = prepareExecutionLogRecord({
    dialogProcessId: "dp-1",
    text: "x".repeat(Math.floor(batchBytes / 2)),
  });
  assert.throws(() => encodeExecutionLogBatch([record, record]), {
    code: "EXECUTION_LOG_BATCH_TOO_LARGE",
  });
});
