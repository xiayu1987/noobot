/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path } from "@noobot/path-resolver";
import { createJournalCommitter } from "@noobot/storage-engine/journal-committer";
import { planPartitionAppend } from "@noobot/storage-engine/partition-runtime";
import { prepareDurableDirectory } from "@noobot/storage-engine/durable-directory";
import {
  EMPTY_SEALED_COLLECTION,
  PARTITION_CHECKPOINT_JOURNAL_WORK,
  PartitionAdmissionRejection,
  PartitionProjectionBackpressure,
  partitionJournalAdmission,
  partitionJournalBatchBudget,
  partitionJournalError,
  requirePartitionPublicationCapacity,
  createPartitionJournalReference,
} from "@noobot/session-protocol/partition-journal";
import {
  matchesPartitionTransactionRequest,
  partitionEntityKey,
  partitionHistoricalOperationAddress,
  partitionMutationOwner,
  rejectPartitionHistoricalOperation,
  replayPartitionHistoricalOperation,
  requirePartitionEntityReference,
} from "@noobot/session-protocol/partition-transaction";
import { createPartitionCollectionReadBudget } from "@noobot/session-protocol/partition-collection-query";
import { withJournalPublicationLock } from "./journal-publication-lock.js";
import { syncStorageDirectory } from "@noobot/storage-engine/durable-file";
import {
  journalPartitionRuntime,
  journalPartitionPath,
  publishJournalHead,
  readJournalHead,
} from "./journal-io.js";
import { readJournalReceipt, recoverJournalReceiptLocations } from "./journal-reader.js";
import { restorePublishedPartitionTail } from "./journal-recovery.js";
import { publishPartitionDirectory } from "./journal-directory.js";
import { writeJournalOffsets } from "./journal-offsets.js";
import { groupPartitionWrites } from "./journal-write-groups.js";
import { withLockedJournalSnapshot } from "./session-snapshot-store.js";
import { withJournalRecordReader } from "./journal-record.js";
import { lookupPartitionHistoricalOperation } from "./partition-entity-directory.js";
import { withEntityDirectoryPublicationPages } from "./entity-directory-io.js";
import {
  startPartitionCommitPhase,
  finishPartitionCommitPhase,
} from "./partition-commit-observation.js";

function retainReceipt(plan, receipt) {
  const {
    receipts,
    head: { limits },
  } = plan;
  receipts.push(receipt);
  plan.receiptBytes += receipt.bytes;
  while (
    receipts.length - plan.receiptOffset > limits.receiptRecords ||
    plan.receiptBytes > limits.receiptBytes
  )
    plan.receiptBytes -= receipts[plan.receiptOffset++].bytes;
}

function lookupReceipt(receipts, sequence, offset) {
  if (!receipts.length) return undefined;
  const index = sequence - receipts[0].sequence;
  return index < offset ? undefined : receipts[index];
}

function admitItem(owner, plan, item) {
  return partitionJournalAdmission(
    plan.head,
    item.request,
    async (sequence) => {
      const location = lookupReceipt(plan.receipts, sequence, plan.receiptOffset);
      if (location === undefined) return undefined;
      const batchReceipt = plan.batchReceipts.get(sequence);
      if (batchReceipt !== undefined) return batchReceipt;
      const receipt = await readJournalReceipt(
        owner.root,
        plan.committedSnapshot,
        location,
        owner.work,
      );
      plan.batchReceipts.set(sequence, receipt);
      return receipt;
    },
    plan.head.publication === "collections"
      ? (receipt) => matchesPartitionTransactionRequest(receipt, item.request)
      : (receipt) => receipt.digest === item.digest,
  );
}

async function readHistoricalOperation(owner, snapshot, plan, operationId) {
  const { collection, key } = partitionHistoricalOperationAddress(operationId);
  const pending = plan.stagedEntities.get(partitionEntityKey(collection, key));
  if (pending !== undefined) return pending.mutation;
  const readBudget = createPartitionCollectionReadBudget(snapshot);
  const entry = await lookupPartitionHistoricalOperation(owner, snapshot, key, readBudget);
  if (entry === null) return null;
  const { reference } = entry;
  requirePartitionEntityReference(reference, snapshot);
  const slots = await owner.readRecordSlots({
    snapshot,
    reference: reference.record,
    slots: [reference.slot],
    readBudget,
  });
  const mutation = slots.get(reference.slot)?.mutation;
  if (mutation?.collection !== collection || mutation.key !== key)
    throw partitionJournalError(
      "SESSION_STORAGE_CORRUPT",
      "Historical operation reference mismatch",
    );
  return mutation;
}

async function prepareItem(owner, plan, item) {
  const snapshot = plan.committedSnapshot;
  await item.validateScope(snapshot);
  const { request } = item;
  if (request.epoch === null) {
    const mutation = await readHistoricalOperation(owner, snapshot, plan, request.operationId);
    return { historical: replayPartitionHistoricalOperation(mutation, request) };
  }
  const replay = await admitItem(owner, plan, item);
  if (replay) return { replay };
  const historicalStarted = startPartitionCommitPhase();
  try {
    const mutation = await readHistoricalOperation(owner, snapshot, plan, request.operationId);
    rejectPartitionHistoricalOperation(mutation, request.operationId);
  } finally {
    finishPartitionCommitPhase("historicalOperation", historicalStarted);
  }
  const prepareStarted = startPartitionCommitPhase();
  try {
    return { prepared: await item.prepare(snapshot, plan.stagedEntities, plan.head.sequence) };
  } finally {
    finishPartitionCommitPhase("prepareTransaction", prepareStarted);
  }
}

function stageEntities(plan, { request, encodedSlotBytes }, receipt) {
  const record = createPartitionJournalReference(plan.head, receipt);
  for (const [slot, mutation] of request.payload.mutations.entries()) {
    const reference = { record, slot };
    plan.stagedEntities.set(partitionEntityKey(mutation.collection, mutation.key), {
      owner: partitionMutationOwner(mutation.owner, reference),
      reference,
      mutation,
      encodedBytes: encodedSlotBytes[slot],
    });
  }
}

async function planItem(owner, plan, item) {
  const admission = item.prepare
    ? await prepareItem(owner, plan, item)
    : { replay: await admitItem(owner, plan, item) };
  if (admission.replay) return { item, receipt: admission.replay, replayed: true };
  if (Object.hasOwn(admission, "historical"))
    return { item, historical: admission.historical, replayed: true };
  if (admission.prepared && Object.hasOwn(admission.prepared, "aborted"))
    return { item, aborted: admission.prepared.aborted };
  item = { ...item, ...admission.prepared };
  if (plan.publishedBytes + item.frame.length > plan.byteBudget) return null;
  const appended = planPartitionAppend(plan.head, item.frame.length);
  if (plan.head.publication === "journal") requirePartitionPublicationCapacity(appended.next);
  const receipt = {
    sequence: appended.next.sequence,
    digest: item.digest,
    payload: item.request.payload,
    bytes: item.frame.length,
    cursor: appended.cursor,
    end: { ...appended.next.tail },
  };
  const states = await owner.planPublication(
    {
      previous: plan.committedSnapshot,
      accepted: plan.head,
      snapshot: appended.next,
      record: { request: item.request, cursor: receipt.cursor, end: receipt.end },
    },
    plan.publicationStates,
  );
  plan.publicationStates = states;
  plan.head = appended.next;
  plan.publishedBytes += receipt.bytes;
  const { sequence, bytes, cursor, end } = receipt;
  retainReceipt(plan, { sequence, bytes, cursor, end });
  plan.batchReceipts.set(sequence, receipt);
  plan.writes.push({ item, receipt });
  if (plan.head.publication === "collections") stageEntities(plan, item, receipt);
  return { item, receipt, replayed: false };
}

async function admitBatchItem(owner, plan, item) {
  try {
    return await planItem(owner, plan, item);
  } catch (error) {
    if (error instanceof PartitionProjectionBackpressure) {
      plan.needsProjection = true;
      return null;
    }
    if (!(error instanceof PartitionAdmissionRejection)) throw error;
    return { item, error };
  }
}

async function planBatch(owner, { head, committedSnapshot, previousReceipts, batch }) {
  const plan = {
    head,
    committedSnapshot,
    receipts: [...previousReceipts],
    batchReceipts: new Map(),
    byteBudget: partitionJournalBatchBudget(head.limits).bytes,
    publishedBytes: 0,
    needsProjection: false,
    receiptBytes: previousReceipts.reduce((sum, receipt) => sum + receipt.bytes, 0),
    receiptOffset: 0,
    writes: [],
    stagedEntities: new Map(),
    outcomes: [],
    publicationStates: new Map(),
  };
  for (const item of batch) {
    const outcome = await admitBatchItem(owner, plan, item);
    if (outcome === null) break;
    plan.outcomes.push(outcome);
  }
  if (plan.receiptOffset) plan.receipts.splice(0, plan.receiptOffset);
  if (plan.writes.length) plan.head.receiptStart = { ...plan.receipts[0].cursor };
  return plan;
}

async function writePartitionFrames(root, { previous, partition, writes, work }) {
  const file = journalPartitionPath(root, partition);
  const extending = partition === previous.tail.partition && previous.tail.offset > 0;
  await journalPartitionRuntime.append(file, {
    extending,
    committedBytes: previous.tail.offset,
    buffers: writes.map(({ item, receipt }) => ({
      bytes: item.frame,
      offset: receipt.cursor.offset,
    })),
    work,
    description: "body",
  });
}

async function publishPlan(owner, previous, plan) {
  if (!plan.writes.length) {
    if (plan.outcomes.some((outcome) => outcome.replayed)) await syncStorageDirectory(owner.root);
    return;
  }

  if (plan.writes[0].receipt.cursor.partition > previous.tail.partition)
    await restorePublishedPartitionTail(owner.root, previous);
  const groups = groupPartitionWrites(plan.writes);
  for (const [partition] of groups) {
    if (partition !== previous.tail.partition || previous.tail.offset === 0)
      await prepareDurableDirectory(
        owner.root,
        path.dirname(journalPartitionPath(owner.root, partition)),
      );
  }
  const publication = {
    previous,
    snapshot: plan.head,
    states: plan.publicationStates,
    entities: plan.stagedEntities,
    records: plan.writes.map(({ item, receipt }) => ({
      request: item.request,
      cursor: receipt.cursor,
      end: receipt.end,
    })),
  };

  await publishJournalHead(owner, plan.head, () =>
    persistPublicationExtents(owner, { previous, plan, groups, publication }),
  );
  owner.cachePublication(publication);
}

async function persistPublicationExtents(owner, { previous, plan, groups, publication }) {
  const [frames, offsets, collections] = await Promise.allSettled([
    (async () => {
      for (const [partition, writes] of groups)
        await writePartitionFrames(owner.root, { previous, partition, writes, work: owner.work });
    })(),
    writeJournalOffsets(owner.root, previous, plan.writes, owner.work),
    owner.preparePublication(publication),
  ]);
  const failures = [frames, offsets, collections]
    .filter(({ status }) => status === "rejected")
    .map(({ reason }) => reason);
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1) throw new AggregateError(failures, "Journal extent preparation failed");
  const collectionRoots = collections.value;

  let partition = previous.tail.partition;
  let firstSequence = previous.sequence - previous.partitionRecords + 1;
  let committedBytes = previous.tail.offset;
  const publish = (lastSequence, bytes, collectionRoot) =>
    publishPartitionDirectory({
      root: owner.root,
      head: plan.head,
      partition,
      firstSequence,
      lastSequence,
      committedBytes: bytes,
      collectionRoot,
      work: owner.work,
    });
  for (const { receipt } of plan.writes) {
    if (receipt.cursor.partition !== partition) {
      const root = previous.publication === "collections" ? collectionRoots.get(partition) : null;
      const collectionRoot =
        previous.publication === "collections" && root === null ? EMPTY_SEALED_COLLECTION : root;
      await publish(receipt.sequence - 1, committedBytes, collectionRoot);
      partition = receipt.cursor.partition;
      firstSequence = receipt.sequence;
    }
    committedBytes = receipt.end.offset;
  }

  if (partition !== previous.tail.partition || previous.sequence === 0)
    await publish(null, null, null);
}

const commitBatch = createJournalCommitter({
  withPublicationLock: withJournalPublicationLock,
  readHead: readJournalHead,
  validateHead(previous, resident) {
    if (
      previous.sessionId !== resident.sessionId ||
      previous.epoch !== resident.epoch ||
      previous.publication !== resident.publication
    )
      throw partitionJournalError("SESSION_REQUEST_EPOCH", "Journal identity changed");
    if (previous.sequence < resident.sequence)
      throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Publication sequence regressed");
  },
  recoverReceipts: recoverJournalReceiptLocations,
  plan(owner, { head, previousReceipts, batch }) {
    return withEntityDirectoryPublicationPages(owner, () =>
      withLockedJournalSnapshot(owner, head, (committedSnapshot) =>
        withJournalRecordReader(owner.root, committedSnapshot, () =>
          planBatch(owner, { head, committedSnapshot, previousReceipts, batch }),
        ),
      ),
    );
  },
  async publish(owner, head, committed) {
    const started = startPartitionCommitPhase();
    try {
      await owner.coordinatePublication(
        () => publishPlan(owner, head, committed),
        () => ({
          journal: owner,
          previous: head,
          snapshot: committed.head,
          requests: committed.writes.map(({ item }) => item.request),
        }),
      );
    } finally {
      finishPartitionCommitPhase("publishDurably", started);
    }
  },
  hasAcknowledgements: (plan) =>
    plan.outcomes.some(({ receipt, historical }) => receipt || historical),
  uncertainError: uncertainCommit,
});

function receiptOutcome(head, receipt, replayed) {
  return {
    sequence: receipt.sequence,
    payload: structuredClone(receipt.payload),
    reference: createPartitionJournalReference(head, receipt),
    cursor: { ...receipt.cursor },
    end: { ...receipt.end },
    replayed,
  };
}

function uncertainCommit(cause) {
  return Object.assign(
    partitionJournalError("SESSION_COMMIT_UNCERTAIN", "Reopen and retry the identical requests"),
    { cause },
  );
}

function reportBatchWork(owner, outcomes, before) {
  if (before === undefined) return;
  const batchWork = Object.fromEntries(
    PARTITION_CHECKPOINT_JOURNAL_WORK.map((name, index) => [
      name,
      owner.work[name] - before[index],
    ]),
  );

  for (const { item, receipt } of outcomes) if (receipt) item.observeJournalWork?.(batchWork);
}

export async function commitJournalBatch(owner, batch) {
  const before = batch.some((item) => item.observeJournalWork !== undefined)
    ? PARTITION_CHECKPOINT_JOURNAL_WORK.map((name) => owner.work[name])
    : undefined;
  const committed = await commitBatch(owner, batch);
  reportBatchWork(owner, committed.outcomes, before);
  for (const outcome of committed.outcomes) {
    if (Object.hasOwn(outcome, "error")) outcome.item.reject(outcome.error);
    else if (Object.hasOwn(outcome, "aborted")) outcome.item.resolve({ aborted: outcome.aborted });
    else if (Object.hasOwn(outcome, "historical"))
      outcome.item.resolve({ historical: outcome.historical });
    else outcome.item.resolve(receiptOutcome(committed.head, outcome.receipt, outcome.replayed));
  }
  return { settled: committed.outcomes.length, needsProjection: committed.needsProjection };
}
