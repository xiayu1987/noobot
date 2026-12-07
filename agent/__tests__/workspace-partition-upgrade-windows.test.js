/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  commitPartitionUpgradeWindow,
  rebuildPartitionUpgradeWindows,
} from "../src/workspace-lifecycle/partition-upgrade-windows.js";

const context = { journal: { head: { limits: { pageRecords: 4 } } } };

for (const code of ["SESSION_TRANSACTION_BUDGET", "SESSION_QUERY_BUDGET"]) {
  test(`upgrade windows split ${code} without skipping or replaying successful ranges`, async () => {
    const visited = [];
    const attempts = [];
    await rebuildPartitionUpgradeWindows(context, {
      count: 7,
      async rebuild(received, after, limit) {
        assert.equal(received, context);
        attempts.push([after, limit]);
        if (limit > 2) throw Object.assign(new Error("budget"), { code });
        for (let offset = 0; offset < limit; offset += 1) visited.push(after + offset);
      },
    });
    assert.deepEqual(attempts, [
      [0, 4],
      [0, 2],
      [2, 2],
      [4, 3],
      [4, 1],
      [5, 2],
    ]);
    assert.deepEqual(visited, [0, 1, 2, 3, 4, 5, 6]);
  });
}

for (const code of ["SESSION_STORAGE_CORRUPT", "SESSION_TRANSACTION_BUDGET"]) {
  test(`upgrade windows surface ${code} at an indivisible range`, async () => {
    const failure = Object.assign(new Error("blocked"), { code });
    let attempts = 0;
    await assert.rejects(
      rebuildPartitionUpgradeWindows(context, {
        count: 1,
        async rebuild() {
          attempts += 1;
          throw failure;
        },
      }),
      (error) => error === failure,
    );
    assert.equal(attempts, 1);
  });
}

test("upgrade windows do not bisect corruption or continue after cancellation", async () => {
  const failure = Object.assign(new Error("corrupt"), { code: "SESSION_STORAGE_CORRUPT" });
  let attempts = 0;
  await assert.rejects(
    rebuildPartitionUpgradeWindows(context, {
      count: 8,
      async rebuild() {
        attempts += 1;
        throw failure;
      },
    }),
    (error) => error === failure,
  );
  assert.equal(attempts, 1);
  const controller = new AbortController();
  const cancellation = new Error("cancelled");
  await assert.rejects(
    rebuildPartitionUpgradeWindows(context, {
      count: 4,
      signal: controller.signal,
      async rebuild() {
        controller.abort(cancellation);
        throw Object.assign(new Error("budget"), { code: "SESSION_QUERY_BUDGET" });
      },
    }),
    (error) => error === cancellation,
  );
});

test("empty upgrades never open a window", async () => {
  await rebuildPartitionUpgradeWindows(context, {
    count: 0,
    rebuild() {
      assert.fail("empty upgrade must not read or commit");
    },
  });
});

test("upgrade commit preserves the transaction protocol and rejects uncommitted outcomes", async () => {
  const scope = { sessionId: "session-1", parentSessionId: "" };
  const snapshot = { epoch: "epoch-1", sequence: 12, sessionId: scope.sessionId };
  const view = { getLatest: () => assert.fail("the upgrade fixture does not read records") };
  const mutations = [{ collection: "metadata", key: "index", owner: null, value: 0 }];
  const prepare = async (...args) => {
    assert.deepEqual(args, [view]);
    return mutations;
  };
  const received = [];
  let status = "committed";
  const upgrade = {
    journal: { head: { epoch: "epoch-2", sequence: 13 } },
    source: { metadata: { ...scope }, scope },
    transactions: {
      async commit(command, handlers) {
        received.push({ command, handlers });
        if (status !== "rejected") {
          await handlers.validateScope(snapshot, view, command.input);
          const prepared = await handlers.prepare(snapshot, view, command.input);
          assert.deepEqual(
            prepared,
            status === "committed"
              ? { action: "commit", mutations, result: null }
              : { action: "abort", result: null },
          );
        }
        return { status };
      },
    },
  };
  await commitPartitionUpgradeWindow(upgrade, snapshot, prepare, "upgrade blocked");
  assert.equal(received[0].command.epoch, "epoch-1");
  assert.equal(received[0].command.expectedGeneration, 12);
  assert.match(received[0].command.operationId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(received[0].command.input, {});
  assert.throws(() => received[0].handlers.validateScope({ ...snapshot, sessionId: "foreign" }), {
    code: "SESSION_STORAGE_CORRUPT",
  });
  status = "aborted";
  await commitPartitionUpgradeWindow(upgrade, snapshot, () => [], "upgrade blocked");
  status = "rejected";
  await assert.rejects(
    commitPartitionUpgradeWindow(upgrade, snapshot, prepare, "upgrade blocked"),
    {
      code: "SESSION_STORAGE_UPGRADE_BLOCKED",
      message: "upgrade blocked",
    },
  );
  assert.equal(new Set(received.map(({ command }) => command.operationId)).size, 3);
});
