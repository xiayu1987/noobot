/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { partitionCollectionReadMinimumBytes } from "@noobot/session-protocol/partition-journal";
import { PartitionJournal } from "../../src/session/partition-storage/partition-journal.js";
import { observeStorageIo } from "../helpers/storage-io-observation.js";
import {
  createMessageCase,
  message,
  openTestMessages,
  prepare,
} from "./partition-session-messages.test-helpers.js";

test("minimum admitted timing budget truncates real log reads and resumes without lost slots", async (t) => {
  const unit = 1024 * 1024;
  const { journal, root, sessionId } = await createMessageCase(t, {
    pageBytes: 4 * unit,
    pageRecords: 128,
    transactionBytes: 4 * unit,
    partitionBytes: 16 * unit,
    queueBytes: 16 * unit,
    batchBytes: 8 * unit,
    receiptBytes: 8 * unit,
    entityProjectionBytes: 8 * unit,
    quotaBytes: 1024 * unit,
  });
  const expected = [];
  const repository = openTestMessages(journal, sessionId);
  const modelName = "model-" + "x".repeat(unit);
  for (let index = 0; index < 128; index += 1) {
    const identity = { dialogProcessId: `dialog-${index}`, turnScopeId: `turn-${index}` };
    const timing = { ...identity, modelLoopRound: 1 };
    await repository.commit(
      await prepare(journal, repository, `seed-${index}`, {
        messages: [{ ...message(sessionId, `message-${index}`), ...identity, modelName }],
        timings: [timing],
      }),
    );
    expected.push(timing);
  }
  await journal.close();
  const cold = await PartitionJournal.open({ root, sessionId });
  try {
    const reader = openTestMessages(cold, sessionId);
    const head = cold.head;
    await cold.usingSnapshot(async (snapshot) => {
      assert.equal(
        snapshot.limits.queryReadBytes,
        partitionCollectionReadMinimumBytes(snapshot.limits),
      );
      const pages = [];
      const observed = await observeStorageIo(root, async (readBytes) => {
        const result = [];
        while (result.length < expected.length) {
          const before = readBytes();
          const page = await reader.readTurnTimingWindow({
            snapshot,
            turnScopeIds: expected.slice(result.length).map(({ turnScopeId }) => turnScopeId),
          });
          assert.ok(page.length > 0);
          assert.ok(readBytes() - before <= snapshot.limits.queryReadBytes);
          assert.ok(Buffer.byteLength(JSON.stringify(page)) < snapshot.limits.pageBytes);
          pages.push({ length: page.length, readBytes: readBytes() - before });
          result.push(...page);
        }
        return result;
      });
      assert.ok(pages.length > 1, JSON.stringify(pages));
      assert.ok(pages[0].readBytes > snapshot.limits.queryReadBytes - 2 * unit);
      assert.deepEqual(observed.result, expected);
      assert.equal(observed.work.writeBytes, 0);
      assert.equal(observed.work.renames, 0);
      t.diagnostic(
        JSON.stringify({
          queryReadBytes: snapshot.limits.queryReadBytes,
          pages,
          readBytes: observed.work.readBytes,
        }),
      );
    });
    assert.equal(cold.head, head);
  } finally {
    await cold.close();
  }
});
