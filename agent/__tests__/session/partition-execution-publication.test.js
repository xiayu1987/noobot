/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { rename } from "node:fs/promises";
import { test } from "node:test";
import { filePath as path } from "@noobot/path-resolver";
import { capturePartitionTransactionRequest } from "@noobot/session-protocol/partition-transaction";
import { getFsAdapter, setFsAdapter } from "@noobot/storage-engine/fs-adapter";
import { storageRecordPath, withRecordStore } from "@noobot/storage-engine/record-store";
import {
  assertExecutionPublicationSettled,
  createExecutionBatchPublisher,
  readExecutionPublication,
  recoverExecutionPublication,
  stageExecutionPublication,
} from "../../src/session/partition-storage/partition-execution-publication.js";
import { PartitionJournal } from "../../src/session/partition-storage/partition-journal.js";
import { PartitionTransactions } from "../../src/session/partition-storage/partition-transactions.js";
import { startExecutionLocationProcess } from "../helpers/execution-location-process.js";
import {
  commitFixtureTransaction,
  createTransactionCase,
} from "../helpers/partition-journal-cases.js";

const lock = {
  pollMs: 5,
  timeoutMs: 5000,
  missingError: (cause) => new Error("Missing record lock", { cause }),
  identityError: () => new Error("Invalid record lock identity"),
  busyError: () => new Error("Record store busy"),
};

async function fixture(t, { digestInput = { turn: "first" }, mutations, planner } = {}) {
  const use = (run, writable = true) => withRecordStore(locationRoot, { lock, writable }, run);
  let publishBatch;
  const coordinatePublication = planner && ((...args) => publishBatch(...args));
  const { journal, root, sessionId } = await createTransactionCase(
    t,
    {},
    {
      autoClose: false,
      coordinatePublication,
    },
  );
  const workspaceDir = path.dirname(root);
  const sessionDirectory = path.basename(root);
  const locationRoot = path.join(workspaceDir, "locations");
  if (planner)
    publishBatch = createExecutionBatchPublisher({
      workspaceDir,
      sessionDirectory,
      withStore: use,
      planLocationMutations: planner,
    });
  const input = { turn: "first" };
  const operationId = "start-turn";
  const { epoch } = journal.head;
  const { identity } = capturePartitionTransactionRequest(
    { epoch, expectedGeneration: 0, operationId, input: digestInput },
    journal.head.limits,
  );
  const intent = {
    sessionDirectory,
    sessionId,
    epoch,
    previousSequence: 0,
    operations: [{ operationId, requestDigest: identity.requestDigest }],
  };
  await withRecordStore(
    locationRoot,
    { lock, writable: true, initialize: ["publication", "claims"] },
    (store) => (planner ? null : stageExecutionPublication(store, intent)),
  );
  const commit = (owner = journal) =>
    commitFixtureTransaction(new PartitionTransactions(owner), {
      epoch,
      expectedGeneration: 0,
      sequence: 1,
      operationId,
      input,
      mutations: mutations ?? [
        { collection: "lifecycle", key: input.turn, owner: null, remove: true },
        { collection: "turns", key: input.turn, owner: null, remove: true },
        { collection: "commands", key: operationId, owner: null, value: input },
      ],
      result: null,
    });
  const recover = (planLocationMutations) =>
    recoverExecutionPublication({
      intent,
      workspaceDir,
      withStore: use,
      planLocationMutations,
    });
  const read = () =>
    use(async (store) => {
      await assertExecutionPublicationSettled(store);
      return store.get("claims", operationId);
    }, false);
  const reopen = () => PartitionJournal.open({ root, sessionId, coordinatePublication });
  return {
    journal,
    root,
    workspaceDir,
    locationRoot,
    operationId,
    intent,
    use,
    commit,
    recover,
    read,
    reopen,
  };
}

function planFirstClaim({ sessionDirectory, snapshot, turnScopeIds }) {
  assert.equal(sessionDirectory, "session");
  assert.equal(snapshot.sequence, 1);
  assert.deepEqual(turnScopeIds, ["first"]);
  return [{ collection: "claims", key: "start-turn", type: "insert", value: 1 }];
}

test("independent recoverers settle a killed publisher exactly once", async (t) => {
  const owner = await fixture(t, { planner: planFirstClaim });
  await owner.journal.close();
  const options = {
    root: owner.root,
    workspaceDir: owner.workspaceDir,
    locationRoot: owner.locationRoot,
    intent: owner.intent,
  };
  const publisher = await startExecutionLocationProcess(t, {
    ...options,
    mode: "publish",
    pause: "planner",
  });
  assert.equal(await publisher.message(), "paused");
  publisher.child.kill("SIGKILL");
  await publisher.exited;
  await assert.rejects(owner.read(), { code: "SESSION_COMMIT_UNCERTAIN" });
  const workers = await Promise.all([0, 1].map(() => startExecutionLocationProcess(t, options)));
  const results = await Promise.all(workers.map((worker) => worker.message()));
  assert.deepEqual(results.sort(), ["already-settled", "settled"]);
  for (const worker of workers) assert.equal((await worker.exited)[0], 0);
  assert.equal(await owner.read(), 1);
});

test("a delayed independent recoverer preserves a newer publication intent", async (t) => {
  const owner = await fixture(t);
  await owner.journal.close();
  const worker = await startExecutionLocationProcess(t, {
    workspaceDir: owner.workspaceDir,
    locationRoot: owner.locationRoot,
    intent: owner.intent,
    pause: "recovery",
  });
  assert.equal(await worker.message(), "paused");
  assert.equal(await owner.recover(planFirstClaim), "settled");
  const next = { ...owner.intent, sessionDirectory: "new-session" };
  await owner.use((store) => stageExecutionPublication(store, next));
  const result = worker.message();
  worker.child.send("resume");
  assert.equal(await result, "superseded");
  assert.equal((await worker.exited)[0], 0);
  assert.deepEqual(await owner.use(readExecutionPublication, false), next);
  await assert.rejects(owner.read(), { code: "SESSION_COMMIT_UNCERTAIN" });
});

test("journal acknowledges a published batch only after its location is readable", async (t) => {
  const planner = t.mock.fn(planFirstClaim);
  const { journal, commit, read } = await fixture(t, { planner });
  try {
    assert.equal(await read(), null);
    await commit();
    assert.equal(await read(), 1);
    await commit();
    assert.equal(planner.mock.callCount(), 1);
  } finally {
    await journal.close();
  }
});

test("a batch without turn mutations does not stage or settle a locator change", async (t) => {
  const planner = t.mock.fn();
  const { journal, root, commit, read } = await fixture(t, {
    planner,
    mutations: [{ collection: "commands", key: "unrelated-command", owner: null, value: {} }],
  });
  await withRenameInterruption(path.join(root, "CURRENT"), true, () =>
    assert.rejects(commit(), { code: "SESSION_COMMIT_UNCERTAIN" }),
  );
  await assert.rejects(journal.close(), { code: "SESSION_COMMIT_UNCERTAIN" });
  assert.equal(await read(), null);
  assert.equal(planner.mock.callCount(), 0);
});

for (const published of [false, true]) {
  test(`writer-generated intent survives head interruption, published=${published}`, async (t) => {
    const planner = t.mock.fn(planFirstClaim);
    const { journal, root, commit, recover, read, reopen } = await fixture(t, { planner });
    await withRenameInterruption(path.join(root, "CURRENT"), published, () =>
      assert.rejects(commit(), { code: "SESSION_COMMIT_UNCERTAIN" }),
    );
    await assert.rejects(journal.close(), { code: "SESSION_COMMIT_UNCERTAIN" });
    assert.equal(planner.mock.callCount(), 0);
    await assert.rejects(read(), { code: "SESSION_COMMIT_UNCERTAIN" });
    await recover(planner);
    assert.equal(planner.mock.callCount(), Number(published));
    assert.equal(await read(), published ? 1 : null);
    const restarted = await reopen();
    try {
      await commit(restarted);
      assert.equal(await read(), 1);
      assert.equal(planner.mock.callCount(), 1);
    } finally {
      await restarted.close();
    }
  });
}

test("a durable journal batch stays unavailable if locator settlement fails", async (t) => {
  const { journal, commit, recover, read } = await fixture(t, {
    planner() {
      throw new Error("Injected settlement failure");
    },
  });
  await assert.rejects(commit(), { code: "SESSION_COMMIT_UNCERTAIN" });
  await assert.rejects(journal.close(), { code: "SESSION_COMMIT_UNCERTAIN" });
  await assert.rejects(read(), { code: "SESSION_COMMIT_UNCERTAIN" });
  await recover(planFirstClaim);
  assert.equal(await read(), 1);
});

test("recovery does not enter the locator store if the journal lock cannot be opened", async (t) => {
  const { journal, workspaceDir, intent, read } = await fixture(t);
  await journal.close();
  const withStore = t.mock.fn();
  const planLocationMutations = t.mock.fn();
  const adapter = getFsAdapter();
  setFsAdapter({
    ...adapter,
    async open(file, ...args) {
      if (file === journal.lockPath)
        throw Object.assign(new Error("Injected journal lock interruption"), { code: "EIO" });
      return adapter.open(file, ...args);
    },
  });
  try {
    await assert.rejects(
      recoverExecutionPublication({ intent, workspaceDir, withStore, planLocationMutations }),
      { code: "EIO" },
    );
  } finally {
    setFsAdapter(adapter);
  }
  assert.equal(withStore.mock.callCount(), 0);
  assert.equal(planLocationMutations.mock.callCount(), 0);
  await assert.rejects(read(), { code: "SESSION_COMMIT_UNCERTAIN" });
});

test("a recovery already routed to a journal leaves a newer intent untouched", async (t) => {
  const { journal, use, recover, read } = await fixture(t);
  await journal.close();
  const observed = await use(readExecutionPublication, false);
  const plan = t.mock.fn();
  assert.equal(await recover(plan), "settled");
  assert.equal(await recover(plan), "already-settled");
  const next = {
    ...observed,
    sessionDirectory: "replacement-directory",
  };
  await use((store) => stageExecutionPublication(store, next));
  assert.equal(await recover(plan), "superseded");
  assert.equal(plan.mock.callCount(), 0);
  assert.deepEqual(await use(readExecutionPublication, false), next);
  await assert.rejects(read(), { code: "SESSION_COMMIT_UNCERTAIN" });
});

test("recovery rejects missing placement and never settles a reused journal directory", async (t) => {
  const owner = await fixture(t);
  const replacement = await fixture(t);
  await owner.journal.close();
  await replacement.journal.close();
  const planLocationMutations = t.mock.fn();
  const recover = (workspaceDir, sessionDirectory) =>
    recoverExecutionPublication({
      intent: { ...owner.intent, sessionDirectory },
      workspaceDir,
      withStore: owner.use,
      planLocationMutations,
    });
  await assert.rejects(recover(owner.workspaceDir, "../outside"), TypeError);
  await assert.rejects(recover(owner.workspaceDir, "missing"), { code: "SESSION_STORAGE_CORRUPT" });
  await rename(owner.root, path.join(owner.workspaceDir, "original-owner"));
  await rename(replacement.root, owner.root);
  await assert.rejects(owner.recover(planLocationMutations), { code: "SESSION_STORAGE_IDENTITY" });
  assert.equal(planLocationMutations.mock.callCount(), 0);
  assert.deepEqual(await owner.use(readExecutionPublication, false), owner.intent);
  await assert.rejects(owner.read(), { code: "SESSION_COMMIT_UNCERTAIN" });
});

test("publisher rejects a journal outside its bound placement before touching the locator", async (t) => {
  const { journal, workspaceDir } = await fixture(t);
  await journal.close();
  const withStore = t.mock.fn();
  const publish = t.mock.fn();
  const coordinate = createExecutionBatchPublisher({
    workspaceDir,
    sessionDirectory: "other-session",
    withStore,
    planLocationMutations: t.mock.fn(),
  });
  await assert.rejects(
    coordinate(publish, () => ({ journal })),
    {
      code: "SESSION_STORAGE_IDENTITY",
    },
  );
  assert.equal(withStore.mock.callCount(), 0);
  assert.equal(publish.mock.callCount(), 0);
});

async function withRenameInterruption(file, after, run) {
  const adapter = getFsAdapter();
  setFsAdapter({
    ...adapter,
    async rename(source, target) {
      if (target !== file) return adapter.rename(source, target);
      if (after) await adapter.rename(source, target);
      throw Object.assign(new Error("Injected publication interruption"), { code: "EIO" });
    },
  });
  try {
    await run();
  } finally {
    setFsAdapter(adapter);
  }
}

for (const published of [false, true]) {
  test(`execution location recovery follows CURRENT, published=${published}`, async (t) => {
    const { journal, root, operationId, commit, recover, read } = await fixture(t);
    await assert.rejects(read(), { code: "SESSION_COMMIT_UNCERTAIN" });
    await withRenameInterruption(path.join(root, "CURRENT"), published, async () => {
      await assert.rejects(commit(), { code: "SESSION_COMMIT_UNCERTAIN" });
    });
    await assert.rejects(journal.close(), { code: "SESSION_COMMIT_UNCERTAIN" });
    await assert.rejects(read(), { code: "SESSION_COMMIT_UNCERTAIN" });
    const plan = t.mock.fn(({ snapshot, turnScopeIds }) => {
      assert.equal(snapshot.sequence, 1);
      assert.deepEqual(turnScopeIds, ["first"]);
      return [{ collection: "claims", key: operationId, type: "insert", value: snapshot.sequence }];
    });
    await recover(plan);
    await recover(plan);
    assert.equal(plan.mock.callCount(), Number(published));
    assert.equal(await read(), published ? 1 : null);
  });
}

test("a verified batch without turn mutations clears its intent without reconciling locations", async (t) => {
  const { journal, commit, recover, read } = await fixture(t, {
    mutations: [{ collection: "commands", key: "unrelated-command", owner: null, value: {} }],
  });
  await commit();
  await journal.close();
  const plan = t.mock.fn();
  await recover(plan);
  assert.equal(plan.mock.callCount(), 0);
  assert.equal(await read(), null);
});

test("a different published receipt leaves execution location unavailable", async (t) => {
  const { journal, commit, recover, read } = await fixture(t, { digestInput: { turn: "other" } });
  await commit();
  await journal.close();
  const plan = t.mock.fn();
  await assert.rejects(recover(plan), { code: "SESSION_STORAGE_IDENTITY" });
  assert.equal(plan.mock.callCount(), 0);
  await assert.rejects(read(), { code: "SESSION_COMMIT_UNCERTAIN" });
});

test("an unexpected advance past the intended journal batch leaves location unavailable", async (t) => {
  const { journal, commit, recover, read } = await fixture(t);
  await commit();
  await commitFixtureTransaction(new PartitionTransactions(journal), {
    epoch: journal.head.epoch,
    expectedGeneration: 1,
    sequence: 2,
    operationId: "unexpected-advance",
    input: {},
    mutations: [{ collection: "commands", key: "unexpected-advance", owner: null, value: {} }],
    result: null,
  });
  await journal.close();
  const plan = t.mock.fn();
  await assert.rejects(recover(plan), { code: "SESSION_STORAGE_CORRUPT" });
  assert.equal(plan.mock.callCount(), 0);
  await assert.rejects(read(), { code: "SESSION_COMMIT_UNCERTAIN" });
});

test("recovery cannot publish a claim until the journal head is durable", async (t) => {
  const { journal, root, operationId, commit, recover, read } = await fixture(t);
  await withRenameInterruption(path.join(root, "CURRENT"), true, () =>
    assert.rejects(commit(), { code: "SESSION_COMMIT_UNCERTAIN" }),
  );
  await assert.rejects(journal.close(), { code: "SESSION_COMMIT_UNCERTAIN" });
  const plan = t.mock.fn(({ snapshot }) => [
    { collection: "claims", key: operationId, type: "insert", value: snapshot.sequence },
  ]);
  const adapter = getFsAdapter();
  setFsAdapter({
    ...adapter,
    async syncDirectory(directory) {
      if (directory === root)
        throw Object.assign(new Error("Injected journal directory sync interruption"), {
          code: "EIO",
        });
      return adapter.syncDirectory(directory);
    },
  });
  try {
    await assert.rejects(recover(plan), { code: "EIO" });
    assert.equal(plan.mock.callCount(), 0);
    await assert.rejects(read(), { code: "SESSION_COMMIT_UNCERTAIN" });
  } finally {
    setFsAdapter(adapter);
  }
  await recover(plan);
  assert.equal(await read(), 1);
});

test("interrupted locator commit recovers claims and intent removal together", async (t) => {
  const { journal, locationRoot, operationId, commit, recover, read } = await fixture(t);
  await commit();
  await journal.close();
  const plan = t.mock.fn(({ snapshot }) => [
    { collection: "claims", key: operationId, type: "insert", value: snapshot.sequence },
  ]);
  const adapter = getFsAdapter();
  const file = storageRecordPath(locationRoot, "claims", operationId);
  setFsAdapter({
    ...adapter,
    async open(target, flags, ...args) {
      if (target === file && flags === "w")
        throw Object.assign(new Error("Injected locator write interruption"), { code: "EIO" });
      return adapter.open(target, flags, ...args);
    },
  });
  try {
    await assert.rejects(recover(plan), {
      name: "Error",
      message: "Record store commit requires recovery",
    });
    await assert.rejects(read(), { code: "EIO" });
  } finally {
    setFsAdapter(adapter);
  }
  assert.equal(await read(), 1);
  await recover(plan);
  assert.equal(plan.mock.callCount(), 1);
});
