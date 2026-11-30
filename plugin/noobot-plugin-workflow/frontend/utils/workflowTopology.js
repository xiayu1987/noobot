/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { text } from "@noobot/shared/value";

function indexNodes(nodes) {
  const entries = new Map();
  for (const node of nodes) {
    const id = text(node?.nodeId);
    if (!id || entries.has(id)) continue;
    entries.set(id, {
      node,
      order: entries.size,
      incomingOrder: Number.MAX_SAFE_INTEGER,
      indegree: 0,
      outgoing: [],
      rank: 0,
      visited: false,
    });
  }
  return entries;
}

function connectNodes(entries, flowtos) {
  flowtos.forEach((flowto, index) => {
    const from = entries.get(text(flowto?.from));
    const to = entries.get(text(flowto?.to));
    if (!from || !to) return;
    from.outgoing.push(to);
    to.indegree += 1;
    to.incomingOrder = Math.min(to.incomingOrder, index);
  });
}

function assignRanks(entries) {
  const queue = Array.from(entries.values()).filter((entry) => entry.indegree === 0);
  for (let cursor = 0; cursor < queue.length; cursor += 1) {
    const entry = queue[cursor];
    entry.visited = true;
    for (const target of entry.outgoing) {
      target.rank = Math.max(target.rank, entry.rank + 1);
      target.indegree -= 1;
      if (target.indegree === 0) queue.push(target);
    }
  }
  let lastRank = 0;
  for (const entry of entries.values()) lastRank = Math.max(lastRank, entry.rank);
  for (const entry of entries.values()) {
    if (entry.visited) continue;
    lastRank += 1;
    entry.rank = lastRank;
  }
}

function collectRows(entries) {
  const rows = new Map();
  for (const entry of entries.values()) {
    if (!rows.has(entry.rank)) rows.set(entry.rank, []);
    rows.get(entry.rank).push(entry);
  }
  return Array.from(rows.entries())
    .sort(([leftRank], [rightRank]) => leftRank - rightRank)
    .map(([rank, row]) => ({
      key: `rank_${rank}`,
      nodes: row
        .sort((left, right) => left.incomingOrder - right.incomingOrder || left.order - right.order)
        .map((entry) => entry.node),
    }));
}

export function buildTopologyRows(nodes, flowtos) {
  if (!Array.isArray(nodes) || !Array.isArray(flowtos) || !nodes.length) return [];
  if (!flowtos.some((flowto) => text(flowto?.from) && text(flowto?.to))) return [];
  const entries = indexNodes(nodes);
  connectNodes(entries, flowtos);
  assignRanks(entries);
  return collectRows(entries);
}
