/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { MESSAGE_EVENT_TYPE } from "@noobot/event-protocol/message-event";
import { PartitionJournal } from "../../src/session/partition-storage/partition-journal.js";
import { PartitionTransactions } from "../../src/session/partition-storage/partition-transactions.js";
import { readPartitionLatestThinking } from "../../src/session/partition-storage/partition-outbox.js";
import { partitionThinkingIndexKey } from "@noobot/session-protocol/partition-collections";
import { commitFixtureTransaction } from "../helpers/partition-journal-cases.js";
import { openPartitionSessionReader } from "../../src/session/partition-storage/partition-session-reader.js";
import { prepare, scope } from "./partition-session-messages.test-helpers.js";

import { fixture } from "./partition-display-interjections.test-helpers.js";

const open = (journal, sessionId) =>
  openPartitionSessionReader({ journal, sessionId, parentSessionId: "" });
const displayPage = (reader) =>
  reader.readDisplayPage({ cursor: null, direction: "forward", limit: 1, maxBytes: 16 * 1024 });

test("thinking detail restores distinct return bodies in the latest message window after reopen", async (context) => {
  const { journal, sessionId, root, append } = await fixture(context);
  const expected = [];
  for (let index = 0; index < 11; index += 1) {
    const result = JSON.stringify({ ok: true, stdout: `return-${index}` });
    const envelope = await append({
      eventType: MESSAGE_EVENT_TYPE.TOOL_CALL_END,
      toolCallId: "same-call",
      tool: "execute_script",
      success: true,
      durationMs: 1,
      result,
    });
    expected.push({ eventId: envelope.identity.eventId, result });
  }
  let deliveredCount;
  {
    await using live = await open(journal, sessionId);
    let after = 0;
    while (true) {
      const delivery = await live.readOutboxPage({
        consumerId: "runtime-events",
        after,
        includeThinkingCounts: true,
      });
      for (const event of delivery.events) {
        if (event.eventId !== expected.at(-1).eventId) continue;
        assert.equal(event.thinkingDetails.thinkingDetailGeneration, delivery.generation);
        deliveredCount = event.thinkingDetails.thinkingDetailCount;
      }
      if (!delivery.hasMore) break;
      after = delivery.cursor;
    }
  }
  assert.equal(deliveredCount, expected.length);
  await journal.close();
  const cold = await PartitionJournal.open({ root, sessionId });
  context.after(() => cold.close());
  await using reader = await open(cold, sessionId);
  const message = (await displayPage(reader)).messages[0];
  const preview = message.toolEvents;
  const page = await reader.readThinkingDetailPage({
    lookupKey: scope,
    cursor: null,
    limit: 1,
    maxBytes: 16 * 1024,
  });
  assert.deepEqual(
    page.toolEvents.map(({ eventId, result }) => ({ eventId, result })),
    expected.slice(-10),
  );
  assert.deepEqual(
    page.toolEvents.map(({ eventId }) => eventId),
    preview.map(({ eventId }) => eventId),
  );
  assert.ok(preview.every((event) => !Object.hasOwn(event, "result")));
  assert.equal(preview.length, 10);
  assert.equal(message.thinkingDetailCount, deliveredCount);
  assert.equal(page.thinkingDetailCount, deliveredCount);
});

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

test("thinking preview reads only recent calls, the latest successful task check, and latest analysis facts", async (context) => {
  const { journal, sessionId, root, analysis, interject, appendLargeEvents, append } =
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
          { turnScopeId: scope.turnScopeId },
        );
        return { result, eventReads };
      });
    const taskCheck = (toolCallId, success, abstract) =>
      append({
        eventType: MESSAGE_EVENT_TYPE.TOOL_CALL_END,
        toolCallId,
        tool: "task_check",
        success,
        durationMs: 1,
        result: JSON.stringify(
          success
            ? {
                ok: true,
                protocolVersion: 1,
                summary: {
                  state: "CONTINUE",
                  abstract,
                  nextAction: "verify",
                  contentHash: `sha256:${"a".repeat(64)}`,
                },
              }
            : { ok: false, error: "failed", code: "TASK_CHECK_FAILED" },
        ),
      });
    await taskCheck("earlier-check", true, "earlier receipt");
    await taskCheck("latest-check", true, "latest receipt");
    assert.equal((await readPreview()).eventReads, 5, "a receipt in the call window is read once");
    await taskCheck("failed-check", false);
    await appendLargeEvents();
    const before = await readPreview();
    for (let index = 0; index < 4; index += 1) await appendLargeEvents();
    const lastCalls = await appendLargeEvents();
    const after = await readPreview();
    assert.equal(before.eventReads, 14);
    assert.equal(after.eventReads, before.eventReads);
    assert.deepEqual(
      after.result.toolEvents.map(({ toolCallId }) => toolCallId),
      lastCalls.slice(-5).flatMap((id) => [id, id]),
    );
    assert.equal(after.result.latestTaskCheck.receipt.abstract, "latest receipt");
    assert.ok(
      after.result.toolEvents.every(({ authorityPosition }) =>
        Number.isSafeInteger(authorityPosition),
      ),
    );
    assert.ok(
      after.result.toolEvents.every(
        (event, index, events) =>
          index === 0 || events[index - 1].authorityPosition < event.authorityPosition,
      ),
    );
    assert.deepEqual(
      after.result.activityTimeline.map(({ text }) => text),
      ["latest guidance", "latest model"],
    );
    await using current = await open(journal, sessionId);
    for (const read of [() => current.readDisplayProjection(), () => displayPage(current)]) {
      const projection = await read();
      assert.deepEqual(projection.messages[0].toolEvents, after.result.toolEvents);
      assert.deepEqual(projection.messages[0].latestTaskCheck, after.result.latestTaskCheck);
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

test("a later failed result for the same call preserves the successful task check after reopen", async (context) => {
  const { journal, sessionId, root, append } = await fixture(context);
  const result = (toolCallId, tool, success, value) =>
    append({
      eventType: MESSAGE_EVENT_TYPE.TOOL_CALL_END,
      toolCallId,
      tool,
      success,
      durationMs: 1,
      result: JSON.stringify(value),
    });
  await result("check", "task_check", true, {
    ok: true,
    protocolVersion: 1,
    summary: {
      state: "CONTINUE",
      abstract: "successful check",
      nextAction: "verify",
      contentHash: `sha256:${"a".repeat(64)}`,
    },
  });
  await result("check", "task_check", false, {
    ok: false,
    error: "failed",
    code: "TASK_CHECK_FAILED",
  });
  {
    await using reader = await open(journal, sessionId);
    const row = (await displayPage(reader)).messages[0];
    assert.deepEqual(
      row.toolEvents.map(({ success }) => success),
      [true, false],
    );
    assert.equal(row.latestTaskCheck.receipt.abstract, "successful check");
  }
  const ids = Array.from({ length: 10 }, (_, index) => `subsequent-${index}`);
  for (const id of ids) {
    await result(id, "read_file", true, {
      ok: true,
      path: { view: "workspace", path: `${id}.txt` },
    });
  }
  await journal.close();
  const cold = await PartitionJournal.open({ root, sessionId });
  context.after(() => cold.close());
  await using reader = await open(cold, sessionId);
  for (const projection of [await displayPage(reader), await reader.readDisplayProjection()]) {
    const [row] = projection.messages;
    assert.deepEqual(
      row.toolEvents.map(({ toolCallId }) => toolCallId),
      ids,
    );
    assert.equal(row.latestTaskCheck.receipt.abstract, "successful check");
  }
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

for (const action of ["delete", "replace"])
  test(`${action} retires thinking references in the same publication and preserves retained snapshots`, async (context) => {
    const { journal, sessionId, root, messages, analysis, interject, append, appendLargeEvents } =
      await fixture(context, { editable: action === "replace" });
    await analysis("guidance_analysis", "retired guidance");
    await analysis("main_model_analysis", "retired model");
    await interject("retired instruction");
    const tool = { tool: "read_file", toolCallId: "late-call" };
    await append({
      ...tool,
      eventType: MESSAGE_EVENT_TYPE.TOOL_CALL_START,
      args: {},
    });
    const retiredCall = { ...tool, toolCallId: "retired-call" };
    await append({
      ...retiredCall,
      eventType: MESSAGE_EVENT_TYPE.TOOL_CALL_START,
      args: {},
    });
    const recentIds = await appendLargeEvents();
    const transactions = new PartitionTransactions(journal);
    const key = partitionThinkingIndexKey(scope.turnScopeId);
    const inspectIndex = (...keys) =>
      journal.usingSnapshot((snapshot) =>
        transactions.withCollectionReader(snapshot, (read) =>
          read({ collection: "metadata", keys }),
        ),
      );
    const before = await inspectIndex(key);
    assert.equal(before.get(key).value.length, 13);
    await append(
      {
        ...tool,
        eventType: MESSAGE_EVENT_TYPE.TOOL_CALL_END,
        success: true,
        durationMs: 1,
        result: JSON.stringify({ ok: true, path: { view: "workspace", path: "late.txt" } }),
      },
      { scopeId: "late-result", sequence: 1 },
    );
    const readPreview = (snapshot) =>
      readPartitionLatestThinking(
        (operation) => new PartitionTransactions(journal).withCollectionReader(snapshot, operation),
        { sessionId, parentSessionId: "" },
        snapshot,
        { turnScopeId: scope.turnScopeId },
      );
    await journal.usingSnapshot(async (snapshot) => {
      const previous = await readPreview(snapshot);
      assert.deepEqual(
        previous.toolEvents.map(({ toolCallId }) => toolCallId),
        [
          ...recentIds
            .slice(-5)
            .flatMap((id) => [id, id])
            .slice(1),
          tool.toolCallId,
        ],
      );
      const late = previous.toolEvents.at(-1);
      assert.equal(late.eventType, MESSAGE_EVENT_TYPE.TOOL_CALL_END);
      assert.equal(late.sequenceScopeId, "late-result");
      const commandId = `${action}-thinking-turn`;
      const anchor = { turnScopeId: scope.turnScopeId };
      const result = await messages.commit(
        await prepare(
          journal,
          messages,
          commandId,
          action === "delete"
            ? { messageDeletion: { commandId, anchor } }
            : {
                turnReplacement: {
                  command: {
                    commandId,
                    anchor,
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
              },
        ),
      );
      assert.equal(result.status, "committed");
      assert.deepEqual(await readPreview(snapshot), previous);
      const range = await journal.usingSnapshot((snapshot) =>
        transactions.withCollectionReader(snapshot, (read) =>
          read({ collection: "turnOutbox", keys: [scope.turnScopeId] }),
        ),
      );
      const { removedThrough, lastOrdinal } = range.get(scope.turnScopeId).value;
      assert.equal(removedThrough, lastOrdinal);
      const retired = await inspectIndex(key);
      assert.deepEqual(retired.get(key).value, []);
      await assert.rejects(
        append({
          ...retiredCall,
          eventType: MESSAGE_EVENT_TYPE.TOOL_CALL_END,
          success: true,
          durationMs: 1,
          result: JSON.stringify({ ok: true }),
        }),
        {
          code: "SESSION_COMMIT_INPUT_INVALID",
          message: "Authority event requires a visible turn",
        },
      );
      assert.deepEqual(await journal.usingSnapshot(readPreview), {
        activityTimeline: [],
        interjection: null,
        toolEvents: [],
        thinkingDetailCount: 0,
        thinkingDetailGeneration: journal.head.sequence,
      });
    });
    await journal.close();
    const cold = await PartitionJournal.open({ root, sessionId });
    context.after(() => cold.close());
    await using reader = await open(cold, sessionId);
    const projection = await reader.readDisplayProjection();
    assert.deepEqual(
      projection.messages.map(({ turnScopeId }) => turnScopeId),
      action === "delete" ? [] : ["replacement-turn"],
    );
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
