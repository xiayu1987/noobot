/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  sessionDisplayDependencyDirectory,
  sessionDisplayArtifactResultKey,
} from "@noobot/session-protocol/session-reader";
import {
  PARTITION_MESSAGE_COLLECTIONS as collections,
  partitionMessageEntryKey,
  requirePartitionVisibleMessageTurnOwnership,
} from "@noobot/session-protocol/partition-session-messages";
import { requirePageBounds } from "@noobot/session-protocol/message-read-budget";
import { partitionJournalError } from "@noobot/session-protocol/partition-journal";
import { PartitionSessionTransactions } from "./partition-session-transactions.js";
import { PartitionTransactions } from "./partition-transactions.js";
import { checkMessage, materializeMessage } from "./partition-message-reader.js";
import { requiresDisplayMessageContent } from "../session-summary-builders/message-summary-projection.js";
import { hasToolResultArtifacts } from "../session-summary-builders/turn-artifact-projection.js";
import { readIndexedTurnArtifacts } from "./partition-display-artifacts.js";

const selectContent = (message) =>
  requiresDisplayMessageContent(message) || hasToolResultArtifacts(message);

async function preloadContent(read, sources, snapshot) {
  const keys = [];
  for (const record of sources) {
    if (!selectContent(record.message)) continue;
    for (let ordinal = record.firstChunk; ordinal <= record.lastChunk; ordinal += 1)
      keys.push(partitionMessageEntryKey(collections.content, record.message.messageUid, ordinal));
  }
  const content = new Map();
  for (let offset = 0; offset < keys.length; offset += snapshot.limits.pageRecords) {
    const page = await read({
      collection: collections.content,
      keys: keys.slice(offset, offset + snapshot.limits.pageRecords),
    });
    for (const [key, value] of page) content.set(key, value);
  }
  return (query) =>
    query.collection === collections.content
      ? new Map(query.keys.map((key) => [key, content.get(key)]))
      : read(query);
}

async function collectDisplayDirectoryOrdinals(directory, selection) {
  const { kind, selected, artifactKeys, thinkingTurns, turnScopeId } = selection;
  for await (const ordinal of directory.ordinals()) {
    if (kind === "timeline") thinkingTurns.add(turnScopeId);
    if (kind === "artifact-order")
      artifactKeys.push([sessionDisplayArtifactResultKey(turnScopeId, ordinal), ordinal]);
    else selected.add(ordinal);
  }
}

async function collectDisplayArtifactOrdinals(read, page, winners, messageCount) {
  const results = await read({ collection: "metadata", keys: page.map(([key]) => key) });
  for (const [key, ordinal] of page) {
    const last = results.get(key)?.value;
    if (!Number.isSafeInteger(last) || last < ordinal || last > messageCount || winners.has(last))
      throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Invalid display artifact dependency");
    winners.add(last);
  }
}

async function markThinkingTurn(directory, thinkingTurns, turnScopeId) {
  if ((await directory.first()) !== null) thinkingTurns.add(turnScopeId);
}

async function readTurnDisplayOrdinals(read, selection) {
  const { snapshot, scope, turnScopeId, includeThinkingTimeline, thinkingTurns } = selection;
  const get = async (key) =>
    (await read({ collection: "metadata", keys: [key] })).get(key)?.value ?? null;
  const selected = new Set();
  const artifactKeys = [];
  for (const kind of ["user", "assistants", "timeline", "artifact-order"]) {
    const directory = sessionDisplayDependencyDirectory({ get }, turnScopeId, kind);
    if (kind === "timeline" && !includeThinkingTimeline) {
      await markThinkingTurn(directory, thinkingTurns, turnScopeId);
      continue;
    }
    await collectDisplayDirectoryOrdinals(directory, {
      kind,
      selected,
      artifactKeys,
      thinkingTurns,
      turnScopeId,
    });
  }
  const { summary, turn } = await readIndexedTurnArtifacts(read, { snapshot, scope, turnScopeId });
  if (artifactKeys.length !== summary.toolArtifactCount)
    throw partitionJournalError(
      "SESSION_STORAGE_CORRUPT",
      "Artifact order and published count disagree",
    );
  const winners = new Set();
  const assignedKeys = summary.status === "assigned" ? artifactKeys : [];
  for (let offset = 0; offset < assignedKeys.length; offset += snapshot.limits.pageRecords)
    await collectDisplayArtifactOrdinals(
      read,
      assignedKeys.slice(offset, offset + snapshot.limits.pageRecords),
      winners,
      turn.messageCount,
    );
  return {
    summary,
    winners,
    ordinals: [...new Set([...selected, ...winners])].sort((a, b) => a - b),
  };
}

function collectPublishedArtifactMessages(rows, winners) {
  const byWinner = new Map(
    rows.filter(({ winner }) => winner !== null).map(({ winner, message }) => [winner, message]),
  );
  return Array.from(winners, (winner) => {
    const message = byWinner.get(winner);
    if (message === undefined || !hasToolResultArtifacts(message))
      throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Missing published artifact source");
    return message;
  });
}

export async function readPartitionDisplaySources({
  journal,
  snapshot,
  scope,
  includeThinkingTimeline = false,
  thinkingTurns = new Set(),
}) {
  const transactions = new PartitionSessionTransactions(journal, scope);
  const keys = await new PartitionTransactions(journal).readKeysByCollection(snapshot, [
    collections.turns,
  ]);
  const records = [];
  const artifacts = new Map();
  const artifactMessages = [];
  for (const turnScopeId of keys.get(collections.turns)) {
    const { ordinals, winners, summary } = await transactions.read(snapshot, (read) =>
      readTurnDisplayOrdinals(read, {
        snapshot,
        scope,
        turnScopeId,
        includeThinkingTimeline,
        thinkingTurns,
      }),
    );
    const rows = await readTurnSources({
      transactions,
      snapshot,
      scope,
      turnScopeId,
      ordinals,
      winners,
    });
    artifactMessages.push(...collectPublishedArtifactMessages(rows, winners));
    if (summary.status !== "empty") artifacts.set(turnScopeId, summary);
    records.push(...rows);
  }
  return { records: records.sort((a, b) => a.ordinal - b.ordinal), artifacts, artifactMessages };
}

async function readTurnSources(context) {
  const { snapshot, ordinals } = context;
  const records = [];
  let offset = 0;
  while (offset < ordinals.length) {
    const length = Math.min(snapshot.limits.pageRecords, ordinals.length - offset);
    const page = await readBoundedTurnSources(context, { offset, length });
    records.push(...page);
    offset += page.length;
  }
  return records;
}

async function readBoundedTurnSources(context, { offset, length }) {
  const { transactions, snapshot, scope, turnScopeId, ordinals, winners } = context;
  try {
    return await transactions.read(snapshot, async (read) => {
      const positions = ordinals.slice(offset, offset + length);
      const keys = positions.map((ordinal) =>
        partitionMessageEntryKey(collections.order, turnScopeId, ordinal),
      );
      const order = await read({ collection: collections.order, keys });
      const ids = keys.map((key) => order.get(key)?.value);
      const stored = await read({ collection: collections.messages, keys: ids });
      const sources = ids.map((messageUid, index) =>
        checkMessage(stored.get(messageUid)?.value, {
          snapshot,
          scope,
          generation: snapshot.sequence,
          messageUid,
          turnScopeId,
          turnOrdinal: positions[index],
          indexed: true,
        }),
      );
      const { lifecycle } = await requirePartitionVisibleMessageTurnOwnership(read, sources);
      const readContent = await preloadContent(read, sources, snapshot);
      const budget = requirePageBounds({ after: 0, limit: length });
      return read.readWindow(length, async (index) => {
        const record = sources[index];
        const message = await materializeMessage(readContent, {
          snapshot,
          record,
          lifecycle: lifecycle.get(turnScopeId),
          budget,
          selectContent,
        });
        return {
          ordinal: record.sessionOrdinal,
          message,
          winner: winners.has(record.turnOrdinal) ? record.turnOrdinal : null,
        };
      });
    });
  } catch (error) {
    if (error.code !== "SESSION_QUERY_BUDGET" || length === 1) throw error;
    return readBoundedTurnSources(context, { offset, length: Math.max(1, Math.floor(length / 2)) });
  }
}
