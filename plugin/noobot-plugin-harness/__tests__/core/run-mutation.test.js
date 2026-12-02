/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { tryAcquireDescriptorLock } from "@noobot/platform-compatibility/descriptor-lock";
import { withHarnessRunsMutation, harnessRunsDirectory } from "../../src/store/run-mutation.js";

async function workspace(t) {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "harness-mutation-"));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  return base;
}

function gate() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("workspace mutations execute FIFO under the descriptor lock and continue after failure", async (t) => {
  const base = await workspace(t);
  const entered = [];
  const failure = new Error("mutation failed");
  let active = 0;
  const results = await Promise.allSettled(
    Array.from({ length: 16 }, (_, index) =>
      withHarnessRunsMutation(base, async () => {
        assert.equal(active++, 0);
        entered.push(index);
        const handle = await fs.open(
          path.join(path.dirname(harnessRunsDirectory(base)), ".runs-mutation.lock"),
          "a+",
        );
        try {
          assert.equal(await tryAcquireDescriptorLock(handle), false);
        } finally {
          await handle.close();
          active--;
        }
        if (index === 3) throw failure;
        return index;
      }),
    ),
  );
  assert.deepEqual(
    entered,
    Array.from({ length: 16 }, (_, index) => index),
  );
  assert.equal(results[3].reason, failure);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 15);
});

test("cancelled waiter cannot enter or release the active mutation; workspaces are independent", async (t) => {
  const base = await workspace(t);
  const other = await workspace(t);
  const entered = gate();
  const release = gate();
  const first = withHarnessRunsMutation(base, async () => {
    entered.resolve();
    await release.promise;
  });
  await entered.promise;
  const controller = new AbortController();
  let cancelledEntered = false;
  const cancelled = withHarnessRunsMutation(
    base,
    () => {
      cancelledEntered = true;
    },
    {
      signal: controller.signal,
    },
  );
  controller.abort();
  await assert.rejects(cancelled, { name: "AbortError" });
  let nextEntered = false;
  const next = withHarnessRunsMutation(base, () => {
    nextEntered = true;
  });
  await withHarnessRunsMutation(other, () => {
    assert.equal(nextEntered, false);
    assert.equal(cancelledEntered, false);
  });
  release.resolve();
  await Promise.all([first, next]);
  assert.equal(nextEntered, true);
  assert.equal(cancelledEntered, false);
});

test("queue timeout rejects without releasing an earlier writer or blocking later work", async (t) => {
  const base = await workspace(t);
  const entered = gate();
  const release = gate();
  const first = withHarnessRunsMutation(base, async () => {
    entered.resolve();
    await release.promise;
  });
  await entered.promise;
  try {
    await assert.rejects(
      withHarnessRunsMutation(base, () => assert.fail("expired mutation entered")),
      { code: "HARNESS_RUNS_BUSY" },
    );
  } finally {
    release.resolve();
    await first;
  }
  await withHarnessRunsMutation(base, () => {});
});
