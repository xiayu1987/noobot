/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PartitionJournal } from "../../src/session/partition-storage/partition-journal.js";
import { openPartitionSessionReader } from "../../src/session/partition-storage/partition-session-reader.js";
import { observeStorageIo } from "../helpers/storage-io-observation.js";
import { PartitionSessionTransactions } from "../../src/session/partition-storage/partition-session-transactions.js";
import { PartitionTransactions } from "../../src/session/partition-storage/partition-transactions.js";
import { checkPartitionMessageStorage } from "../../src/session/partition-storage/partition-message-record.js";
import {
  readPartitionLifecycleHeader,
  readPartitionLifecycleTurnWindow,
} from "@noobot/session-protocol/partition-session-state";
import {
  createMessageCase,
  message,
  openTestMessages,
  prepare,
} from "./partition-session-messages.test-helpers.js";

async function seedExecutions(journal, sessionId, count) {
  const repository = openTestMessages(journal, sessionId);
  for (let index = 0; index < count; index += 1) {
    const turnScopeId = `turn-${index}`;
    const dialogProcessId = `dialog-${index}`;
    const steps = [
      [
        "turn.action_accepted",
        "action",
        {
          action: "send",
          presentationMessageId: `presentation-${index}`,
          executionId: `agent:${turnScopeId}`,
          executionKind: "agent",
          rootExecutionId: `agent:${turnScopeId}`,
        },
      ],
      ["turn.processing_started", "processing", {}],
      ["turn.processing_completed", "completion", { completionCommitId: `${index}:completed` }],
      [
        "turn.completed",
        "completion",
        {
          commandId: `${index}:completed`,
          terminalStatus: { command: "completed" },
        },
      ],
    ];
    for (const [eventType, phase, extra] of steps) {
      const commandId = `${index}:${eventType}`;
      const outcome = await repository.commit(
        await prepare(journal, repository, commandId, {
          timings:
            eventType === "turn.action_accepted"
              ? [{ turnScopeId, dialogProcessId, modelLoopRound: 1 }]
              : [],
          messages:
            eventType === "turn.action_accepted"
              ? [
                  {
                    ...message(sessionId, `message-${index}`),
                    turnScopeId,
                    dialogProcessId,
                    modelName: "model-" + "x".repeat(2048),
                  },
                ]
              : [],
          turnTransition: {
            sessionId,
            dialogProcessId,
            turnScopeId,
            commandId,
            causationId: commandId,
            eventType,
            phase,
            ...extra,
          },
        }),
      );
      assert.equal(
        outcome.result.turnTransition.applied,
        true,
        JSON.stringify({ eventType, ...outcome.result.turnTransition }),
      );
    }
  }
  return repository;
}

test("lifecycle windows resume complete anchor and timing records within real I/O budgets", async (context) => {
  const { journal, root, sessionId } = await createMessageCase(context, {
    pageBytes: 16384,
    transactionBytes: 16384,
  });
  await seedExecutions(journal, sessionId, 17);
  await journal.close();
  const cold = await PartitionJournal.open({ root, sessionId });
  try {
    await cold.usingSnapshot(async (snapshot) => {
      const transactions = new PartitionSessionTransactions(cold, {
        sessionId,
        parentSessionId: "",
      });
      const header = await transactions.read(snapshot, readPartitionLifecycleHeader);
      const keys = Array.from({ length: 17 }, (_, index) => `turn-${index}`);
      const pages = [];
      const { result, work } = await observeStorageIo(root, async (readBytes) => {
        const records = [];
        while (records.length < keys.length) {
          const before = readBytes();
          const selected = keys.slice(records.length, records.length + snapshot.limits.pageRecords);
          const page = await transactions.read(snapshot, (read, scope, { generation }) =>
            readPartitionLifecycleTurnWindow(read, snapshot, selected, {
              header,
              checkMessage: (record, messageUid) =>
                checkPartitionMessageStorage(record, { snapshot, scope, messageUid, generation }),
            }),
          );
          const bytes = readBytes() - before;
          assert.ok(page.length > 0);
          assert.ok(bytes <= snapshot.limits.queryReadBytes);
          pages.push({ length: page.length, readBytes: bytes });
          records.push(...page);
        }
        return records;
      });
      assert.ok(pages[0].length < snapshot.limits.pageRecords);
      assert.deepEqual(
        result.map(({ turn }) => turn.turnScopeId),
        keys,
      );
      assert.deepEqual(
        result.map(({ firstMessageOrdinal }) => firstMessageOrdinal),
        keys.map((key, index) => index + 1),
      );
      assert.deepEqual(
        result.map(({ timing }) => timing),
        keys.map((turnScopeId, index) => ({
          turnScopeId,
          dialogProcessId: `dialog-${index}`,
          modelLoopRound: 1,
        })),
      );
      assert.equal(work.writeBytes, 0);
      assert.equal(work.renames, 0);
      context.diagnostic(JSON.stringify({ queryReadBytes: snapshot.limits.queryReadBytes, pages }));
    });
  } finally {
    await cold.close();
  }
});

test("execution source reads valid large anchors within collection budgets without writes", async (context) => {
  const { journal, root, sessionId } = await createMessageCase(context, {
    pageBytes: 16384,
    transactionBytes: 16384,
  });
  await seedExecutions(journal, sessionId, 17);
  await journal.close();
  const cold = await PartitionJournal.open({ root, sessionId });
  try {
    await using reader = await openPartitionSessionReader({
      journal: cold,
      sessionId,
      parentSessionId: "",
    });
    const enumerate = context.mock.method(
      PartitionTransactions.prototype,
      "readKeysByCollection",
      () => assert.fail("Explicit turn selection must not enumerate lifecycle keys"),
    );
    try {
      const selected = await observeStorageIo(root, () =>
        reader.readTurnStatePage(["missing", "turn-16"]),
      );
      assert.deepEqual(
        selected.result.map((turn) => turn?.executionId ?? null),
        [null, "agent:turn-16"],
      );
      assert.equal(selected.work.writeBytes, 0);
      assert.equal(selected.work.renames, 0);
    } finally {
      enumerate.mock.restore();
    }
    const { result, work } = await observeStorageIo(root, () => reader.readExecutionSource());
    assert.equal(result.turns.length, 17);
    assert.deepEqual(
      result.turns.map(({ executionId }) => executionId).sort(),
      Array.from({ length: 17 }, (_, index) => `agent:turn-${index}`).sort(),
    );
    assert.equal(work.writeBytes, 0);
    assert.equal(work.renames, 0);
    await cold.usingSnapshot(async (snapshot) => {
      const keys = [
        "missing-first",
        ...Array.from({ length: 17 }, (_, index) => `turn-${index}`),
        "missing-last",
      ];
      const observed = [];
      let truncated = false;
      while (observed.length < keys.length) {
        const selected = keys.slice(observed.length, observed.length + snapshot.limits.pageRecords);
        const page = await reader.readTurnStatePage(selected);
        assert.ok(page.length > 0);
        if (page.length < selected.length) truncated = true;
        observed.push(...page.map((state) => state?.turnScopeId ?? null));
      }
      assert.equal(truncated, true);
      assert.deepEqual(observed, [null, ...keys.slice(1, -1), null]);
    });
  } finally {
    await cold.close();
  }
});
