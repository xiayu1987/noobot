/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  requirePartitionRuntime,
  requireStoragePartitionAppend,
  requireStorageOffsetRange,
} from "@noobot/storage-protocol";
import { fsOpen, fsRm, fsStat } from "./fs-adapter.js";
import { syncStorageDirectory, withStorageCleanup } from "./durable-file.js";

export function planPartitionAppend(head, frameBytes) {
  requireStoragePartitionAppend(head, frameBytes);
  const next = structuredClone(head);
  if (
    next.tail.offset + frameBytes > head.limits.partitionBytes ||
    next.partitionRecords === head.limits.partitionRecords
  ) {
    next.tail.partition += 1;
    next.tail.offset = 0;
    next.partitionRecords = 0;
  }
  const cursor = { ...next.tail };
  next.tail.offset += frameBytes;
  next.tail.sequence += 1;
  next.sequence += 1;
  next.partitionRecords += 1;
  next.dataBytes += frameBytes;
  return { next, cursor };
}

export async function locateSequencePartition({ sequence, active, readEntry, corruptionError }) {
  if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > active.lastSequence)
    throw new RangeError("Requested sequence is outside snapshot");
  if (sequence >= active.firstSequence) return active;
  let low = 0;
  let high = active.partition - 1;
  while (low <= high) {
    const partition = low + Math.floor((high - low) / 2);
    const entry = await readEntry(partition);
    if (sequence < entry.firstSequence) high = partition - 1;
    else if (sequence > entry.lastSequence) low = partition + 1;
    else return entry;
  }
  throw corruptionError("Committed sequence has no partition");
}

export function createPartitionRuntime(contract) {
  const operations = requirePartitionRuntime(contract);
  async function append(file, { extending, committedBytes, buffers, work, description }) {
    const handle = extending
      ? await operations.openCommittedFile(file, description, "r+")
      : await fsOpen(file, "w+");
    return withStorageCleanup(
      async () => {
        operations.observeAppend("opened", description, work);
        if (extending) await operations.clampTail(handle, committedBytes);
        for (const { bytes, offset } of buffers)
          await operations.writeBytes(handle, bytes, offset, work);
        await handle.sync();
        operations.observeAppend("synced", description, work);
      },
      () => handle.close(),
    );
  }
  function encodeOffsets(offsets, offsetBytes) {
    if (offsetBytes !== BigUint64Array.BYTES_PER_ELEMENT)
      throw new TypeError("Offset index requires unsigned 64 bit entries");
    const bytes = Buffer.alloc(offsets.length * offsetBytes);
    offsets.forEach((offset, index) => bytes.writeBigUInt64BE(BigInt(offset), index * offsetBytes));
    return bytes;
  }
  async function readOffsets(range) {
    requireStorageOffsetRange(range);
    return range.withFile((handle) => readValidatedOffsets(handle, range));
  }
  async function readValidatedOffsets(
    handle,
    { ordinal, count, committedBytes, offsetBytes, work, readBudget },
  ) {
    const bytes = await operations.readBytes(handle, {
      length: count * offsetBytes,
      offset: ordinal * offsetBytes,
      work,
      readBudget,
    });
    const offsets = [];
    for (let index = 0; index < count; index++) {
      const offset = Number(bytes.readBigUInt64BE(index * offsetBytes));
      if (
        !Number.isSafeInteger(offset) ||
        offset >= committedBytes ||
        (offset === 0) !== (ordinal + index === 0)
      )
        throw operations.corruptionError("Invalid committed partition index offset");
      offsets.push(offset);
    }
    return offsets;
  }
  async function discardSegmentSuffix({ first, end, filePath, directory, description }) {
    const exists = async (file) => {
      try {
        await fsStat(file);
        return true;
      } catch (error) {
        if (error.code === "ENOENT") return false;
        throw error;
      }
    };
    let next = first;
    while (next < end && (await exists(filePath(next)))) next += 1;
    if (next === end && (await exists(filePath(next))))
      throw operations.corruptionError(
        `Unpublished ${description} exceeds its recoverable segment budget`,
      );
    for (let last = next - 1; last >= first; last -= 1) {
      await fsRm(filePath(last));
      await syncStorageDirectory(directory);
    }
    if (await exists(directory)) await syncStorageDirectory(directory);
  }
  return Object.freeze({ append, encodeOffsets, readOffsets, discardSegmentSuffix });
}
