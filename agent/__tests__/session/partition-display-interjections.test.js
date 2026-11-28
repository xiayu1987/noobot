/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import test from "node:test";
import { createEventEnvelope, EVENT_FAMILY, getEventFamily } from "@noobot/event-protocol";
import { MESSAGE_EVENT_TYPE } from "@noobot/event-protocol/message-event";
import { projectCanonicalActivityTimelineEvent } from "@noobot/event-protocol/activity-timeline";
import { createUserInterjectionContentFact } from "@noobot/event-protocol/thinking-detail-content";
import { PartitionJournal } from "../../src/session/partition-storage/partition-journal.js";
import { PartitionTransactions } from "../../src/session/partition-storage/partition-transactions.js";
import { readPartitionLatestThinking } from "../../src/session/partition-storage/partition-outbox.js";
import { partitionThinkingIndexKey } from "@noobot/session-protocol/partition-collections";
import {
  encodePartitionJournalControl,
  PARTITION_JOURNAL_FORMAT,
} from "@noobot/session-protocol/partition-journal";
import { WORKSPACE_LAYOUT } from "@noobot/workspace-protocol";
import { upgradeWorkspaceLayout } from "../../src/workspace-lifecycle/sections.js";
import { commitFixtureTransaction } from "../helpers/partition-journal-cases.js";
import { openPartitionSessionReader } from "../../src/session/partition-storage/partition-session-reader.js";
import {
  committedAt,
  createMessageCase,
  message,
  openTestMessages,
  prepare,
  scope,
} from "./partition-session-messages.test-helpers.js";

async function fixture(context, options) {
  const fixture = await createMessageCase(context, { transactionBytes: 16 * 1024 }, options);
  const { journal, sessionId } = fixture;
  const messages = openTestMessages(journal, sessionId);
  const source = message(sessionId, "answer");
  await messages.commit(
    await prepare(journal, messages, "seed", {
      messages: [source],
      turnTransition: {
        ...scope,
        sessionId,
        commandId: "accept",
        causationId: "accept",
        eventType: "turn.action_accepted",
        phase: "action",
        action: "send",
        presentationMessageId: source.presentationMessageId,
        executionId: "agent:turn-1",
        executionKind: "agent",
        rootExecutionId: "agent:turn-1",
      },
    }),
  );
  let sequence = 0;
  async function append(payload, ordering = {}) {
    sequence += 1;
    const commandId = `event-${sequence}`;
    const envelope = createEventEnvelope({
      family: EVENT_FAMILY.MESSAGE_TIMELINE,
      schemaVersion: getEventFamily(EVENT_FAMILY.MESSAGE_TIMELINE).schemaVersion,
      identity: {
        eventId: commandId,
        eventType: "message_event",
        sessionId,
        turnScopeId: scope.turnScopeId,
      },
      causality: { commandId, causationId: commandId },
      ordering: {
        domain: "message-event",
        scopeId: source.presentationMessageId,
        sequence,
        ...ordering,
      },
      producer: { type: "agent", id: "test" },
      occurredAt: committedAt,
      payload: {
        ...scope,
        presentationMessageId: ordering.scopeId ?? source.presentationMessageId,
        ...payload,
      },
    });
    await messages.commit(
      await prepare(journal, messages, commandId, {
        artifactEvents: [{ eventId: commandId, envelope, committedAt, deliveries: {} }],
      }),
    );
    return envelope;
  }
  const interject = async (text) => {
    const contentFact = createUserInterjectionContentFact({
      ...scope,
      sessionId,
      messageUid: `interjection-${sequence + 1}`,
      presentationMessageId: source.presentationMessageId,
      message: text,
      receivedAt: committedAt,
      sequence: sequence + 1,
    });
    await append({ eventType: MESSAGE_EVENT_TYPE.USER_INTERJECTION, contentFact });
    return contentFact;
  };
  const appendLargeEvents = async () => {
    for (let index = 0; index < 12; index += 1) {
      await append({
        eventType: MESSAGE_EVENT_TYPE.TOOL_CALL_START,
        toolCallId: `call-${sequence + 1}`,
        tool: "read_file",
        args: { padding: randomBytes(2000).toString("hex") },
      });
    }
  };
  const analysis = (kind, text, ordering) =>
    append(
      {
        eventType:
          kind === "guidance_analysis"
            ? MESSAGE_EVENT_TYPE.THINKING
            : MESSAGE_EVENT_TYPE.MODEL_ANALYSIS,
        activityId: `analysis-${sequence + 1}`,
        activityKind: kind,
        text,
      },
      ordering,
    );
  return { ...fixture, interject, appendLargeEvents, analysis, messages, source };
}

const open = (journal, sessionId) =>
  openPartitionSessionReader({ journal, sessionId, parentSessionId: "" });
const displayPage = (reader) =>
  reader.readDisplayPage({ cursor: null, direction: "forward", limit: 1, maxBytes: 4096 });

test("display interjections use indexed authority references and retain their snapshot across continuation and cold reopen", async (context) => {
  const { journal, sessionId, root, interject, appendLargeEvents } = await fixture(context);
  const previous = await interject("earlier instruction");
  await appendLargeEvents();
  {
    await using retained = await open(journal, sessionId);
    const latest = await interject("latest instruction");
    await appendLargeEvents();
    await using current = await open(journal, sessionId);
    const retainedProjection = await retained.readDisplayProjection();
    assert.deepEqual(retainedProjection.messages[0].thinkingContentTimeline, [previous]);
    const currentProjection = await current.readDisplayProjection();
    assert.deepEqual(currentProjection.messages[0].thinkingContentTimeline, [latest]);
    assert.deepEqual((await displayPage(retained)).messages[0].thinkingContentTimeline, [previous]);
    assert.deepEqual((await displayPage(current)).messages[0].thinkingContentTimeline, [latest]);
  }
  await journal.close();
  const cold = await PartitionJournal.open({ root, sessionId });
  context.after(() => cold.close());
  await using reader = await open(cold, sessionId);
  const projection = await reader.readDisplayProjection();
  assert.equal(projection.messages[0].thinkingContentTimeline[0].text, "latest instruction");
});

test("display remains readable when a long event history contains no user interjection", async (context) => {
  const { journal, sessionId, appendLargeEvents } = await fixture(context);
  await appendLargeEvents();
  await appendLargeEvents();
  await using reader = await open(journal, sessionId);
  const projection = await reader.readDisplayProjection();
  assert.equal(projection.messages.length, 1);
  assert.equal(projection.messages[0].content, "answer");
  assert.equal(Object.hasOwn(projection.messages[0], "thinkingContentTimeline"), false);
  assert.equal((await displayPage(reader)).messages.length, 1);
});

test("latest guidance and model analysis survive refresh, continuation and cold reopen without reading tool history", async (context) => {
  const { journal, sessionId, root, analysis, interject, appendLargeEvents } =
    await fixture(context);
  await analysis("guidance_analysis", "old guidance");
  await analysis("main_model_analysis", "old model");
  await interject("instruction");
  {
    await using retained = await open(journal, sessionId);
    await analysis("guidance_analysis", "latest guidance");
    await analysis("main_model_analysis", "latest model");
    const readPreview = () =>
      journal.usingSnapshot(async (snapshot) => {
        const transactions = new PartitionTransactions(journal);
        let eventReads = 0;
        const operationPage = (operation) =>
          transactions.withCollectionReader(snapshot, async (read) => {
            const countedRead = (query) => {
              if (query.collection === "events") eventReads += query.keys.length;
              return read(query);
            };
            return operation(countedRead);
          });
        const result = await readPartitionLatestThinking(
          operationPage,
          { sessionId, parentSessionId: "" },
          snapshot,
          scope.turnScopeId,
        );
        return { result, eventReads };
      });
    const before = await readPreview();
    for (let index = 0; index < 5; index += 1) await appendLargeEvents();
    const after = await readPreview();
    assert.deepEqual(after, before);
    assert.equal(
      after.eventReads,
      3,
      "only the two latest analyses and latest interjection are read",
    );
    assert.deepEqual(
      after.result.activityTimeline.map(({ text }) => text),
      ["latest guidance", "latest model"],
    );
    await using current = await open(journal, sessionId);
    for (const read of [() => current.readDisplayProjection(), () => displayPage(current)]) {
      const projection = await read();
      assert.deepEqual(
        projection.messages[0].activityTimeline.map(({ text }) => text),
        ["latest guidance", "latest model"],
      );
    }
    assert.deepEqual(
      (await retained.readDisplayProjection()).messages[0].activityTimeline.map(({ text }) => text),
      ["old guidance", "old model"],
    );
  }
  await journal.close();
  const cold = await PartitionJournal.open({ root, sessionId });
  context.after(() => cold.close());
  await using reader = await open(cold, sessionId);
  assert.deepEqual(
    (await displayPage(reader)).messages[0].activityTimeline.map(({ text }) => text),
    ["latest guidance", "latest model"],
  );
});

test("latest preview uses committed positions instead of comparing sequences from different message scopes", async (context) => {
  const { journal, sessionId, analysis } = await fixture(context);
  await analysis("guidance_analysis", "old high sequence", { sequence: 80 });
  await analysis("guidance_analysis", "new scope", { scopeId: "presentation-next", sequence: 1 });
  await using reader = await open(journal, sessionId);
  const timeline = (await displayPage(reader)).messages[0].activityTimeline;
  assert.equal(timeline.length, 1);
  assert.equal(timeline[0].text, "new scope");
  assert.equal(timeline[0].sequenceScopeId, "presentation-next");
});

test("retiring a turn hides thinking references without changing a retained snapshot or reviving after reopen", async (context) => {
  const { journal, sessionId, root, messages, analysis, interject } = await fixture(context);
  await analysis("guidance_analysis", "retired guidance");
  await analysis("main_model_analysis", "retired model");
  await interject("retired instruction");
  const readPreview = (snapshot) =>
    readPartitionLatestThinking(
      (operation) => new PartitionTransactions(journal).withCollectionReader(snapshot, operation),
      { sessionId, parentSessionId: "" },
      snapshot,
      scope.turnScopeId,
    );
  await journal.usingSnapshot(async (snapshot) => {
    const previous = await readPreview(snapshot);
    await messages.commit(
      await prepare(journal, messages, "delete-thinking-turn", {
        messageDeletion: {
          commandId: "delete-thinking-turn",
          anchor: { turnScopeId: scope.turnScopeId },
        },
      }),
    );
    assert.deepEqual(await readPreview(snapshot), previous);
    assert.deepEqual(await journal.usingSnapshot(readPreview), {
      activityTimeline: [],
      interjection: null,
    });
    await using reader = await open(journal, sessionId);
    assert.deepEqual((await reader.readDisplayProjection()).messages, []);
  });
  await journal.close();
  const cold = await PartitionJournal.open({ root, sessionId });
  context.after(() => cold.close());
  await using reader = await open(cold, sessionId);
  assert.deepEqual((await reader.readDisplayProjection()).messages, []);
});

test("a corrupt thinking reference fails explicitly without scanning history", async (context) => {
  const { journal, sessionId, analysis } = await fixture(context);
  await analysis("guidance_analysis", "guidance");
  const transactions = new PartitionTransactions(journal);
  const key = partitionThinkingIndexKey(scope.turnScopeId);
  const entry = await journal.usingSnapshot((snapshot) =>
    transactions.withCollectionReader(snapshot, async (read) =>
      (await read({ collection: "metadata", keys: [key], includeOwner: true })).get(key),
    ),
  );
  await commitFixtureTransaction(transactions, {
    epoch: journal.head.epoch,
    expectedGeneration: journal.head.sequence,
    sequence: journal.head.sequence + 1,
    operationId: "corrupt-thinking-reference",
    input: {},
    mutations: [
      {
        collection: "metadata",
        key,
        owner: entry.owner,
        value: entry.mutation.value.map((ref) => ({ ...ref, eventId: "missing-authority-event" })),
      },
    ],
    result: null,
  });
  await using reader = await open(journal, sessionId);
  await assert.rejects(reader.readDisplayProjection(), { code: "SESSION_STORAGE_CORRUPT" });
});

test("a missing index rejects later analysis writes without recreating a partial index", async (context) => {
  const { journal, analysis } = await fixture(context, { autoClose: false });
  context.after(() => assert.rejects(journal.close(), { code: "SESSION_STORAGE_CORRUPT" }));
  await analysis("guidance_analysis", "guidance");
  const transactions = new PartitionTransactions(journal);
  const key = partitionThinkingIndexKey(scope.turnScopeId);
  const entry = await journal.usingSnapshot((snapshot) =>
    transactions.withCollectionReader(snapshot, async (read) =>
      (await read({ collection: "metadata", keys: [key], includeOwner: true })).get(key),
    ),
  );
  await commitFixtureTransaction(transactions, {
    epoch: journal.head.epoch,
    expectedGeneration: journal.head.sequence,
    sequence: journal.head.sequence + 1,
    operationId: "remove-thinking-index",
    input: {},
    mutations: [{ collection: "metadata", key, owner: entry.owner, remove: true }],
    result: null,
  });
  const generation = journal.head.sequence;
  await assert.rejects(analysis("main_model_analysis", "must not commit"), {
    code: "SESSION_STORAGE_CORRUPT",
  });
  assert.equal(journal.head.sequence, generation);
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
  assert.deepEqual(upgrade.result.upgraded, [sessionDir]);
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
