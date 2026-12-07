/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";
import { MESSAGE_EVENT_TYPE } from "@noobot/event-protocol/message-event";
import { projectCanonicalActivityTimelineEvent } from "@noobot/event-protocol/activity-timeline";
import { PartitionJournal } from "../../src/session/partition-storage/partition-journal.js";
import { PartitionTransactions } from "../../src/session/partition-storage/partition-transactions.js";
import { readPartitionLatestThinking } from "../../src/session/partition-storage/partition-outbox.js";
import { partitionThinkingMembers } from "../../src/session/partition-storage/partition-thinking-index.js";
import { partitionThinkingIndexKey } from "@noobot/session-protocol/partition-collections";
import {
  encodePartitionJournalControl,
  PARTITION_JOURNAL_FORMAT,
} from "@noobot/session-protocol/partition-journal";
import { WORKSPACE_LAYOUT } from "@noobot/workspace-protocol";
import { upgradeWorkspaceLayout } from "../../src/workspace-lifecycle/sections.js";
import { upgradeWorkspacePartitionFormat } from "../../src/workspace-lifecycle/upgrade-workspace-partition-format.js";
import { commitFixtureTransaction } from "../helpers/partition-journal-cases.js";
import { removeCurrentDisplayResourceIndexes } from "../helpers/partition-resource-upgrade.js";
import { openPartitionSessionReader } from "../../src/session/partition-storage/partition-session-reader.js";
import { committedAt, prepare, scope } from "./partition-session-messages.test-helpers.js";

import { fixture } from "./partition-display-interjections.test-helpers.js";

const open = (journal, sessionId) =>
  openPartitionSessionReader({ journal, sessionId, parentSessionId: "" });
const displayPage = (reader) =>
  reader.readDisplayPage({ cursor: null, direction: "forward", limit: 1, maxBytes: 16 * 1024 });

test("a valid empty turn reads zero but a missing count root rejects display, details and delivery", async (context) => {
  const { journal, sessionId, analysis } = await fixture(context, { autoClose: false });
  const readDetails = (reader) =>
    reader.readThinkingDetailPage({ lookupKey: scope, cursor: null, limit: 1, maxBytes: 16384 });
  {
    await using reader = await open(journal, sessionId);
    assert.equal((await displayPage(reader)).messages[0].thinkingDetailCount, 0);
    assert.equal((await readDetails(reader)).thinkingDetailCount, 0);
  }
  const activity = await analysis("guidance_analysis", "persisted activity");
  const readDelivery = (reader) =>
    reader.readOutboxPage({ consumerId: "runtime-events", after: 0, includeThinkingCounts: true });
  {
    await using reader = await open(journal, sessionId);
    const { events } = await readDelivery(reader);
    const delivered = events.find(({ eventId }) => eventId === activity.identity.eventId);
    assert.equal(delivered.thinkingDetails.thinkingDetailCount, 1);
  }
  const transactions = new PartitionTransactions(journal);
  const mutations = [];
  await journal.usingSnapshot((snapshot) =>
    transactions.withCollectionReader(snapshot, async (read) => {
      const index = partitionThinkingMembers(async (collection, key) => {
        const entry = (await read({ collection, keys: [key], includeOwner: true })).get(key);
        mutations.push({ collection, key, owner: entry.owner, remove: true });
        return entry.mutation.value;
      }, scope.turnScopeId);
      assert.equal(await index.count(), 1);
    }),
  );
  await commitFixtureTransaction(transactions, {
    epoch: journal.head.epoch,
    expectedGeneration: journal.head.sequence,
    sequence: journal.head.sequence + 1,
    operationId: "remove-current-count-root",
    input: {},
    mutations,
    result: null,
  });
  await using reader = await open(journal, sessionId);
  const error = { code: "SESSION_STORAGE_CORRUPT", message: "Missing counted membership root" };
  context.after(() => assert.rejects(journal.close(), error));
  await assert.rejects(displayPage(reader), error);
  await assert.rejects(readDetails(reader), error);
  await assert.rejects(readDelivery(reader), error);
  await assert.rejects(analysis("guidance_analysis", "must not self-heal"), error);
});

test("layout 58 rebuilds a missing count index and deduplicates retained message and event facts", async (context) => {
  const { journal, sessionId, root, source, analysis } = await fixture(context);
  const shared = await analysis("guidance_analysis", "shared activity");
  const fact = projectCanonicalActivityTimelineEvent(shared);
  const transactions = new PartitionTransactions(journal);
  const mutations = await journal.usingSnapshot((snapshot) =>
    transactions.withCollectionReader(snapshot, async (read) => {
      const readEntry = async (collection, key) =>
        (await read({ collection, keys: [key], includeOwner: true })).get(key);
      const changes = [];
      const membership = partitionThinkingMembers(async (collection, key) => {
        const entry = await readEntry(collection, key);
        changes.push({ collection, key, owner: entry.owner, remove: true });
        return entry.mutation.value;
      }, scope.turnScopeId);
      assert.equal(await membership.count(), 1);
      const message = await readEntry("messages", source.messageUid);
      changes.push({
        ...message.mutation,
        owner: message.owner,
        value: {
          ...message.mutation.value,
          message: {
            ...message.mutation.value.message,
            activityTimeline: [
              fact,
              {
                ...fact,
                eventId: "message-only",
                activityId: "message-only",
                sequence: fact.sequence + 1,
              },
            ],
          },
        },
      });
      return changes;
    }),
  );
  await commitFixtureTransaction(transactions, {
    epoch: journal.head.epoch,
    expectedGeneration: journal.head.sequence,
    sequence: journal.head.sequence + 1,
    operationId: "legacy-without-count-index",
    input: {},
    mutations,
    result: null,
  });
  await journal.close();
  const base = join(dirname(root), "count-index-workspace");
  const target = join(base, WORKSPACE_LAYOUT.SESSION_DIR, sessionId);
  await mkdir(dirname(target), { recursive: true });
  await rename(root, target);
  await writeFile(
    join(target, "CURRENT"),
    encodePartitionJournalControl({
      ...journal.head,
      format: "noobot.partition-journal-prototype/103",
    }),
  );
  await writeFile(join(base, WORKSPACE_LAYOUT.LAYOUT_STATE_FILE), JSON.stringify({ version: 58 }));
  const [upgrade] = await upgradeWorkspaceLayout({
    base,
    backupBase: join(base, "backups"),
    scopedSessionRoots: [],
    targetStorageBudget: { journalLimits: journal.head.limits, maxJournals: 1 },
  });
  assert.equal(upgrade.id, "session-thinking-detail-count-v59");
  assert.deepEqual(upgrade.result.upgraded, [target]);
  const cold = await PartitionJournal.open({ root: target, sessionId });
  context.after(() => cold.close());
  await using reader = await open(cold, sessionId);
  assert.equal((await displayPage(reader)).messages[0].thinkingDetailCount, 2);
  const page = await reader.readThinkingDetailPage({
    lookupKey: scope,
    cursor: null,
    limit: 1,
    maxBytes: 16384,
  });
  assert.equal(page.thinkingDetailCount, 2);
});

test("layout 50 format 97 rebuilds thinking references from canonical events before publishing the new format", async (context) => {
  const { journal, sessionId, root, analysis, interject, appendLargeEvents, source, messages } =
    await fixture(context);
  const injection = {
    ...scope,
    sessionId,
    messageUid: "already-indexed-injection",
    role: "user",
    type: "message",
    content: "guidance",
    attachments: [],
    ts: committedAt,
    injectedMessage: true,
    injectedBy: "harness-plugin",
    injectedMessageType: "guidance",
  };
  await messages.commit(
    await prepare(journal, messages, "indexed-injection", { messages: [injection] }),
  );
  const oldGuidance = await analysis("guidance_analysis", "old guidance");
  const oldModel = await analysis("main_model_analysis", "old model");
  await appendLargeEvents();
  const latestGuidance = await analysis("guidance_analysis", "latest guidance", {
    scopeId: "new-scope",
    sequence: 1,
  });
  const latestModel = await analysis("main_model_analysis", "latest model", {
    scopeId: "new-scope",
    sequence: 2,
  });
  await interject("latest instruction");
  const transactions = new PartitionTransactions(journal);
  const key = partitionThinkingIndexKey(scope.turnScopeId);
  const entry = await journal.usingSnapshot((snapshot) =>
    transactions.withCollectionReader(snapshot, async (read) =>
      (await read({ collection: "metadata", keys: [key], includeOwner: true })).get(key),
    ),
  );
  const stored = await journal.usingSnapshot((snapshot) =>
    transactions.withCollectionReader(snapshot, async (read) =>
      (await read({ collection: "messages", keys: [source.messageUid], includeOwner: true })).get(
        source.messageUid,
      ),
    ),
  );
  await messages.commit(
    await prepare(journal, messages, "legacy-thinking-dependencies", {
      messageMetadataUpdates: [
        {
          ...scope,
          messageUid: source.messageUid,
          owner: stored.owner,
          expectedContentReference: stored.mutation.value.contentVersion,
          metadata: {
            activityTimeline: [oldGuidance, oldModel].map((envelope) =>
              projectCanonicalActivityTimelineEvent(envelope),
            ),
          },
          metadataRemovals: [],
        },
      ],
    }),
  );
  await commitFixtureTransaction(transactions, {
    epoch: journal.head.epoch,
    expectedGeneration: journal.head.sequence,
    sequence: journal.head.sequence + 1,
    operationId: "legacy-without-thinking-index",
    input: {},
    mutations: [
      { collection: "metadata", key, owner: entry.owner, remove: true },
      {
        collection: "messages",
        key: source.messageUid,
        owner: stored.owner,
        value: {
          ...stored.mutation.value,
          message: {
            ...stored.mutation.value.message,
            activityTimeline: [oldGuidance, oldModel, latestGuidance, latestModel].map((envelope) =>
              projectCanonicalActivityTimelineEvent(envelope),
            ),
          },
        },
      },
    ],
    result: null,
  });
  await removeCurrentDisplayResourceIndexes(journal);
  await journal.close();
  const base = join(dirname(root), "thinking-index-workspace");
  const sessionDir = join(base, WORKSPACE_LAYOUT.SESSION_DIR, sessionId);
  await mkdir(dirname(sessionDir), { recursive: true });
  await rename(root, sessionDir);
  await writeFile(
    join(sessionDir, "CURRENT"),
    encodePartitionJournalControl({
      ...journal.head,
      format: "noobot.partition-journal-prototype/97",
    }),
  );
  await writeFile(join(base, WORKSPACE_LAYOUT.LAYOUT_STATE_FILE), JSON.stringify({ version: 50 }));
  const treeFile = join(base, WORKSPACE_LAYOUT.SESSION_TREE_FILE);
  await writeFile(
    treeFile,
    JSON.stringify({
      nodes: {
        absent: { sessionId: "absent", parentSessionId: "", caller: "user" },
      },
    }),
  );
  const options = {
    base,
    backupBase: join(base, "backups"),
    scopedSessionRoots: [],
    targetStorageBudget: { journalLimits: journal.head.limits, maxJournals: 1 },
  };
  const upgrades = await upgradeWorkspaceLayout(options);
  const upgrade = upgrades.find(({ id }) => id === "session-thinking-event-index-v51");
  assert.ok(upgrade);
  assert.equal(upgrade.failed, undefined);
  assert.deepEqual(upgrade.result.upgraded, [sessionDir], JSON.stringify(upgrades));
  assert.deepEqual(Object.keys(JSON.parse(await readFile(treeFile)).nodes), [sessionId]);
  const cold = await PartitionJournal.open({ root: sessionDir, sessionId });
  context.after(() => cold.close());
  assert.equal(cold.head.format, PARTITION_JOURNAL_FORMAT);
  {
    await using reader = await open(cold, sessionId);
    const row = (await displayPage(reader)).messages[0];
    assert.deepEqual(
      row.activityTimeline.map(({ text }) => text),
      ["latest guidance", "latest model"],
    );
    assert.equal(row.thinkingContentTimeline[0].text, "latest instruction");
    assert.equal(row.toolEvents.length, 10);
    assert.deepEqual(
      row.toolEvents.map(({ eventType }) => eventType),
      Array(5).fill([MESSAGE_EVENT_TYPE.TOOL_CALL_START, MESSAGE_EVENT_TYPE.TOOL_CALL_END]).flat(),
    );
    const full = await reader.readDisplayProjection({ includeThinkingTimeline: true });
    assert.deepEqual(
      full.messages[0].activityTimeline.map(({ text }) => text),
      ["old guidance", "old model", "latest guidance", "latest model"],
    );
    assert.ok(
      full.messages[0].activityTimeline.every(({ authorityPosition }) =>
        Number.isSafeInteger(authorityPosition),
      ),
    );
  }
  assert.deepEqual(await upgradeWorkspaceLayout(options), []);
});

for (const [layout, format, upgradeId] of [
  [51, 98, "session-thinking-tool-index-v52"],
  [52, 99, "session-thinking-preview-index-v53"],
]) {
  test(`layout ${layout} format ${format} rebuilds legacy thinking references after interrupted staging`, (context) =>
    verifyLegacyThinkingUpgrade(context, layout, format, upgradeId));
}

async function verifyLegacyThinkingUpgrade(context, layout, format, upgradeId) {
  const { journal, sessionId, root, append, analysis } = await fixture(context);
  const toolCallId = "cold-tool";
  const tool = { toolCallId, tool: "read_file" };
  const guidance = await analysis("guidance_analysis", "keep guidance");
  await append({ ...tool, eventType: MESSAGE_EVENT_TYPE.TOOL_CALL_START, args: {} });
  await append({
    ...tool,
    eventType: MESSAGE_EVENT_TYPE.TOOL_CALL_END,
    success: true,
    durationMs: 1,
    result: JSON.stringify({ ok: true, path: { view: "workspace", path: "cold.txt" } }),
  });
  const transactions = new PartitionTransactions(journal);
  const key = partitionThinkingIndexKey(scope.turnScopeId);
  const entries = await journal.usingSnapshot((snapshot) =>
    transactions.withCollectionReader(snapshot, (read) =>
      read({ collection: "metadata", keys: [key], includeOwner: true }),
    ),
  );
  await commitFixtureTransaction(transactions, {
    epoch: journal.head.epoch,
    expectedGeneration: journal.head.sequence,
    sequence: journal.head.sequence + 1,
    operationId: `format-${format}-thinking-index`,
    input: {},
    mutations: [
      { collection: "metadata", key, owner: entries.get(key).owner, remove: true },
      {
        collection: "metadata",
        key: `thinking-event-references:${scope.turnScopeId}`,
        owner: null,
        value: entries
          .get(key)
          .mutation.value.filter((ref) => ref.eventId === guidance.identity.eventId),
      },
    ],
    result: null,
  });
  await removeCurrentDisplayResourceIndexes(journal);
  await journal.close();
  const base = join(dirname(root), "tool-index-workspace");
  const sessionDir = join(base, WORKSPACE_LAYOUT.SESSION_DIR, sessionId);
  await mkdir(dirname(sessionDir), { recursive: true });
  await rename(root, sessionDir);
  const unfinishedStage = join(sessionDir, ".format-v51.partition-migration-work");
  await mkdir(unfinishedStage);
  await writeFile(join(unfinishedStage, "CURRENT"), "partially written stage");
  await writeFile(
    join(sessionDir, "CURRENT"),
    encodePartitionJournalControl({
      ...journal.head,
      format: `noobot.partition-journal-prototype/${format}`,
    }),
  );
  await writeFile(
    join(base, WORKSPACE_LAYOUT.LAYOUT_STATE_FILE),
    JSON.stringify({ version: layout }),
  );
  const options = {
    base,
    backupBase: join(base, "backups"),
    scopedSessionRoots: [],
    targetStorageBudget: { journalLimits: journal.head.limits, maxJournals: 1 },
  };
  const upgrades = await upgradeWorkspaceLayout(options);
  const upgrade = upgrades.find(({ id }) => id === upgradeId);
  assert.deepEqual(upgrade.result.upgraded, [sessionDir], JSON.stringify(upgrades));
  await assert.rejects(readFile(join(unfinishedStage, "CURRENT")), { code: "ENOENT" });
  const cold = await PartitionJournal.open({ root: sessionDir, sessionId });
  context.after(() => cold.close());
  await using reader = await open(cold, sessionId);
  const row = (await displayPage(reader)).messages[0];
  assert.equal(row.activityTimeline[0].text, "keep guidance");
  assert.equal(row.toolEvents.length, 2);
  const [call, result] = row.toolEvents;
  assert.equal(call.toolCallId, toolCallId);
  assert.ok(call.authorityPosition < result.authorityPosition);
  assert.deepEqual(await upgradeWorkspaceLayout(options), []);
}

test("format 98 upgrade keeps retired thinking events out of the rebuilt preview", async (context) => {
  const { journal, sessionId, root, analysis, messages } = await fixture(context);
  await analysis("guidance_analysis", "retired guidance");
  const commandId = "delete-before-thinking-upgrade";
  const retired = await messages.commit(
    await prepare(journal, messages, commandId, {
      messageDeletion: { commandId, anchor: { turnScopeId: scope.turnScopeId } },
    }),
  );
  assert.equal(retired.status, "committed");
  await journal.close();
  const base = join(dirname(root), "retired-thinking-workspace");
  const sessionDir = join(base, WORKSPACE_LAYOUT.SESSION_DIR, sessionId);
  await mkdir(dirname(sessionDir), { recursive: true });
  await rename(root, sessionDir);
  await writeFile(
    join(sessionDir, "CURRENT"),
    encodePartitionJournalControl({
      ...journal.head,
      format: "noobot.partition-journal-prototype/98",
    }),
  );
  assert.deepEqual(
    await upgradeWorkspacePartitionFormat({
      base,
      scopedSessionRoots: [],
      targetStorageBudget: { journalLimits: journal.head.limits, maxJournals: 1 },
    }),
    { upgraded: [sessionDir], quarantined: [] },
  );
  const cold = await PartitionJournal.open({ root: sessionDir, sessionId });
  context.after(() => cold.close());
  const transactions = new PartitionTransactions(cold);
  const preview = await cold.usingSnapshot((snapshot) =>
    readPartitionLatestThinking(
      (operation) => transactions.withCollectionReader(snapshot, operation),
      { sessionId, parentSessionId: "" },
      snapshot,
      { turnScopeId: scope.turnScopeId },
    ),
  );
  assert.deepEqual(preview, {
    activityTimeline: [],
    interjection: null,
    toolEvents: [],
    thinkingDetailCount: 0,
    thinkingDetailGeneration: cold.head.sequence,
  });
});
