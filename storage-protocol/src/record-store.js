/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export const STORAGE_RECORD_STORE = Object.freeze({
  version: 1,
  head: "head.json",
  intent: "commit.json",
});

export function requireStorageRecordKey(collection, key) {
  if (!/^[a-z][a-z0-9-]*$/.test(collection) || typeof key !== "string" || !key)
    throw new TypeError("Record store requires a collection and nonempty string key");
}

export function requireStorageRecordHead(head) {
  if (
    head?.version !== STORAGE_RECORD_STORE.version ||
    !Number.isSafeInteger(head.sequence) ||
    head.sequence < 0 ||
    !Array.isArray(head.collections) ||
    head.collections.length === 0 ||
    new Set(head.collections).size !== head.collections.length
  )
    throw new TypeError("Invalid record store head");
  for (const name of head.collections) requireStorageRecordKey(name, "key");
  return head;
}

export function requireStorageRecordEntry(entry) {
  requireStorageRecordKey(entry?.collection, entry?.key);
  if (
    !Array.isArray(entry.position) ||
    entry.position.length !== 2 ||
    entry.position.some((n) => !Number.isSafeInteger(n) || n < 0) ||
    !Object.hasOwn(entry, "value")
  )
    throw new TypeError("Invalid record store entry");
  return entry;
}

export function requireStorageRecordMutations(mutations, collections) {
  if (!Array.isArray(mutations) || mutations.length === 0)
    throw new TypeError("Record store commit requires mutations");
  const keys = new Set();
  for (const mutation of mutations) {
    requireStorageRecordKey(mutation?.collection, mutation?.key);
    const key = JSON.stringify([mutation.collection, mutation.key]);
    if (
      !collections.includes(mutation.collection) ||
      keys.has(key) ||
      !["insert", "replace", "delete"].includes(mutation.type) ||
      (mutation.type !== "delete" && !Object.hasOwn(mutation, "value"))
    )
      throw new TypeError("Invalid record store mutation");
    keys.add(key);
  }
  return mutations;
}

export function requireStorageRecordIntent(intent) {
  requireStorageRecordHead(intent?.head);
  if (
    !Number.isSafeInteger(intent.previousSequence) ||
    intent.head.sequence !== intent.previousSequence + 1 ||
    !Array.isArray(intent.entries) ||
    intent.entries.length === 0
  )
    throw new TypeError("Invalid record store commit intent");
  const keys = new Set();
  for (const item of intent.entries) {
    requireStorageRecordKey(item?.collection, item?.key);
    const key = JSON.stringify([item.collection, item.key]);
    if (!intent.head.collections.includes(item.collection) || keys.has(key))
      throw new TypeError("Invalid record store commit entry");
    keys.add(key);
    if (item.entry === null) continue;
    const entry = requireStorageRecordEntry(item.entry);
    if (
      entry.collection !== item.collection ||
      entry.key !== item.key ||
      entry.position[0] > intent.head.sequence
    )
      throw new TypeError("Record store commit identity mismatch");
  }
  return intent;
}
