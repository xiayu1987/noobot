/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { mkdir, rename, stat } from "node:fs/promises";
import { WORKSPACE_LAYOUT } from "@noobot/workspace-protocol";
import { filePath as path } from "@noobot/path-resolver";
import {
  EXECUTION_LOCATION_COLLECTIONS,
  executionLocationClaimKey,
} from "@noobot/session-protocol/execution-location-index";
import { EXECUTION_LOCATION_PUBLICATION } from "@noobot/session-protocol/execution-location-publication";
import { getFsAdapter, setFsAdapter } from "@noobot/storage-engine/fs-adapter";
import { withRecordStore } from "@noobot/storage-engine/record-store";
import { borrowFixtureJournal } from "../helpers/partition-journal-lease.js";
import { test } from "node:test";
import { createPartitionSessionReaderAccess } from "../../src/session/partition-storage/partition-reader-access.js";
import { planPartitionExecutionLocations } from "../../src/session/partition-storage/partition-execution-location-index.js";
import {
  assertExecutionPublicationSettled,
  createExecutionBatchPublisher,
  readExecutionPublication,
  recoverExecutionPublication,
} from "../../src/session/partition-storage/partition-execution-publication.js";
import { PartitionJournal } from "../../src/session/partition-storage/partition-journal.js";
import {
  executionLocationStoreRoot,
  withExecutionLocationStore,
} from "../../src/session/partition-storage/workspace-execution-location-store.js";
import { rebuildUnpublishedExecutionLocations } from "../../src/workspace-lifecycle/execution-location-upgrade.js";
import { withExclusiveWorkspaceStorage } from "../../src/workspace-lifecycle/workspace-storage-lock.js";
import { createTransactionCase } from "../helpers/partition-journal-cases.js";
import { emptyPartitionSession } from "../helpers/partition-session-cases.js";

const committedAt = "2026-11-20T00:00:00.000Z";

function initialization(sessionId) {
  const turnTransition = {
    sessionId,
    dialogProcessId: "dialog",
    turnScopeId: "turn",
    commandId: "send",
    causationId: "send",
    eventType: "turn.action_accepted",
    phase: "action",
    action: "send",
    presentationMessageId: "presentation",
    executionId: "agent:turn",
    executionKind: "agent",
    rootExecutionId: "agent:turn",
  };
  return {
    operationId: "create",
    session: emptyPartitionSession({ sessionId, parentSessionId: "", committedAt }),
    scopedMetadata: null,
    initialTurn: {
      committedAt,
      changes: {
        turnTransition,
        messages: [
          {
            sessionId,
            dialogProcessId: "dialog",
            turnScopeId: "turn",
            messageUid: "user-message",
            userMessageId: "input",
            role: "user",
            type: "message",
            messageOrigin: "natural",
            content: "first input",
            attachments: [],
            ts: committedAt,
            pending: true,
            turnCommit: { action: "send", commandId: "send" },
          },
        ],
      },
    },
  };
}

test("access publishes the first turn atomically and replays its result after reopening", async (t) => {
  const { journal, root, sessionId } = await createTransactionCase(t, {
    transactionBytes: 16 * 1024,
  });
  const scope = { sessionId, sessionDir: root, parentSessionId: "" };
  let owned = journal;
  const access = createPartitionSessionReaderAccess({
    acquireJournal: async () => borrowFixtureJournal(owned),
    withJournalRemoval: () => assert.fail("Unexpected journal removal"),
  });
  const input = initialization(sessionId);
  const before = journal.work.publications;
  const created = await access.create(scope, input);
  assert.equal(created.generation, 1);
  assert.equal(journal.work.publications, before + 1);
  assert.equal(created.result.metadata.aggregateVersion, 1);
  assert.equal(created.result.turnTransition.applied, true);
  await using reader = await access.open(scope);
  assert.equal((await reader.readMetadata()).aggregateVersion, 1);
  const messages = await reader.readMessagePage({ limit: 1 });
  assert.equal(messages.records[0].message.content, "first input");
  assert.equal((await reader.readLifecycleHead()).activeTurnScopeId, "turn");
  const events = await reader.readOutboxPage({ consumerId: "test", limit: 1 });
  assert.equal(events.events.length, 1);
  assert.equal(events.events[0].eventId, created.result.turnTransition.committedEvent.eventId);
  assert.equal((await reader.readCommand("send")).eventId, events.events[0].eventId);
  await reader.close();
  await journal.close();
  owned = await PartitionJournal.open({ root, sessionId });
  t.after(() => owned.close());
  const head = owned.head;
  assert.deepEqual(await access.create(scope, input), { ...created, replayed: true });
  assert.deepEqual(owned.head, head);
});

test("invalid first turn publishes neither an empty session nor partial authority", async (t) => {
  const { journal, root, sessionId } = await createTransactionCase(t, {
    transactionBytes: 16 * 1024,
  });
  const access = createPartitionSessionReaderAccess({
    acquireJournal: async () => borrowFixtureJournal(journal),
    withJournalRemoval: () => assert.fail("Unexpected journal removal"),
  });
  const scope = { sessionId, sessionDir: root, parentSessionId: "" };
  const invalid = initialization(sessionId);
  invalid.initialTurn.changes.messages[0].turnScopeId = "foreign";
  const head = journal.head;
  await assert.rejects(access.create(scope, invalid));
  assert.deepEqual(journal.head, head);
  assert.equal(await access.readPlacement(scope), null);
  const created = await access.create(scope, initialization(sessionId));
  assert.equal(created.generation, 1);
});

for (const moved of [false, true]) {
  test(`offline locator rebuild restarts after interruption at directory rename, moved=${moved}`, async (t) => {
    const { journal, root, sessionId } = await createTransactionCase(
      t,
      { transactionBytes: 16 * 1024, pageRecords: 1 },
      { autoClose: false },
    );
    const base = path.dirname(root);
    const sessionDirectory = `${WORKSPACE_LAYOUT.SESSION_DIR}/fixture`;
    const scope = { sessionId, sessionDir: root, parentSessionId: "" };
    const access = createPartitionSessionReaderAccess({
      acquireJournal: async () => borrowFixtureJournal(journal),
      withJournalRemoval: () => assert.fail("Unexpected journal removal"),
    });
    try {
      await access.create(scope, initialization(sessionId));
    } finally {
      await journal.close();
    }
    const epoch = journal.head.epoch;
    await mkdir(path.join(base, WORKSPACE_LAYOUT.SESSION_DIR), { recursive: true });
    await rename(root, path.join(base, sessionDirectory));
    const target = executionLocationStoreRoot(base);
    const rebuild = () =>
      withExclusiveWorkspaceStorage({ base }, () =>
        rebuildUnpublishedExecutionLocations({ base, scopedSessionRoots: [] }),
      );
    const adapter = getFsAdapter();
    setFsAdapter({
      ...adapter,
      async rename(from, to) {
        if (to !== target) return adapter.rename(from, to);
        if (moved) await adapter.rename(from, to);
        throw Object.assign(new Error("Interrupted locator directory rename"), { code: "EIO" });
      },
    });
    try {
      await assert.rejects(rebuild(), { code: "EIO" });
    } finally {
      setFsAdapter(adapter);
    }
    await assert.rejects(stat(path.join(base, WORKSPACE_LAYOUT.LAYOUT_STATE_FILE)), {
      code: "ENOENT",
    });
    await rebuild();
    await assert.rejects(stat(`${target}.stage`), { code: "ENOENT" });
    await withExecutionLocationStore(target, { writable: false }, async (store) => {
      const { claims, execution, root: rootIndex } = EXECUTION_LOCATION_COLLECTIONS;
      const key = executionLocationClaimKey(sessionDirectory, "turn");
      assert.deepEqual(await store.get(claims, key), {
        sessionDirectory,
        sessionId,
        epoch,
        turnScopeId: "turn",
        executionId: "agent:turn",
        parentExecutionId: "",
        rootExecutionId: "agent:turn",
      });
      assert.deepEqual(await store.get(execution, "agent:turn"), [key]);
      assert.deepEqual(await store.get(rootIndex, "agent:turn"), [key]);
      await assertExecutionPublicationSettled(store);
    });
  });
}

for (const published of [false, true]) {
  test(`initialization and suffix deletion reconcile locations after interruption, published=${published}`, async (t) => {
    const coordinatePublication = (...args) => coordinate(...args);
    const { journal, root, sessionId } = await createTransactionCase(
      t,
      { transactionBytes: 16 * 1024 },
      { coordinatePublication, autoClose: false },
    );
    const workspaceDir = path.dirname(root);
    const sessionDirectory = path.basename(root);
    const scope = { sessionId, sessionDir: root, parentSessionId: "" };
    const lock = {
      pollMs: 5,
      timeoutMs: 5000,
      missingError: (cause) => new Error("Missing location lock", { cause }),
      identityError: () => new Error("Invalid location lock"),
      busyError: () => new Error("Location store busy"),
    };
    const storeRoot = path.join(workspaceDir, "locations");
    const withStore = (run) => withRecordStore(storeRoot, { lock, writable: true }, run);
    const { claims, execution, root: rootIndex } = EXECUTION_LOCATION_COLLECTIONS;
    await withRecordStore(
      storeRoot,
      {
        lock,
        writable: true,
        initialize: [
          EXECUTION_LOCATION_PUBLICATION.collection,
          ...Object.values(EXECUTION_LOCATION_COLLECTIONS),
        ],
      },
      () => {},
    );
    const planLocationMutations = planPartitionExecutionLocations;
    const coordinate = createExecutionBatchPublisher({
      workspaceDir,
      sessionDirectory,
      withStore,
      planLocationMutations,
    });
    let owned = journal;
    const access = createPartitionSessionReaderAccess({
      acquireJournal: async () => borrowFixtureJournal(owned),
      withJournalRemoval: () => assert.fail("Unexpected journal removal"),
    });
    const input = initialization(sessionId);
    const interruptAndRecover = async (operation) => {
      const adapter = getFsAdapter();
      setFsAdapter({
        ...adapter,
        async rename(source, target) {
          if (target !== path.join(root, "CURRENT")) return adapter.rename(source, target);
          if (published) await adapter.rename(source, target);
          throw Object.assign(new Error("Interrupted journal publication"), { code: "EIO" });
        },
      });
      try {
        await assert.rejects(operation(), { code: "SESSION_COMMIT_UNCERTAIN" });
      } finally {
        setFsAdapter(adapter);
      }
      await assert.rejects(withStore(assertExecutionPublicationSettled), {
        code: "SESSION_COMMIT_UNCERTAIN",
      });
      const intent = await withStore(readExecutionPublication);
      await assert.rejects(owned.close(), { code: "SESSION_COMMIT_UNCERTAIN" });
      await recoverExecutionPublication({ intent, workspaceDir, withStore, planLocationMutations });
      owned = await PartitionJournal.open({ root, sessionId, coordinatePublication });
      return intent;
    };
    const intent = await interruptAndRecover(() => access.create(scope, input));
    const key = executionLocationClaimKey(sessionDirectory, "turn");
    const claim = {
      sessionDirectory,
      sessionId,
      epoch: intent.epoch,
      turnScopeId: "turn",
      executionId: "agent:turn",
      parentExecutionId: "",
      rootExecutionId: "agent:turn",
    };
    const readClaim = () =>
      withStore(async (store) => {
        await assertExecutionPublicationSettled(store);
        return [
          await store.get(claims, key),
          await store.get(execution, "agent:turn"),
          await store.get(rootIndex, "agent:turn"),
        ];
      });
    assert.deepEqual(await readClaim(), published ? [claim, [key], [key]] : [null, null, null]);
    t.after(() => owned.close());
    const created = await access.create(scope, input);
    assert.equal(created.generation, 1);
    assert.equal(created.replayed === true, published);
    assert.deepEqual(await readClaim(), [claim, [key], [key]]);

    const commit = (operationId, changes) =>
      access.withCommit(scope, async ({ prepareRequest, commitChanges }) =>
        commitChanges(await prepareRequest({ operationId, committedAt, changes })),
      );
    const started = await commit("processing", {
      turnTransition: {
        sessionId,
        dialogProcessId: "dialog",
        turnScopeId: "turn",
        commandId: "processing",
        causationId: "processing",
        eventType: "turn.processing_started",
        phase: "processing",
      },
    });
    assert.equal(started.result.turnTransition.applied, true);
    assert.deepEqual(await readClaim(), [claim, [key], [key]]);
    const deletion = await access.withCommit(scope, ({ prepareRequest }) =>
      prepareRequest({
        operationId: "delete-turn",
        committedAt,
        changes: { messageDeletion: { commandId: "delete-turn", anchor: { turnScopeId: "turn" } } },
      }),
    );
    const deleteTurn = () =>
      access.withCommit(scope, ({ commitChanges }) => commitChanges(deletion));
    await interruptAndRecover(deleteTurn);
    assert.deepEqual(await readClaim(), published ? [null, null, null] : [claim, [key], [key]]);
    const deleted = await deleteTurn();
    assert.equal(deleted.replayed === true, published);
    assert.deepEqual(await readClaim(), [null, null, null]);
  });
}
