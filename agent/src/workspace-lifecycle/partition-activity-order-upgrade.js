/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  resolveStoredActivityTimelineFact,
  selectCanonicalActivityTimeline,
} from "@noobot/event-protocol/activity-timeline";
import {
  partitionAuthorityEventRecord,
  requireCommittedEventPosition,
} from "../session/partition-storage/partition-event-visibility.js";
import { createPartitionIndexMutations } from "../session/partition-storage/partition-index-mutations.js";
import {
  commitPartitionUpgradeWindow,
  readPartitionUpgradeMessages,
  rebuildPartitionUpgradeWindows,
} from "./partition-upgrade-windows.js";

async function projectRecord(plan, record, scope) {
  if (!record.message.activityTimeline?.length) return null;
  const activityTimeline = [];
  for (const fact of record.message.activityTimeline) {
    const stored = await plan.get("events", fact.eventId);
    const event =
      stored === null ? null : partitionAuthorityEventRecord(stored, fact.eventId, scope);
    if (event !== null) await requireCommittedEventPosition(plan.get, event);
    activityTimeline.push(resolveStoredActivityTimelineFact(fact, record.message, event));
  }
  const message = { ...record.message, activityTimeline };
  selectCanonicalActivityTimeline(message);
  return { ...record, message };
}

async function rebuildWindow(context, after, limit) {
  const { source } = context;
  const { snapshot, records } = await readPartitionUpgradeMessages(context, after, limit);
  if (!records.some((record) => record.message.activityTimeline?.length)) return;
  await commitPartitionUpgradeWindow(
    context,
    snapshot,
    async (...[, view]) => {
      const mutations = [];
      const plan = createPartitionIndexMutations(view, mutations);
      for (const record of records) {
        const projected = await projectRecord(plan, record, source.scope);
        if (projected === null) continue;
        plan.set("messages", record.message.messageUid, projected);
      }
      await plan.apply();
      return { action: "commit", mutations, result: {} };
    },
    "Activity order upgrade was not committed",
  );
}

export async function rebuildPartitionActivityOrder(context, signal) {
  await rebuildPartitionUpgradeWindows(context, {
    count: context.source.count,
    signal,
    rebuild: rebuildWindow,
  });
}
