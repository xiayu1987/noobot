/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createJournalCommitter } from "../src/journal-committer.js";

function fixture({ persisted = 0, failureAt, acknowledgements = true } = {}) {
  const owner = {
    head: { sequence: 0 },
    receipts: [],
    root: "journal",
    lockPath: "lock",
    work: {},
    failure: null,
  };
  const events = [];
  const failure = new Error("injected storage failure");
  const commit = createJournalCommitter({
    async withPublicationLock(lock, operation) {
      assert.equal(lock, owner.lockPath);
      events.push("lock");
      try {
        return await operation();
      } finally {
        events.push("unlock");
        if (failureAt === "unlock") throw failure;
      }
    },
    async readHead() {
      return { sequence: persisted };
    },
    validateHead(head, resident) {
      assert.ok(head.sequence >= resident.sequence);
    },
    async recoverReceipts() {
      events.push("recover");
      return ["persisted receipt"];
    },
    async plan(_owner, { head, previousReceipts }) {
      events.push("plan");
      if (failureAt === "plan") throw failure;
      return {
        head: { sequence: head.sequence + 1 },
        receipts: [...previousReceipts, "new receipt"],
      };
    },
    async publish(_owner, head, plan) {
      events.push("publish");
      assert.equal(owner.head.sequence, 0);
      assert.equal(plan.head.sequence, head.sequence + 1);
      if (failureAt === "publish") throw failure;
    },
    hasAcknowledgements: () => acknowledgements,
    uncertainError: (cause) => new Error("commit uncertain", { cause }),
  });
  return { owner, commit, events, failure };
}

test("refreshes external commits under the publication lock before planning", async () => {
  const { owner, commit, events } = fixture({ persisted: 3 });
  const plan = await commit(owner, []);
  assert.deepEqual(events, ["lock", "recover", "plan", "publish", "unlock"]);
  assert.equal(owner.head.sequence, 4);
  assert.equal(owner.head, plan.head);
  assert.deepEqual(owner.receipts, ["persisted receipt", "new receipt"]);
});

for (const failureAt of ["plan", "publish", "unlock"]) {
  test(`failure at ${failureAt} leaves resident state unchanged and preserves the cause`, async () => {
    const { owner, commit, failure } = fixture({ failureAt });
    const resident = owner.head;
    await assert.rejects(commit(owner, []), (error) =>
      failureAt === "plan" ? error === failure : error.cause === failure,
    );
    assert.equal(owner.head, resident);
    assert.deepEqual(owner.receipts, []);
  });
}

test("does not convert an owner failure or an unacknowledged rejection to uncertain", async () => {
  for (const acknowledgements of [true, false]) {
    const { owner, commit, failure } = fixture({ failureAt: "publish", acknowledgements });
    if (acknowledgements) owner.failure = failure;
    await assert.rejects(commit(owner, []), (error) => error === failure);
  }
});

test("unchanged publication reuses receipts without recovery I/O", async () => {
  const { owner, commit, events } = fixture();
  await commit(owner, []);
  assert.deepEqual(events, ["lock", "plan", "publish", "unlock"]);
});
