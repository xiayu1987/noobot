/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  PARTITION_JOURNAL_PUBLICATION_LOCK,
  partitionJournalError,
} from "@noobot/session-protocol/partition-journal";
import { filePath as path } from "@noobot/path-resolver";
import {
  EXECUTION_LOCATION_PUBLICATION,
  createExecutionLocationPublication,
  requireExecutionLocationPublication,
  requireExecutionSessionDirectory,
  resolveExecutionLocationPublication,
  sameExecutionLocationPublication,
} from "@noobot/session-protocol/execution-location-publication";
import { syncStorageDirectory } from "@noobot/storage-engine/durable-file";
import { isFunction } from "@noobot/shared/value";
import { partitionMigrationRoot, readPartitionStorageRoot } from "../session-storage-authority.js";
import { readJournalHead } from "./journal-io.js";
import { PartitionJournal } from "./partition-journal.js";
import { withJournalPublicationLock } from "./journal-publication-lock.js";
import { readJournalSequenceRecord, withJournalRecordReader } from "./journal-record.js";
import { withLockedJournalSnapshot } from "./session-snapshot-store.js";

const address = EXECUTION_LOCATION_PUBLICATION;

function resolveSessionDirectory(workspaceDir, sessionDirectory) {
  if (typeof workspaceDir !== "string" || !path.isAbsolute(workspaceDir))
    throw new TypeError("Execution publication requires an absolute workspace directory");
  return path.join(workspaceDir, ...requireExecutionSessionDirectory(sessionDirectory).split("/"));
}

export async function readExecutionPublication(store) {
  const raw = await store.get(address.collection, address.key);
  return raw === null ? null : requireExecutionLocationPublication(raw);
}

export async function assertExecutionPublicationSettled(store) {
  if ((await readExecutionPublication(store)) !== null)
    throw partitionJournalError(
      "SESSION_COMMIT_UNCERTAIN",
      "Execution location publication is pending",
    );
}

export async function stageExecutionPublication(store, intent) {
  await assertExecutionPublicationSettled(store);
  await insertIntent(store, intent);
}

function insertIntent(store, intent) {
  const value = requireExecutionLocationPublication(structuredClone(intent));
  return store.commit([{ ...address, type: "insert", value }]);
}

function commitLocations(store, mutations) {
  return store.commit([...mutations, { ...address, type: "delete" }]);
}

export function createExecutionBatchPublisher({
  workspaceDir,
  sessionDirectory,
  withStore,
  planLocationMutations,
}) {
  if (!isFunction(withStore) || !isFunction(planLocationMutations))
    throw new TypeError("Execution batch publisher requires a store and location planner");
  const sessionDir = resolveSessionDirectory(workspaceDir, sessionDirectory);
  const migrationRoot = partitionMigrationRoot(sessionDir);
  return async (publish, describeBatch) => {
    const { journal, previous, snapshot, requests } = describeBatch();
    if (journal.root !== sessionDir && journal.root !== migrationRoot)
      throw partitionJournalError(
        "SESSION_STORAGE_IDENTITY",
        "Journal does not belong to execution session directory",
      );
    return withStore(async (store) => {
      await assertExecutionPublicationSettled(store);
      if (requests.length === 0) return publish();
      const intent = createExecutionLocationPublication(sessionDirectory, previous, requests);
      const turnScopeIds = await resolveExecutionLocationPublication(
        intent,
        snapshot,
        (sequence) => requests[sequence - previous.sequence - 1],
      );
      if (turnScopeIds.length === 0) return publish();
      await insertIntent(store, intent);
      await publish();
      await withLockedJournalSnapshot(journal, snapshot, async (retained) => {
        const mutations = await planLocationMutations({
          journal,
          sessionDirectory,
          snapshot: retained,
          turnScopeIds,
          store,
        });
        await commitLocations(store, mutations);
      });
    });
  };
}

async function settlePublication(store, journalRoot, expected, planLocationMutations) {
  const intent = await readExecutionPublication(store);
  if (intent === null) return "already-settled";
  if (!sameExecutionLocationPublication(expected, intent)) return "superseded";
  const journal = new PartitionJournal(journalRoot);
  const head = await readJournalHead(journalRoot, journal.work);
  journal.head = head;
  const mutations = await withLockedJournalSnapshot(journal, head, (snapshot) =>
    withJournalRecordReader(journalRoot, snapshot, async () => {
      const turnScopeIds = await resolveExecutionLocationPublication(
        intent,
        snapshot,
        async (sequence) => {
          const { request } = await readJournalSequenceRecord({
            root: journalRoot,
            head: snapshot,
            sequence,
            work: journal.work,
          });
          return request;
        },
      );
      await syncStorageDirectory(journalRoot);
      if (turnScopeIds === null || turnScopeIds.length === 0) return [];
      return planLocationMutations({
        journal,
        sessionDirectory: intent.sessionDirectory,
        snapshot,
        turnScopeIds,
        store,
      });
    }),
  );
  await commitLocations(store, mutations);
  return "settled";
}

export async function recoverExecutionPublication({
  intent,
  workspaceDir,
  withStore,
  planLocationMutations,
}) {
  const expected = requireExecutionLocationPublication(structuredClone(intent));
  const sessionDir = resolveSessionDirectory(workspaceDir, expected.sessionDirectory);
  const journalRoot = await readPartitionStorageRoot(sessionDir);
  if (journalRoot === null)
    throw partitionJournalError(
      "SESSION_STORAGE_CORRUPT",
      "Execution publication session authority is missing",
    );
  return withJournalPublicationLock(
    path.join(journalRoot, PARTITION_JOURNAL_PUBLICATION_LOCK),
    () =>
      withStore((store) => settlePublication(store, journalRoot, expected, planLocationMutations)),
  );
}
