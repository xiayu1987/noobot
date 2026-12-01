/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createRecoverableAppendStore } from "@noobot/storage-engine/recoverable-append";
import {
  EXECUTION_PROJECTION_PENDING_SUFFIX,
  executionProjectionOutputRecordBytes,
  encodeExecutionProjectionOutputRecord,
  decodeExecutionProjectionOutputRecord,
  compareExecutionProjectionSources,
  requireExecutionProjectionIntent,
  requireExecutionProjectionReceipt,
  executionProjectionPendingReceipts,
} from "@noobot/session-protocol/execution-log-projection-output";

const outputStore = createRecoverableAppendStore({
  pendingFile: (file) => `${file}${EXECUTION_PROJECTION_PENDING_SUFFIX}`,
  encode: encodeExecutionProjectionOutputRecord,
  decode: decodeExecutionProjectionOutputRecord,
  maxRecordBytes: executionProjectionOutputRecordBytes,
  describeIntent(value) {
    const intent = requireExecutionProjectionIntent(value);
    return {
      offset: intent.offset,
      payload: intent.payload,
      publications: intent.receipts.map((receipt) => ({
        file: receipt.file,
        bytes: encodeExecutionProjectionOutputRecord({ version: 1, sourceId: receipt.sourceId }),
      })),
    };
  },
  async unconfirmedPublications(intent) {
    const current = [];
    for (const receipt of intent.receipts) current.push(await readReceipt(receipt.file));
    const pending = new Set(executionProjectionPendingReceipts(intent, current));
    return intent.receipts.flatMap((receipt, index) => (pending.has(receipt) ? [index] : []));
  },
});

async function readReceipt(file) {
  const value = await outputStore.readRecord(file);
  return value === null ? null : requireExecutionProjectionReceipt(value);
}

export function recoverProjectionOutput(file) {
  return outputStore.recover(file);
}

export async function selectProjectionEntries(entries) {
  const receipts = new Map();
  const selected = [];
  const admitted = new Map();
  for (const entry of entries) {
    const projection = entry.options.projection;
    if (!projection) {
      selected.push(entry);
      continue;
    }
    const previous = admitted.get(projection.file);
    if (previous && compareExecutionProjectionSources(projection.sourceId, previous) <= 0)
      throw new TypeError("Projection batch must preserve strict source order");
    admitted.set(projection.file, projection.sourceId);
    if (!receipts.has(projection.file))
      receipts.set(projection.file, await readReceipt(projection.file));
    const receipt = receipts.get(projection.file);
    if (receipt && compareExecutionProjectionSources(projection.sourceId, receipt.sourceId) <= 0) {
      continue;
    }
    selected.push(entry);
  }
  return selected;
}

export async function publishProjectionOutput(file, entries, payload, offset) {
  const receipts = new Map();
  for (const { options } of entries) {
    if (options.projection) receipts.set(options.projection.file, options.projection);
  }
  const intent = requireExecutionProjectionIntent({
    version: 1,
    offset,
    payload,
    receipts: [...receipts.values()],
  });
  await outputStore.publish(file, intent);
}
