/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  requireStorageKeyRanges,
  requireStorageOrderedTree,
  requireStorageReadConcurrency,
} from "@noobot/storage-protocol";
import { readStorageBatches } from "./read-batches.js";

export function lowerBound(entries, key) {
  let low = 0;
  let high = entries.length;
  while (low < high) {
    const middle = low + Math.floor((high - low) / 2);
    if (entries[middle][0] < key) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function selectOrderedLeafEntries(node, queries, results) {
  for (const [identity, key] of queries) {
    const entry = node.entries[lowerBound(node.entries, identity)];
    if (entry?.[0] === identity) results.set(key, entry[1]);
  }
}

export function createOrderedTreeReader(contract) {
  const operations = requireStorageOrderedTree(contract);

  function appendPaths(context, { node, queries }, results, next) {
    if (node.level === 0) return selectOrderedLeafEntries(node, queries, results);
    const children = new Map();
    for (const query of queries) {
      const slot = lowerBound(node.entries, query[0]);
      if (slot === node.entries.length || !operations.shouldDescend(context, node, slot, query))
        continue;
      if (!children.has(slot)) children.set(slot, []);
      children.get(slot).push(query);
    }
    for (const [slot, selected] of children)
      next.push({
        ...operations.describeChild(node, node.entries[slot]),
        queries: selected,
      });
  }

  async function readLevel(context, pending, results, concurrency) {
    const next = [];
    await readStorageBatches({
      entries: pending,
      concurrency,
      read: async (entry) => {
        const node = await operations.readNode(context, entry.position);
        operations.validateNode(node, entry);
        return { node, queries: entry.queries };
      },
      accept: (batch) => {
        for (const entry of batch) appendPaths(context, entry, results, next);
      },
    });
    return next;
  }

  async function lookup(context, root, queries, results) {
    const concurrency = requireStorageReadConcurrency(operations.readConcurrency(context));
    if (root === null || queries.length === 0) return results;
    let pending = [{ ...root, queries }];
    while (pending.length) pending = await readLevel(context, pending, results, concurrency);
    return results;
  }

  async function visitRanges(context, root, ranges, acceptLeaf) {
    requireStorageKeyRanges(ranges);
    if (root === null || ranges.length === 0) return;
    async function visit(description, lower, selected) {
      const node = await operations.readNode(context, description.position);
      operations.validateNode(node, description);
      if (lower !== null && node.entries[0][0] <= lower)
        throw operations.error("Overlapping ordered tree pages");
      if (node.level === 0) return acceptLeaf(node);
      for (const entry of node.entries) {
        const bound = entry[0];
        const matching = selected.filter(
          ({ start, end }) => bound >= start && (lower === null || lower < end),
        );
        const previousBound = lower;
        lower = bound;
        if (matching.length)
          await visit(operations.describeChild(node, entry), previousBound, matching);
      }
    }
    await visit(root, null, ranges);
  }

  return Object.freeze({ lookup, visitRanges });
}
