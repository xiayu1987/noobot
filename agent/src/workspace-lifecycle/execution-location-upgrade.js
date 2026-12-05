/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path } from "@noobot/path-resolver";
import { WORKSPACE_LAYOUT } from "@noobot/workspace-protocol";
import { partitionJournalError } from "@noobot/session-protocol/partition-journal";
import { requireExecutionSessionDirectory } from "@noobot/session-protocol/execution-location-publication";
import { fsRename, fsRm } from "@noobot/storage-engine/fs-adapter";
import { syncStorageDirectory, withStorageCleanup } from "@noobot/storage-engine/durable-file";
import { readSessionDeletionState } from "../session/session-deletion-state.js";
import { readPartitionStorageRoot } from "../session/session-storage-authority.js";
import { readJournalHead } from "../session/partition-storage/journal-io.js";
import { PartitionJournal } from "../session/partition-storage/partition-journal.js";
import { PartitionTransactions } from "../session/partition-storage/partition-transactions.js";
import { planPartitionExecutionLocations } from "../session/partition-storage/partition-execution-location-index.js";
import {
  executionLocationStoreRoot,
  withExecutionLocationStore,
} from "../session/partition-storage/workspace-execution-location-store.js";
import { discoverSessionDirectories, ignoreSessionProgress } from "./session-directory-walk.js";

async function indexSession({ base, source, sessions, store, signal }) {
  if (source.error) throw source.error;
  const { sessionDir } = source;
  const root = await readPartitionStorageRoot(sessionDir);
  if (root === null)
    throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Execution locator source is missing");
  const { sessionId } = await readJournalHead(root, { readBytes: 0 });
  if (Object.hasOwn(sessions, sessionId)) return;
  const sessionDirectory = requireExecutionSessionDirectory(
    path.relative(base, sessionDir).split(path.sep).join("/"),
  );
  const journal = await PartitionJournal.open({ root, sessionId });
  await withStorageCleanup(
    () =>
      journal.withPublicationSnapshot((snapshot) =>
        journal.withRecordReader(snapshot, async () => {
          const keys = await new PartitionTransactions(journal).readKeysByCollection(snapshot, [
            "lifecycle",
          ]);
          const turns = [...keys.get("lifecycle")];
          const limit = snapshot.limits.pageRecords;
          for (let offset = 0; offset < turns.length; offset += limit) {
            signal?.throwIfAborted();
            const mutations = await planPartitionExecutionLocations({
              journal,
              snapshot,
              sessionDirectory,
              turnScopeIds: turns.slice(offset, offset + limit),
              store,
            });
            if (mutations.length) await store.commit(mutations);
          }
        }),
      ),
    () => journal.close(),
  );
}

export async function rebuildUnpublishedExecutionLocations({
  base,
  scopedSessionRoots,
  signal,
  onSessionProcessed = ignoreSessionProgress,
}) {
  signal?.throwIfAborted();
  const target = executionLocationStoreRoot(base);
  const stage = `${target}.stage`;
  const { sessions } = await readSessionDeletionState(base);
  const roots = new Set([WORKSPACE_LAYOUT.SESSION_DIR, ...scopedSessionRoots]);
  await fsRm(stage, { recursive: true, force: true });
  await withExecutionLocationStore(stage, { initialize: true, writable: true }, async (store) => {
    for await (const source of discoverSessionDirectories(base, roots)) {
      signal?.throwIfAborted();
      await indexSession({ base, source, sessions, store, signal });
      onSessionProcessed();
    }
  });
  signal?.throwIfAborted();
  await fsRm(target, { recursive: true, force: true });
  await fsRename(stage, target);
  await syncStorageDirectory(path.dirname(target));
}
