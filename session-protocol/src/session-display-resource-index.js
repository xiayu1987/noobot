/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { partitionJournalError } from "./errors.js";
import { readDirectoryOrdinals, updateOrdinalDirectory } from "./ordinal-directory.js";
import {
  emptySessionDisplayOrderPage,
  encodeSessionDisplayOrderKey,
  readSessionDisplayOrderWindow,
  seekSessionDisplayOrderKey,
  updateSessionDisplayOrder,
} from "./session-display-order-index.js";

const resourceKey = (resource, kind, ...parts) =>
  `display:resource:${JSON.stringify([resource, kind, ...parts])}`;
const corrupt = (message) => {
  throw partitionJournalError("SESSION_STORAGE_CORRUPT", message);
};

function resourceStore(store, resource) {
  if (typeof resource !== "string" || resource.length === 0)
    throw new TypeError("Resource index requires an explicit resource key");
  const get = (kind, ...parts) => store.get(resourceKey(resource, kind, ...parts));
  const set = (kind, parts, value) => store.set(resourceKey(resource, kind, ...parts), value);
  const remove = (kind, ...parts) => store.remove(resourceKey(resource, kind, ...parts));
  const readCount = async (kind, ...parts) => {
    const value = await get(kind, ...parts);
    if (value === null) return 0;
    if (!Number.isSafeInteger(value) || value < 1) corrupt("Invalid resource index count");
    return value;
  };
  const order = {
    get: async (prefix) =>
      (await get("order", prefix)) ?? (prefix === "" ? emptySessionDisplayOrderPage() : null),
    set: (prefix, value) => set("order", [prefix], value),
    remove: (prefix) => remove("order", prefix),
  };
  const members = (position) => {
    const readPage = async (prefix) =>
      (await get("members", position, prefix)) ?? (prefix === "" ? { ordinals: [] } : null);
    return {
      getMany: async (prefixes) =>
        new Map(
          await Promise.all(prefixes.map(async (prefix) => [prefix, await readPage(prefix)])),
        ),
      set: (prefix, value) => set("members", [position, prefix], value),
      remove: (prefix) => remove("members", position, prefix),
      ordinals: (bounds) => readDirectoryOrdinals(readPage, bounds),
    };
  };
  return { get, set, remove, readCount, order, members };
}

async function updateResourcePosition(index, position, edits) {
  const beforeCount = await index.readCount("size", position);
  let nextCount = beforeCount;
  const directory = index.members(position);
  for (const { reference, before, after } of edits) {
    if (
      typeof before !== "boolean" ||
      typeof after !== "boolean" ||
      before === after ||
      typeof reference.messageUid !== "string" ||
      !reference.messageUid ||
      typeof reference.position !== "string" ||
      !Number.isSafeInteger(reference.sessionOrdinal) ||
      reference.sessionOrdinal < 1
    )
      throw new TypeError("Invalid resource reference transition");
    const parts = [position, reference.sessionOrdinal];
    const existing = await index.get("source", ...parts);
    if (
      (existing !== null) !== before ||
      (before &&
        (existing.messageUid !== reference.messageUid || existing.position !== reference.position))
    )
      corrupt("Resource reference transition disagrees with stored membership");
    await updateOrdinalDirectory(directory, reference.sessionOrdinal, after);
    if (after)
      index.set("source", parts, {
        messageUid: reference.messageUid,
        position: reference.position,
      });
    else index.remove("source", ...parts);
    nextCount += Number(after) - Number(before);
  }
  if (!Number.isSafeInteger(nextCount) || nextCount < 0)
    corrupt("Invalid resource membership count");
  if (nextCount === beforeCount)
    return { order: edits[0].order, before: beforeCount > 0, after: nextCount > 0 };
  if (nextCount) index.set("size", [position], nextCount);
  else {
    index.remove("size", position);
    index.remove("members", position, "");
  }
  return { order: edits[0].order, before: beforeCount > 0, after: nextCount > 0 };
}

export async function updateSessionDisplayResourceIndex(store, resource, changes) {
  const index = resourceStore(store, resource);
  const count = await index.readCount("count");
  const grouped = Map.groupBy(changes, ({ order }) => encodeSessionDisplayOrderKey(order));
  const orderChanges = [];
  for (const [position, edits] of grouped) {
    const change = await updateResourcePosition(index, position, edits);
    if (change.before !== change.after) orderChanges.push(change);
  }
  const next = await updateSessionDisplayOrder(index.order, count, orderChanges);
  if (next === count) return;
  if (next) index.set("count", [], next);
  else {
    index.remove("count");
    index.remove("order", "");
  }
}

export async function verifySessionDisplayResourceReference(store, resource, order, reference) {
  const index = resourceStore(store, resource);
  const position = encodeSessionDisplayOrderKey(order);
  const count = await index.readCount("count");
  if (
    (await seekSessionDisplayOrderKey(index.order.get, { count, atOrBefore: position })) !==
    position
  )
    corrupt("Missing resource order membership");
  const stored = await index.get("source", position, reference.sessionOrdinal);
  if (stored?.messageUid !== reference.messageUid || stored?.position !== reference.position)
    corrupt("Missing resource authority reference");
  for await (const ordinal of index
    .members(position)
    .ordinals({ after: reference.sessionOrdinal - 1 })) {
    if (ordinal === reference.sessionOrdinal) return;
    break;
  }
  corrupt("Missing resource source membership");
}

async function readResourceSource(index, position, sessionOrdinal) {
  const source = await index.get("source", position, sessionOrdinal);
  if (
    typeof source?.messageUid !== "string" ||
    !source.messageUid ||
    typeof source.position !== "string"
  )
    corrupt("Missing resource source reference");
  return { ...source, sessionOrdinal };
}

export async function seekSessionDisplayResource(store, resource, atOrBefore = null) {
  const index = resourceStore(store, resource);
  const count = await index.readCount("count");
  const position = await seekSessionDisplayOrderKey(index.order.get, { count, atOrBefore });
  if (position === null) return null;
  for await (const sessionOrdinal of index.members(position).ordinals()) {
    return readResourceSource(index, position, sessionOrdinal);
  }
  corrupt("Resource order points to an empty source directory");
}

export async function* iterateSessionDisplayResources(store, resource, cursor) {
  const index = resourceStore(store, resource);
  const count = await index.readCount("count");
  let orderOffset = cursor?.orderOffset ?? 0;
  let sourceAfter = cursor?.sourceAfter ?? 0;
  if (orderOffset > count || (orderOffset === count && sourceAfter !== 0))
    throw new TypeError("Resource cursor is outside its retained index");
  while (orderOffset < count) {
    const [position] = await readSessionDisplayOrderWindow(index.order.get, {
      count,
      after: orderOffset,
      length: 1,
    });
    for await (const sessionOrdinal of index.members(position).ordinals({ after: sourceAfter })) {
      const source = await readResourceSource(index, position, sessionOrdinal);
      yield { ...source, sessionOrdinal, cursor: { orderOffset, sourceAfter: sessionOrdinal } };
    }
    orderOffset += 1;
    sourceAfter = 0;
  }
}
