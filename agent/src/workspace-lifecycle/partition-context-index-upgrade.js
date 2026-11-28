/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { contextSourceMessageMembership } from "@noobot/context-protocol/assembly/source";
import { rebuildPartitionContextIndex } from "../session/partition-storage/partition-context-index.js";
import {
  commitPartitionUpgradeWindow,
  readPartitionUpgradeMessages,
  rebuildPartitionUpgradeWindows,
} from "./partition-upgrade-windows.js";

async function rebuildWindow(context, after, limit) {
  const { snapshot, records } = await readPartitionUpgradeMessages(context, after, limit);
  const injections = records.filter(
    (record) => contextSourceMessageMembership(record.message).injectionKey !== null,
  );
  if (!injections.length) return;
  await commitPartitionUpgradeWindow(
    context,
    snapshot,
    async (...[, view]) => {
      const mutations = [];
      await rebuildPartitionContextIndex(view, mutations, injections);
      return { action: "commit", mutations, result: {} };
    },
    "Context index upgrade was not committed",
  );
}

export async function rebuildPartitionContextCandidates(context, signal) {
  await rebuildPartitionUpgradeWindows(context, {
    count: context.source.count,
    signal,
    rebuild: rebuildWindow,
  });
}
