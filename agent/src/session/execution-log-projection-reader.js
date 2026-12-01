/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { fileIdentityKey } from "@noobot/shared/file-identity";
import { createBoundedLineReader } from "@noobot/storage-engine/line-reader";
import {
  EXECUTION_LOG_BATCH_MAX_RECORDS,
  executionLogByteBudget,
  executionLogProjectionIdentity,
  decodeExecutionSegmentRecordBytes,
} from "@noobot/session-protocol";

export function createExecutionProjectionReader() {
  const readBatches = createBoundedLineReader({
    batchBytes: executionLogByteBudget().batchBytes,
    batchRecords: EXECUTION_LOG_BATCH_MAX_RECORDS,
    error: (message) => new Error(`Execution projection ${message}`),
    decode: (bytes, offset, { segment, dialogProcessId }) => ({
      record: decodeExecutionSegmentRecordBytes(bytes, segment.file, dialogProcessId),
      sourceId: executionLogProjectionIdentity(dialogProcessId, segment.sequence, offset),
    }),
  });
  return async function* readExecutionProjectionBatches({
    handle,
    segment,
    dialogProcessId,
    offset,
    sourceInfo,
  }) {
    for (const field of ["dev", "ino", "birthtimeNs", "size", "mtimeNs", "ctimeNs"])
      if (typeof sourceInfo?.[field] !== "bigint")
        throw new TypeError("Execution projection requires the opened source file identity");
    const sourceIdentity = `${sourceInfo.dev}:${sourceInfo.ino}:${sourceInfo.birthtimeNs}`;
    const sourceRevision = fileIdentityKey(sourceInfo);

    yield* readBatches({
      handle,
      identity: JSON.stringify([sourceIdentity, segment.sequence, segment.file, dialogProcessId]),
      revision: sourceRevision,
      end: segment.bytes,
      offset,
      context: { segment, dialogProcessId },
    });
  };
}
