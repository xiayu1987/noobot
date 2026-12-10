/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { test } from "node:test";
import { filePath as path } from "@noobot/path-resolver";
import { createPluginArtifactEnvelope } from "@noobot/event-protocol/plugin-artifact-event";
import { projectAuthorityOutboxEnvelope } from "@noobot/event-protocol/outbox";
import { PartitionJournal } from "../../src/session/partition-storage/partition-journal.js";
import { PartitionSessionMessages } from "../../src/session/partition-storage/partition-session-messages.js";
import { createTransactionCase } from "../helpers/partition-journal-cases.js";
import { initializePartitionSession } from "../helpers/partition-session-cases.js";
import { message } from "./partition-session-messages.test-helpers.js";
import { openPartitionSessionReader } from "../../src/session/partition-storage/partition-session-reader.js";
import { messageReadJsonBytes } from "@noobot/session-protocol/message-read-budget";
import { getFsAdapter, setFsAdapter } from "@noobot/storage-engine/fs-adapter";
import {
  encodePartitionJournalControl,
  PARTITION_JOURNAL_FORMAT,
} from "@noobot/session-protocol/partition-journal";
import { WORKSPACE_LAYOUT, WORKSPACE_LAYOUT_VERSION } from "@noobot/workspace-protocol";
import { upgradeWorkspaceLayout } from "../../src/workspace-lifecycle/sections.js";
import { PartitionTransactions } from "../../src/session/partition-storage/partition-transactions.js";
import { createPartitionIndexMutations } from "../../src/session/partition-storage/partition-index-mutations.js";
import { bindArtifactIndex } from "../../src/session/partition-storage/partition-outbox.js";
import { observeStorageIo } from "../helpers/storage-io-observation.js";

const committedAt = "2026-11-20T00:00:00.000Z";
const identity = { pluginId: "workflow", artifactType: "result", artifactId: "result-1" };
const turnScopeId = "turn-1";
const consumerId = "runtime-events";

function artifact(
  sessionId,
  aggregateVersion,
  revision = 1,
  targetTurn = turnScopeId,
  artifactId = identity.artifactId,
) {
  const envelope = createPluginArtifactEnvelope({
    ...identity,
    artifactId,
    sessionId,
    turnScopeId: targetTurn,
    data: { text: `结果-${revision}`, nested: [null, false, { value: revision }] },
    operation: revision === 1 ? "created" : "replaced",
    baseRevision: revision === 1 ? null : revision - 1,
    revision,
    sequence: revision,
    occurredAt: committedAt,
  });
  return {
    eventId: envelope.identity.eventId,
    envelope: { ...envelope, ordering: { ...envelope.ordering, aggregateVersion } },
    committedAt: "2026-11-20T00:00:01.000Z",
    deliveries: {},
  };
}

async function fixture(t, options) {
  const context = await createTransactionCase(t, { transactionBytes: 16 * 1024 }, options);
  await initializePartitionSession(
    context.journal,
    {
      sessionId: context.sessionId,
      parentSessionId: "",
    },
    committedAt,
  );
  return { ...context, repository: open(context.journal, context.sessionId) };
}
function open(journal, sessionId) {
  return new PartitionSessionMessages(journal, { sessionId, parentSessionId: "" });
}
function prepare(journal, repository, operationId, changes) {
  return journal.usingSnapshot((snapshot) =>
    repository.prepareRequest(snapshot, {
      operationId,
      changes,
      committedAt,
    }),
  );
}
function readArtifact(journal, repository) {
  return journal.usingSnapshot((snapshot) =>
    repository.readPluginArtifact({ snapshot, ...identity }),
  );
}
function page(journal, repository) {
  return journal.usingSnapshot((snapshot) => repository.readOutboxPage({ snapshot, consumerId }));
}
async function seed(context) {
  const { journal, repository, sessionId } = context;
  await repository.commit(
    await prepare(journal, repository, "seed", {
      messages: [message(sessionId, "seed-message")],
    }),
  );
}

const directorySelection = { cursor: null, limit: 1, maxBytes: 4096 };

async function readFirstArtifactPage(journal, sessionId) {
  await using reader = await openPartitionSessionReader({
    journal,
    sessionId,
    parentSessionId: "",
  });
  return reader.readSessionArtifactPage(directorySelection);
}

async function assertArtifactDirectoryUpgrade(t, { format, layout, expectedSteps }) {
  const context = await fixture(t, { autoClose: false });
  const { journal, repository, sessionId, root } = context;
  await seed(context);
  const other = { turnScopeId: "upgrade-turn", dialogProcessId: "upgrade-dialog" };
  await repository.commit(
    await prepare(journal, repository, "upgrade-other", {
      messages: [{ ...message(sessionId, "upgrade-other-message"), ...other }],
    }),
  );
  const { aggregateVersion } = await journal.usingSnapshot((snapshot) =>
    repository.readMetadata({ snapshot }),
  );
  const obsolete = artifact(sessionId, aggregateVersion + 1);
  const revoked = artifact(sessionId, aggregateVersion + 2, 2, other.turnScopeId);
  const visible = artifact(sessionId, aggregateVersion + 3, 1, turnScopeId, "upgraded-visible");
  await repository.commit(
    await prepare(journal, repository, "upgrade-artifacts", {
      artifactEvents: [obsolete, revoked, visible],
    }),
  );
  await repository.commit(
    await prepare(journal, repository, "upgrade-retire", {
      messageDeletion: { commandId: "upgrade-retire", anchor: { turnScopeId: other.turnScopeId } },
    }),
  );
  if (format === 102) {
    const transactions = new PartitionTransactions(journal);
    await transactions.commit(
      {
        epoch: journal.head.epoch,
        expectedGeneration: journal.head.sequence,
        operationId: "recreate-v102-without-visible-artifact-index",
        input: {},
      },
      {
        validateScope(snapshot) {
          assert.equal(snapshot.sessionId, sessionId);
        },
        async prepare(_snapshot, view) {
          const mutations = [];
          const plan = createPartitionIndexMutations(view, mutations);
          await bindArtifactIndex(plan).update(visible.envelope, 3, false);
          await plan.apply();
          return { action: "commit", mutations, result: {} };
        },
      },
    );
  }
  const before = await readFirstArtifactPage(journal, sessionId);
  assert.deepEqual(
    before.events.map(({ envelope }) => envelope.identity.eventId),
    format === 102 ? [] : [visible.eventId],
  );
  await journal.close();
  const base = path.join(path.dirname(root), "artifact-upgrade-workspace");
  const target = path.join(base, WORKSPACE_LAYOUT.SESSION_DIR, sessionId);
  await mkdir(path.dirname(target), { recursive: true });
  await rename(root, target);
  await writeFile(
    path.join(target, "CURRENT"),
    encodePartitionJournalControl({
      ...journal.head,
      format: `noobot.partition-journal-prototype/${format}`,
    }),
  );
  const state = path.join(base, WORKSPACE_LAYOUT.LAYOUT_STATE_FILE);
  await writeFile(state, JSON.stringify({ version: layout }));
  await writeFile(
    path.join(base, WORKSPACE_LAYOUT.SESSION_TREE_FILE),
    JSON.stringify({
      nodes: { [sessionId]: { sessionId, parentSessionId: "", caller: "user" } },
    }),
  );
  const upgrades = await upgradeWorkspaceLayout({
    base,
    backupBase: path.join(base, "backups"),
    scopedSessionRoots: [],
    targetStorageBudget: { journalLimits: journal.head.limits, maxJournals: 1 },
  });
  assert.deepEqual(
    upgrades.map(({ id }) => id),
    expectedSteps,
  );
  assert.deepEqual(upgrades[0].result.upgraded, [target]);
  assert.deepEqual(upgrades[0].result.quarantined, []);
  assert.equal(JSON.parse(await readFile(state, "utf8")).version, WORKSPACE_LAYOUT_VERSION);
  const reopened = await PartitionJournal.open({ root: target, sessionId });
  t.after(() => reopened.close());
  assert.equal(reopened.head.format, PARTITION_JOURNAL_FORMAT);
  const page = await readFirstArtifactPage(reopened, sessionId);
  assert.deepEqual(page.events, [
    { ordinal: 3, envelope: projectAuthorityOutboxEnvelope(visible.envelope, 3) },
  ]);
  assert.equal(page.nextCursor, null);
}

test("workspace v56 rebuilds the missing format 102 directory without resurrecting replaced artifacts", (t) =>
  assertArtifactDirectoryUpgrade(t, {
    format: 102,
    layout: 56,
    expectedSteps: [
      "session-artifact-directory-v57",
      "execution-locations-v58",
      "session-thinking-detail-count-v59",
    ],
  }));

test("workspace v58 preserves the existing format 103 artifact directory when upgrading", (t) =>
  assertArtifactDirectoryUpgrade(t, {
    format: 103,
    layout: 58,
    expectedSteps: ["session-thinking-detail-count-v59"],
  }));

test("retiring hundreds of artifacts does not make the first page scan history or permit its retired anchor", async (t) => {
  const context = await fixture(t);
  const { journal, repository, sessionId, root } = context;
  await seed(context);
  const other = { turnScopeId: "bulk-turn", dialogProcessId: "bulk-dialog" };
  await repository.commit(
    await prepare(journal, repository, "bulk-other", {
      messages: [{ ...message(sessionId, "bulk-other-message"), ...other }],
    }),
  );
  const { aggregateVersion } = await journal.usingSnapshot((snapshot) =>
    repository.readMetadata({ snapshot }),
  );
  const anchor = artifact(sessionId, aggregateVersion + 1, 1, other.turnScopeId, "bulk-anchor");
  const survivor = artifact(sessionId, aggregateVersion + 2, 1, turnScopeId, "bulk-survivor");
  await repository.commit(
    await prepare(journal, repository, "bulk-baseline", { artifactEvents: [anchor, survivor] }),
  );
  const baseline = await observeStorageIo(root, () => readFirstArtifactPage(journal, sessionId));
  await using old = await openPartitionSessionReader({ journal, sessionId, parentSessionId: "" });
  const oldPage = await old.readSessionArtifactPage(directorySelection);
  assert.equal(oldPage.nextCursor.after, oldPage.events[0].ordinal);
  const retired = 320;
  for (let offset = 0; offset < retired; offset += 8) {
    const events = Array.from({ length: 8 }, (_, index) => {
      const ordinal = offset + index;
      return artifact(
        sessionId,
        aggregateVersion + 3 + ordinal,
        1,
        other.turnScopeId,
        `bulk-retired-${ordinal}`,
      );
    });
    await repository.commit(
      await prepare(journal, repository, `bulk-${offset}`, { artifactEvents: events }),
    );
  }
  await repository.commit(
    await prepare(journal, repository, "bulk-delete", {
      messageDeletion: { commandId: "bulk-delete", anchor: { turnScopeId: other.turnScopeId } },
    }),
  );
  await assert.rejects(
    old.readSessionArtifactPage({ ...directorySelection, cursor: oldPage.nextCursor }),
    {
      code: "SESSION_PAGE_CURSOR_CONFLICT",
    },
  );
  const after = await observeStorageIo(root, () => readFirstArtifactPage(journal, sessionId));
  assert.deepEqual(
    after.result.events.map(({ envelope }) => envelope.identity.eventId),
    [survivor.eventId],
  );
  assert.equal(after.result.nextCursor, null);
  t.diagnostic(
    `first page storage reads: ${baseline.work.readCalls} → ${after.work.readCalls}; bytes: ${baseline.work.readBytes} → ${after.work.readBytes}`,
  );
  assert.ok(after.work.readCalls <= baseline.work.readCalls + 30, "only tree depth may add reads");
  assert.ok(after.work.readBytes < baseline.work.readBytes * 3);
});

test("artifact directory returns the current revision once and retains snapshot boundaries", async (t) => {
  const context = await fixture(t);
  const { journal, repository, sessionId } = context;
  await seed(context);
  const metadata = await journal.usingSnapshot((snapshot) => repository.readMetadata({ snapshot }));
  const first = artifact(sessionId, metadata.aggregateVersion + 1);
  const second = artifact(sessionId, metadata.aggregateVersion + 2, 2);
  await repository.commit(
    await prepare(journal, repository, "history-first", { artifactEvents: [first] }),
  );
  await repository.commit(
    await prepare(journal, repository, "history-second", { artifactEvents: [second] }),
  );
  await repository.commit(
    await prepare(journal, repository, "history-delivered", {
      deliveries: [
        {
          type: "acknowledge",
          eventId: first.eventId,
          consumerId,
          deliveredAt: committedAt,
          orderingDomain: first.envelope.ordering.domain,
          orderingScopeId: first.envelope.ordering.scopeId,
          sequence: first.envelope.ordering.sequence,
        },
      ],
    }),
  );
  assert.deepEqual(
    (await page(journal, repository)).events.map(({ eventId }) => eventId),
    [second.eventId],
  );
  const other = artifact(sessionId, metadata.aggregateVersion + 3, 1, turnScopeId, "result-2");
  await repository.commit(
    await prepare(journal, repository, "history-other", { artifactEvents: [other] }),
  );
  await using reader = await openPartitionSessionReader({
    journal,
    sessionId,
    parentSessionId: "",
  });
  const selection = { cursor: null, limit: 1, maxBytes: 4096 };
  const older = await reader.readSessionArtifactPage(selection);
  assert.equal(older.events[0].envelope.identity.eventId, second.eventId);
  assert.equal(older.events[0].envelope.ordering.authorityPosition, 2);
  await repository.commit(
    await prepare(journal, repository, "history-third", {
      artifactEvents: [artifact(sessionId, metadata.aggregateVersion + 4, 3)],
    }),
  );
  const newer = await reader.readSessionArtifactPage({ ...selection, cursor: older.nextCursor });
  assert.equal(newer.after, older.nextCursor.after);
  assert.equal(newer.events[0].envelope.identity.eventId, other.eventId);
  assert.equal(newer.nextCursor, null);
  assert.equal(newer.generation, older.generation);
  await using fresh = await openPartitionSessionReader({ journal, sessionId, parentSessionId: "" });
  await assert.rejects(fresh.readSessionArtifactPage({ ...selection, cursor: older.nextCursor }), {
    code: "SESSION_PAGE_CURSOR_CONFLICT",
  });
  await assert.rejects(
    reader.readSessionArtifactPage({ ...selection, maxBytes: messageReadJsonBytes(older) - 1 }),
    {
      code: "SESSION_MESSAGE_READ_BUDGET_EXCEEDED",
    },
  );
});

test("partition artifacts publish versions, projection and delivery atomically and replay cold", async (t) => {
  const context = await fixture(t);
  const { journal, repository, sessionId } = context;
  await seed(context);
  const version = (await journal.usingSnapshot((snapshot) => repository.readMetadata({ snapshot })))
    .aggregateVersion;
  const event = artifact(sessionId, version + 1);
  const request = await prepare(journal, repository, "create-artifact", {
    artifactEvents: [event],
  });
  const first = await repository.commit(request);
  assert.deepEqual(first.result.events, [projectAuthorityOutboxEnvelope(event.envelope, 1)]);
  assert.equal(first.result.turnTransition, undefined);
  const oldSnapshot = await journal.snapshot();
  const replacement = artifact(sessionId, version + 2, 2);
  await repository.commit(
    await prepare(journal, repository, "replace-artifact", {
      artifactEvents: [replacement],
    }),
  );
  assert.equal(
    (await repository.readPluginArtifact({ snapshot: oldSnapshot, ...identity })).revision,
    1,
  );
  await journal.releaseSnapshot(oldSnapshot);
  await journal.close();
  const cold = await PartitionJournal.open({ root: context.root, sessionId });
  t.after(() => cold.close());
  const reopened = open(cold, sessionId);
  assert.equal((await readArtifact(cold, reopened)).revision, 2);
  assert.deepEqual(
    (await page(cold, reopened)).events.map(({ envelope }) => envelope),
    [event.envelope, replacement.envelope],
  );
  const replay = await reopened.commit(request);
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.result.events, first.result.events);
  assert.equal((await page(cold, reopened)).events.length, 2);
});

for (const [label, alter] of [
  [
    "foreign session",
    (event) => {
      event.envelope.identity.sessionId = "foreign";
    },
  ],
  [
    "missing turn",
    (event) => {
      event.envelope.identity.turnScopeId = "missing";
    },
  ],
  [
    "wrong aggregate version",
    (event) => {
      event.envelope.ordering.aggregateVersion += 1;
    },
  ],
  [
    "invalid payload",
    (event) => {
      event.envelope.payload.revision = 7;
    },
  ],
]) {
  test(`partition artifact rejects ${label} without publishing mixed metadata`, async (t) => {
    const context = await fixture(t);
    const { journal, repository, sessionId } = context;
    await seed(context);
    const before = await journal.usingSnapshot((snapshot) => repository.readMetadata({ snapshot }));
    const event = structuredClone(artifact(sessionId, before.aggregateVersion + 1));
    alter(event);
    const request = await prepare(journal, repository, label, {
      sessionMetadata: { customTitle: "must-not-publish" },
      artifactEvents: [event],
    });
    await assert.rejects(repository.commit(request), { code: "SESSION_COMMIT_INPUT_INVALID" });
    assert.equal(await readArtifact(journal, repository), null);
    assert.deepEqual(
      await journal.usingSnapshot((snapshot) => repository.readMetadata({ snapshot })),
      before,
    );
    assert.equal((await page(journal, repository)).events.length, 0);
  });
}

test("artifact duplicate identity and stale sequence reject the entire request", async (t) => {
  const context = await fixture(t);
  const { journal, repository, sessionId } = context;
  await seed(context);
  const version = (await journal.usingSnapshot((snapshot) => repository.readMetadata({ snapshot })))
    .aggregateVersion;
  const event = artifact(sessionId, version + 1);
  await repository.commit(await prepare(journal, repository, "first", { artifactEvents: [event] }));
  const stale = artifact(sessionId, version + 2, 2);
  stale.envelope.ordering.sequence = 1;
  for (const [id, source, code] of [
    ["duplicate", event, "SESSION_EVENT_CONFLICT"],
    ["stale", stale, "SESSION_EVENT_SEQUENCE_CONFLICT"],
  ]) {
    const request = await prepare(journal, repository, id, { artifactEvents: [source] });
    await assert.rejects(repository.commit(request), { code });
  }
  assert.equal((await readArtifact(journal, repository)).revision, 1);
});

test("an existing lifecycle-only turn accepts artifacts without requiring a message", async (t) => {
  const { journal, repository, sessionId } = await fixture(t);
  await repository.commit(
    await prepare(journal, repository, "accept", {
      turnTransition: {
        sessionId,
        turnScopeId,
        dialogProcessId: "dialog-1",
        commandId: "accept",
        causationId: "accept",
        eventType: "turn.action_accepted",
        phase: "action",
        action: "send",
        presentationMessageId: "presentation",
        executionId: "agent:turn-1",
        executionKind: "agent",
        rootExecutionId: "agent:turn-1",
      },
    }),
  );
  const metadata = await journal.usingSnapshot((snapshot) => repository.readMetadata({ snapshot }));
  const event = artifact(sessionId, metadata.aggregateVersion + 1);
  await repository.commit(
    await prepare(journal, repository, "lifecycle-artifact", { artifactEvents: [event] }),
  );
  assert.equal((await readArtifact(journal, repository)).revision, 1);
  assert.equal((await page(journal, repository)).events.length, 2);
  await using reader = await openPartitionSessionReader({
    journal,
    sessionId,
    parentSessionId: "",
  });
  const first = await reader.readSessionArtifactPage({ cursor: null, limit: 1, maxBytes: 4096 });
  assert.equal(first.events[0].envelope.identity.eventId, event.eventId);
  assert.equal(first.events[0].ordinal, 2);
  assert.equal(first.nextCursor, null);
});

test("whole-turn replacement retires its artifact in the same publication and preserves the old snapshot", async (t) => {
  const { journal, repository, sessionId } = await fixture(t);
  const {
    modelMessageId: _model,
    presentationMessageId: _presentation,
    ...fields
  } = message(sessionId, "natural");
  await repository.commit(
    await prepare(journal, repository, "seed-natural", {
      messages: [
        { ...fields, role: "user", userMessageId: "natural-user", messageOrigin: "natural" },
      ],
    }),
  );
  const metadata = await journal.usingSnapshot((snapshot) => repository.readMetadata({ snapshot }));
  await repository.commit(
    await prepare(journal, repository, "artifact", {
      artifactEvents: [artifact(sessionId, metadata.aggregateVersion + 1)],
    }),
  );
  await journal.usingSnapshot(async (old) => {
    const publications = journal.work.publications;
    await repository.commit(
      await prepare(journal, repository, "replace-turn", {
        turnReplacement: {
          command: {
            commandId: "replace-turn",
            anchor: { turnScopeId },
            turnScopeId: "replacement-turn",
            newContent: "replacement",
            attachments: [],
          },
          identity: {
            dialogProcessId: "replacement-dialog",
            messageUid: "replacement-message",
            userMessageId: "replacement-user",
          },
        },
      }),
    );
    assert.equal(journal.work.publications, publications + 1);
    assert.equal((await repository.readPluginArtifact({ snapshot: old, ...identity })).revision, 1);
    assert.equal(await readArtifact(journal, repository), null);
    assert.equal((await page(journal, repository)).events.length, 0);
    await using reader = await openPartitionSessionReader({
      journal,
      sessionId,
      parentSessionId: "",
    });
    const retired = await reader.readSessionArtifactPage({
      cursor: null,
      limit: 1,
      maxBytes: 4096,
    });
    assert.deepEqual(retired.events, []);
    assert.equal(retired.nextCursor, null);
  });
});

for (const partial of [false, true]) {
  test(`artifact retirement survives cold reopen and retained-message append (${partial ? "partial" : "whole"} turn)`, async (t) => {
    const context = await fixture(t);
    const { journal, repository, sessionId, root } = context;
    const other = { turnScopeId: "other-turn", dialogProcessId: "other-dialog" };
    await repository.commit(
      await prepare(journal, repository, "interleaved", {
        messages: [
          message(sessionId, "retained"),
          { ...message(sessionId, "anchor"), ...other },
          message(sessionId, "removed"),
        ],
      }),
    );
    const metadata = await journal.usingSnapshot((snapshot) =>
      repository.readMetadata({ snapshot }),
    );
    await repository.commit(
      await prepare(journal, repository, "artifact", {
        artifactEvents: [artifact(sessionId, metadata.aggregateVersion + 1)],
      }),
    );
    const old = await journal.snapshot();
    const deletion = await prepare(journal, repository, "delete", {
      messageDeletion: {
        commandId: "delete",
        anchor: { turnScopeId: partial ? other.turnScopeId : turnScopeId },
      },
    });
    await repository.commit(deletion);
    assert.equal((await repository.readPluginArtifact({ snapshot: old, ...identity })).revision, 1);
    assert.equal(await readArtifact(journal, repository), null);
    assert.equal((await page(journal, repository)).events.length, 0);
    await journal.releaseSnapshot(old);
    await journal.close();
    const cold = await PartitionJournal.open({ root, sessionId });
    t.after(() => cold.close());
    const reader = open(cold, sessionId);
    assert.equal((await reader.commit(deletion)).replayed, true);
    assert.equal(await readArtifact(cold, reader), null);
    if (partial) {
      await reader.commit(
        await prepare(cold, reader, "append-retained", { messages: [message(sessionId, "later")] }),
      );
      assert.equal(await readArtifact(cold, reader), null);
      const current = await cold.usingSnapshot((snapshot) => reader.readMetadata({ snapshot }));
      const rejected = await prepare(cold, reader, "revive", {
        artifactEvents: [artifact(sessionId, current.aggregateVersion + 1, 2)],
        sessionMetadata: { customTitle: "must-not-publish" },
      });
      await assert.rejects(reader.commit(rejected), { code: "SESSION_COMMIT_INPUT_INVALID" });
      assert.deepEqual(
        await cold.usingSnapshot((snapshot) => reader.readMetadata({ snapshot })),
        current,
      );
    }
  });
}

test("a cross-turn artifact replacement does not fall back to an older revision after retirement", async (t) => {
  const context = await fixture(t);
  const { journal, repository, sessionId } = context;
  const other = { turnScopeId: "other-turn", dialogProcessId: "other-dialog" };
  await seed(context);
  let metadata = await journal.usingSnapshot((snapshot) => repository.readMetadata({ snapshot }));
  await repository.commit(
    await prepare(journal, repository, "first", {
      artifactEvents: [artifact(sessionId, metadata.aggregateVersion + 1)],
    }),
  );
  await repository.commit(
    await prepare(journal, repository, "other", {
      messages: [{ ...message(sessionId, "other-message"), ...other }],
    }),
  );
  metadata = await journal.usingSnapshot((snapshot) => repository.readMetadata({ snapshot }));
  await repository.commit(
    await prepare(journal, repository, "replacement", {
      artifactEvents: [artifact(sessionId, metadata.aggregateVersion + 1, 2, other.turnScopeId)],
    }),
  );
  assert.equal((await readArtifact(journal, repository)).revision, 2);
  await repository.commit(
    await prepare(journal, repository, "delete-other", {
      messageDeletion: { commandId: "delete-other", anchor: { turnScopeId: other.turnScopeId } },
    }),
  );
  assert.equal(await readArtifact(journal, repository), null);
  assert.equal((await page(journal, repository)).events.length, 1);
});

test("artifact publication failure preserves metadata, projection and event order and retries cold", async (t) => {
  const context = await fixture(t, { autoClose: false });
  const { journal, repository, sessionId, root } = context;
  await seed(context);
  const before = await journal.usingSnapshot((snapshot) => repository.readMetadata({ snapshot }));
  const request = await prepare(journal, repository, "fault-artifact", {
    artifactEvents: [artifact(sessionId, before.aggregateVersion + 1)],
    sessionMetadata: { customTitle: "atomic-title" },
  });
  const adapter = getFsAdapter();
  let injected = false;
  setFsAdapter({
    ...adapter,
    async rename(source, target) {
      if (String(target) === path.join(root, "CURRENT")) {
        injected = true;
        throw new Error("artifact publication fault");
      }
      return adapter.rename(source, target);
    },
  });
  try {
    await assert.rejects(repository.commit(request), { code: "SESSION_COMMIT_UNCERTAIN" });
    await assert.rejects(journal.close(), { code: "SESSION_COMMIT_UNCERTAIN" });
  } finally {
    setFsAdapter(adapter);
  }
  assert.equal(injected, true);
  const cold = await PartitionJournal.open({ root, sessionId });
  t.after(() => cold.close());
  const reader = open(cold, sessionId);
  assert.equal(await readArtifact(cold, reader), null);
  assert.equal((await page(cold, reader)).events.length, 0);
  assert.deepEqual(
    await cold.usingSnapshot((snapshot) => reader.readMetadata({ snapshot })),
    before,
  );
  assert.equal((await reader.commit(request)).replayed, false);
  assert.equal((await readArtifact(cold, reader)).revision, 1);
  assert.equal((await page(cold, reader)).events.length, 1);
  assert.equal((await reader.commit(request)).replayed, true);
  assert.equal((await page(cold, reader)).events.length, 1);
});

test("multiple artifacts share transaction metadata and reject a later invalid version atomically", async (t) => {
  const context = await fixture(t);
  const { journal, repository, sessionId, root } = context;
  await seed(context);
  const before = await journal.usingSnapshot((snapshot) => repository.readMetadata({ snapshot }));
  const head = structuredClone(journal.head);
  const bytes = journal.work.writeBytes;
  const transactionTime = "2026-11-23T00:00:00.000Z";
  const first = artifact(sessionId, before.aggregateVersion + 1);
  const second = artifact(sessionId, before.aggregateVersion + 2, 2);
  const request = (events) =>
    journal.usingSnapshot((snapshot) =>
      repository.prepareRequest(snapshot, {
        operationId: "multiple-artifacts",
        committedAt: transactionTime,
        changes: {
          sessionMetadata: { customTitle: "atomic settings" },
          artifactEvents: events,
        },
      }),
    );
  const invalid = structuredClone(second);
  invalid.envelope.ordering.aggregateVersion += 1;
  await assert.rejects(repository.commit(await request([first, invalid])), {
    code: "SESSION_COMMIT_INPUT_INVALID",
  });
  assert.deepEqual(journal.head, head);
  assert.equal(journal.work.writeBytes, bytes);
  assert.equal(await readArtifact(journal, repository), null);
  assert.equal((await page(journal, repository)).events.length, 0);
  assert.deepEqual(
    await journal.usingSnapshot((snapshot) => repository.readMetadata({ snapshot })),
    before,
  );
  const valid = await request([first, second]);
  await repository.commit(valid);
  const expected = {
    ...before,
    customTitle: "atomic settings",
    aggregateVersion: before.aggregateVersion + 2,
    updatedAt: transactionTime,
  };
  assert.deepEqual(
    await journal.usingSnapshot((snapshot) => repository.readMetadata({ snapshot })),
    expected,
  );
  await journal.close();
  const cold = await PartitionJournal.open({ root, sessionId });
  t.after(() => cold.close());
  const reopened = open(cold, sessionId);
  assert.deepEqual(
    await cold.usingSnapshot((snapshot) => reopened.readMetadata({ snapshot })),
    expected,
  );
  assert.equal((await readArtifact(cold, reopened)).revision, 2);
  assert.deepEqual(
    (await page(cold, reopened)).events.map(({ envelope }) => envelope),
    [first.envelope, second.envelope],
  );
  assert.equal((await reopened.commit(valid)).replayed, true);
  assert.equal(cold.work.writeBytes, 0);
});
