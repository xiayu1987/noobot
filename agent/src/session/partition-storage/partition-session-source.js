/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { PARTITION_SESSION_ARTIFACT_EVENTS } from "@noobot/session-protocol/partition-collections";
import { partitionJournalError } from "@noobot/session-protocol/partition-journal";
import { assertExecutionLocationTurn } from "@noobot/session-protocol/execution-location-index";
import {
  readPartitionLifecycleHeader,
  readPartitionTurnStateWindow,
} from "@noobot/session-protocol/partition-session-state";
import { checkPartitionMessageStorage } from "./partition-message-record.js";
import { readPartitionSessionArtifactEventWindow } from "./partition-outbox.js";
import { PartitionTransactions } from "./partition-transactions.js";
import { PartitionSessionTransactions } from "./partition-session-transactions.js";
import { readTaskArtifacts } from "../../runtime/tool-tasks/task-repository.js";
import { readPartitionReplacement } from "@noobot/session-protocol/partition-turn-visibility";
import { readPartitionSessionAutoTitle } from "./partition-session-title.js";

function readTurnStatePage(transactions, snapshot, turnScopeIds, readHeader) {
  return transactions.read(snapshot, async (read, scope, { generation }) =>
    readPartitionTurnStateWindow(read, snapshot, turnScopeIds, {
      header: await readHeader(read),
      checkMessage: (record, messageUid) =>
        checkPartitionMessageStorage(record, { snapshot, scope, messageUid, generation }),
    }),
  );
}

export function readPartitionTurnStatePage({ journal, snapshot, scope, turnScopeIds }) {
  return readTurnStatePage(
    new PartitionSessionTransactions(journal, scope),
    snapshot,
    turnScopeIds,
    readPartitionLifecycleHeader,
  );
}

async function readLifecycle(transactions, snapshot, keys) {
  const header = await transactions.read(snapshot, readPartitionLifecycleHeader);
  const turns = new Map();
  const limit = snapshot.limits.pageRecords;
  for (let offset = 0; offset < keys.length;) {
    const page = await readTurnStatePage(
      transactions,
      snapshot,
      keys.slice(offset, offset + limit),
      () => header,
    );
    for (const turn of page.filter((entry) => entry !== null)) turns.set(turn.turnScopeId, turn);
    offset += page.length;
  }
  if (header.activeTurnScopeId && !turns.has(header.activeTurnScopeId))
    throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Missing active lifecycle turn");
  return { ...header, turns: Object.fromEntries(turns) };
}

async function readArtifactEvents(transactions, snapshot, ids) {
  const events = [];
  let offset = 0;
  while (offset < ids.length) {
    const window = await transactions.read(snapshot, (read, scope) =>
      readPartitionSessionArtifactEventWindow(read, scope, snapshot, { ids, offset }),
    );
    offset += window.length;
    events.push(...window.filter((event) => event !== null));
  }
  events.sort((left, right) => left.ordinal - right.ordinal);
  return events.map(({ envelope }) => envelope);
}

async function readLocatedExecutionTurns({ journal, snapshot, scope, executionLocations }) {
  const turns = [];
  for (let offset = 0; offset < executionLocations.length;) {
    const locations = executionLocations.slice(offset, offset + snapshot.limits.pageRecords);
    const page = await readPartitionTurnStatePage({
      journal,
      snapshot,
      scope,
      turnScopeIds: locations.map(({ turnScopeId }) => turnScopeId),
    });
    if (page.length === 0 || page.some((turn) => turn === null))
      throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Execution location turn is missing");
    for (const [index, turn] of page.entries())
      assertExecutionLocationTurn(locations[index], snapshot, turn);
    turns.push(...page);
    offset += page.length;
  }
  return turns;
}

export function readPartitionExecutionSource({ journal, snapshot, scope, executionLocations }) {
  return journal.withRecordReader(snapshot, async () => {
    if (executionLocations !== undefined)
      return {
        ...scope,
        turns: await readLocatedExecutionTurns({ journal, snapshot, scope, executionLocations }),
      };
    const collections = new PartitionTransactions(journal);
    const keys = await collections.readKeysByCollection(snapshot, ["lifecycle"]);
    const { turns } = await readLifecycle(
      new PartitionSessionTransactions(journal, scope),
      snapshot,
      [...keys.get("lifecycle")],
    );
    return { ...scope, turns: Object.values(turns) };
  });
}

export async function readPartitionSessionSource({
  taskScope,
  journal,
  snapshot,
  scope,
  messages,
  readMessagePage,
}) {
  const collections = new PartitionTransactions(journal);
  const metadata = await messages.readMetadata({ snapshot });
  const autoTitle = await readPartitionSessionAutoTitle({ journal, snapshot, scope });
  const keys = await collections.readKeysByCollection(snapshot, [
    "lifecycle",
    "replacements",
    "timings",
    PARTITION_SESSION_ARTIFACT_EVENTS,
  ]);
  const replacedTurns = {};
  const turnTimings = [];
  const define = (record, key, value) =>
    Object.defineProperty(record, key, { value, enumerable: true });
  const transactions = new PartitionSessionTransactions(journal, scope);
  const { sequence, activeTurnScopeId, turns } = await readLifecycle(transactions, snapshot, [
    ...keys.get("lifecycle"),
  ]);
  for (const key of keys.get("replacements")) {
    const tombstone = await transactions.read(snapshot, (read) =>
      readPartitionReplacement(
        async (collection, key) =>
          (await read({ collection, keys: [key] })).get(key)?.value ?? null,
        { sessionId: scope.sessionId, turnScopeId: key, lifecycleSequence: sequence },
      ),
    );
    if (tombstone !== null) define(replacedTurns, key, tombstone);
  }
  const timingKeys = [...keys.get("timings")];
  for (let offset = 0; offset < timingKeys.length;) {
    const page = await messages.readTurnTimingWindow({
      snapshot,
      turnScopeIds: timingKeys.slice(offset, offset + snapshot.limits.pageRecords),
    });
    offset += page.length;
    turnTimings.push(...page.filter((timing) => timing !== null));
  }
  const sessionArtifactEvents = await readArtifactEvents(transactions, snapshot, [
    ...keys.get(PARTITION_SESSION_ARTIFACT_EVENTS),
  ]);
  const records = [];
  let cursor = null;
  do {
    const page = await readMessagePage({ cursor });
    records.push(...page.records.map(({ message }) => message));
    cursor = page.nextCursor;
  } while (cursor !== null);
  return {
    ...metadata,
    ...(autoTitle ? { autoTitle } : {}),
    messages: records,
    turnTimings,
    turnLifecycle: {
      sequence,
      activeTurnScopeId,
      turns,
      replacedTurns,
    },
    sessionArtifactEvents,
    backgroundTasks: taskScope ? await readTaskArtifacts(taskScope) : [],
  };
}
