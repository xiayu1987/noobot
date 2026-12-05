/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isDeepStrictEqual } from "node:util";
import {
  decodeSessionDisplayOrderKey,
  encodeSessionDisplayOrderKey,
  verifySessionDisplayResourceReference,
  readSessionDisplayOrderWindow,
  sessionDisplayIdentityKey,
  sessionDisplayDependencyDirectory,
  sessionDisplayArtifactResultKey,
} from "@noobot/session-protocol/session-reader";
import { partitionJournalError } from "@noobot/session-protocol/partition-journal";
import { createPartitionIndexMutations } from "../session/partition-storage/partition-index-mutations.js";
import { readSessionOrderRecords } from "../session/partition-storage/partition-message-reader.js";
import {
  stageDisplayRowResources,
  stageDisplayResourceSources,
  displayResourceKeys,
} from "../session/partition-storage/partition-display-resources.js";
import {
  readPartitionDisplayStatistics,
  readPartitionDisplayPresentationOrder,
} from "../session/partition-storage/partition-display-publication.js";
import { readDisplayAssistantCount } from "../session/partition-storage/partition-display-artifacts.js";
import {
  commitPartitionUpgradeWindow,
  rebuildPartitionUpgradeWindows,
} from "./partition-upgrade-windows.js";

async function readRows(read, after, length, count) {
  const get = async (key) =>
    (await read({ collection: "metadata", keys: [key] })).get(key)?.value ?? null;
  const keys = await readSessionDisplayOrderWindow((prefix) => get(`display:order:${prefix}`), {
    count,
    after,
    length,
  });
  const rows = [];
  for (const key of keys) {
    const stored = await get(`display:row:${key}`);
    if (stored === null)
      throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Missing display upgrade row");
    const record =
      stored.turnPlaceholder === true
        ? null
        : (await read({ collection: "messages", keys: [stored.messageUid] })).get(stored.messageUid)
            ?.value;
    if (stored.turnPlaceholder !== true && record?.sessionOrdinal !== stored.sessionOrdinal)
      throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Missing display upgrade source");
    rows.push({ order: decodeSessionDisplayOrderKey(key), row: { ...record?.message, ...stored } });
  }
  return rows;
}

async function rebuildRows(context, after, length) {
  const { journal, transactions, displayCount } = context;
  const { snapshot, rows } = await journal.withPublicationSnapshot(async (snapshot) => ({
    snapshot,
    rows: await transactions.withCollectionReader(snapshot, (read) =>
      readRows(read, after, length, displayCount),
    ),
  }));
  await commitPartitionUpgradeWindow(
    context,
    snapshot,
    async (...[, view]) => {
      const mutations = [];
      const plan = createPartitionIndexMutations(view, mutations);
      await stageDisplayRowResources(plan, [], rows);
      for (const { row } of rows)
        if (row.role === "assistant")
          plan.remove(
            "metadata",
            `display:presentation:${JSON.stringify(row.presentationMessageId)}`,
          );
      await plan.apply();
      return { action: "commit", mutations, result: {} };
    },
    "Display resource identity upgrade was not committed",
  );
}

async function artifactSources(read, snapshot, scope, records) {
  const get = async (collection, key) =>
    (await read({ collection, keys: [key] })).get(key)?.value ?? null;
  const result = [];
  for (const record of records) {
    const message = record.message;
    if (message.role !== "tool" || !message.tool_call_id) continue;
    const { turnScopeId } = message;
    const directory = sessionDisplayDependencyDirectory(
      { get: (key) => get("metadata", key) },
      turnScopeId,
      "artifact-call",
      message.tool_call_id,
    );
    const first = await directory.first();
    if (
      first === null ||
      (await get("metadata", sessionDisplayArtifactResultKey(turnScopeId, first))) !==
        record.turnOrdinal
    )
      continue;
    if ((await readDisplayAssistantCount(get, turnScopeId)) !== 1) continue;
    const order = await readPartitionDisplayPresentationOrder(
      read,
      { snapshot, scope, generation: snapshot.sequence },
      turnScopeId,
    );
    if (order === null)
      throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Missing artifact resource owner");
    result.push({ order, record });
  }
  return result;
}

async function rebuildArtifacts(context, after, length) {
  const { journal, transactions, source } = context;
  const { snapshot, sources } = await journal.withPublicationSnapshot(async (snapshot) => ({
    snapshot,
    sources: await transactions.withCollectionReader(snapshot, async (read) => {
      const records = await readSessionOrderRecords({
        read,
        snapshot,
        scope: source.scope,
        count: source.count,
        page: { after },
        limit: length,
      });
      return artifactSources(read, snapshot, source.scope, records);
    }),
  }));
  if (sources.length === 0) return;
  await commitPartitionUpgradeWindow(
    context,
    snapshot,
    async (...[, view]) => {
      const mutations = [];
      const plan = createPartitionIndexMutations(view, mutations);
      await stageDisplayResourceSources(plan, [], sources);
      await plan.apply();
      return { action: "commit", mutations, result: {} };
    },
    "Artifact resource upgrade was not committed",
  );
}

async function withDisplayCount(context) {
  const stats = await context.journal.withPublicationSnapshot((snapshot) =>
    context.transactions.withCollectionReader(snapshot, readPartitionDisplayStatistics),
  );
  return { ...context, displayCount: stats.displayMessageCount };
}

export async function rebuildPartitionDisplayResources(context, signal) {
  const display = await withDisplayCount(context);
  await rebuildPartitionUpgradeWindows(display, {
    count: display.displayCount,
    signal,
    rebuild: rebuildRows,
  });
  await rebuildPartitionUpgradeWindows(context, {
    count: context.source.count,
    signal,
    rebuild: rebuildArtifacts,
  });
}

export async function verifyPartitionDisplayResources(context, signal) {
  const display = await withDisplayCount(context);
  await rebuildPartitionUpgradeWindows(display, {
    count: display.displayCount,
    signal,
    rebuild: async (context, after, length) =>
      context.journal.withPublicationSnapshot((snapshot) =>
        context.transactions.withCollectionReader(snapshot, async (read) => {
          const rows = await readRows(read, after, length, context.displayCount);
          for (const { order, row } of rows) {
            const key = sessionDisplayIdentityKey(row);
            const stored = (await read({ collection: "metadata", keys: [key] })).get(key)?.value;
            if (
              !isDeepStrictEqual(stored, {
                position: encodeSessionDisplayOrderKey(order),
                turnScopeId: row.turnScopeId,
              })
            )
              throw partitionJournalError(
                "SESSION_STORAGE_CORRUPT",
                "Display resource identity upgrade is incomplete",
              );
            const retiredKey = `display:presentation:${JSON.stringify(row.presentationMessageId)}`;
            if (
              row.role === "assistant" &&
              (
                await read({
                  collection: "metadata",
                  keys: [retiredKey],
                })
              ).get(retiredKey) !== null
            )
              throw partitionJournalError(
                "SESSION_STORAGE_CORRUPT",
                "Obsolete display identity remains after upgrade",
              );
            if (row.turnPlaceholder !== true)
              await verifySources(read, [
                { order, record: { message: row, sessionOrdinal: row.sessionOrdinal } },
              ]);
          }
        }),
      ),
  });
  await rebuildPartitionUpgradeWindows(context, {
    count: context.source.count,
    signal,
    rebuild: async (context, after, length) =>
      context.journal.withPublicationSnapshot((snapshot) =>
        context.transactions.withCollectionReader(snapshot, async (read) => {
          const records = await readSessionOrderRecords({
            read,
            snapshot,
            scope: context.source.scope,
            count: context.source.count,
            page: { after },
            limit: length,
          });
          await verifySources(
            read,
            await artifactSources(read, snapshot, context.source.scope, records),
          );
        }),
      ),
  });
}

async function verifySources(read, sources) {
  const store = {
    get: async (key) =>
      (await read({ collection: "metadata", keys: [key] })).get(key)?.value ?? null,
  };
  for (const { order, record } of sources) {
    const reference = {
      messageUid: record.message.messageUid,
      sessionOrdinal: record.sessionOrdinal,
      position: encodeSessionDisplayOrderKey(order),
    };
    for (const key of displayResourceKeys(record.message))
      await verifySessionDisplayResourceReference(store, key, order, reference);
    for (const mutation of record.message.mutationRefs ?? [])
      await verifySessionDisplayResourceReference(
        store,
        `revision:${mutation.mutationId}`,
        [0, mutation.revision, 0],
        reference,
      );
  }
}
