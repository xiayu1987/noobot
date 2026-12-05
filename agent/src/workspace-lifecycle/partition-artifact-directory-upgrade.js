/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  bindArtifactIndex,
  readPartitionArtifactUpgradeTail,
  readPartitionArtifactUpgradeWindow,
} from "../session/partition-storage/partition-outbox.js";
import { createPartitionIndexMutations } from "../session/partition-storage/partition-index-mutations.js";
import {
  commitPartitionUpgradeWindow,
  rebuildPartitionUpgradeWindows,
} from "./partition-upgrade-windows.js";

async function rebuildWindow(context, after, limit) {
  const { journal, transactions, source } = context;
  const { snapshot, events } = await journal.withPublicationSnapshot(async (snapshot) => ({
    snapshot,
    events: await transactions.withCollectionReader(snapshot, (read) =>
      readPartitionArtifactUpgradeWindow(read, { scope: source.scope, snapshot, after, limit }),
    ),
  }));
  if (!events.length) return;
  await commitPartitionUpgradeWindow(
    context,
    snapshot,
    async (view) => {
      const mutations = [];
      const plan = createPartitionIndexMutations(view, mutations);
      const artifacts = bindArtifactIndex(plan);
      for (const { envelope, ordinal } of events) await artifacts.update(envelope, ordinal, true);
      await plan.apply();
      return { action: "commit", mutations, result: {} };
    },
    "Artifact directory upgrade was not committed",
  );
}

export async function rebuildPartitionArtifactDirectory(context, signal) {
  const { journal, transactions, source } = context;
  const count = await journal.withPublicationSnapshot((snapshot) =>
    transactions.withCollectionReader(snapshot, (read) =>
      readPartitionArtifactUpgradeTail(read, source.scope, snapshot),
    ),
  );
  await rebuildPartitionUpgradeWindows(context, { count, signal, rebuild: rebuildWindow });
}
