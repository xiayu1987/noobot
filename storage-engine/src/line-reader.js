/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { requireStorageLineReader, requireStorageLineRange } from "@noobot/storage-protocol";

function canReuseWindow(window, { identity, revision, sourceBytes, offset }) {
  return (
    window !== null &&
    window.identity === identity &&
    window.revision === revision &&
    window.sourceBytes <= sourceBytes &&
    window.windowOffset + window.start === offset
  );
}

function createWindow(previous, { batchBytes, sourceBytes, offset }) {
  const capacity = Math.min(batchBytes, sourceBytes - (previous?.windowOffset ?? offset));
  const bytes =
    previous && previous.bytes.length >= capacity ? previous.bytes : Buffer.alloc(capacity);
  if (previous && bytes !== previous.bytes) previous.bytes.copy(bytes, 0, 0, previous.count);
  return {
    bytes,
    readPosition: previous?.readPosition ?? offset,
    windowOffset: previous?.windowOffset ?? offset,
    start: previous?.start ?? 0,
    count: previous?.count ?? 0,
  };
}

async function fillWindow(handle, bytes, { count, readPosition, target }, error) {
  let loaded = 0;
  while (loaded < target) {
    const { bytesRead } = await handle.read(
      bytes,
      count + loaded,
      target - loaded,
      readPosition + loaded,
    );
    if (!bytesRead) throw error("source is truncated");
    loaded += bytesRead;
  }
  return loaded;
}

export function createBoundedLineReader(contract) {
  const { batchBytes, batchRecords, decode, error } = requireStorageLineReader(contract);
  let window = null;
  return async function* readBatches({
    handle,
    identity,
    revision,
    end: sourceBytes,
    offset,
    context,
  }) {
    requireStorageLineRange({ identity, revision, sourceBytes, offset });
    const previous = canReuseWindow(window, { identity, revision, sourceBytes, offset })
      ? window
      : null;
    window = null;
    const state = createWindow(previous, { batchBytes, sourceBytes, offset });
    const { bytes } = state;
    let { readPosition, windowOffset, start, count } = state;
    while (windowOffset + start < sourceBytes) {
      const records = [];
      let end = bytes.indexOf(10, start);
      while (records.length < batchRecords && end >= 0 && end < count) {
        records.push(decode(bytes.subarray(start, end), windowOffset + start, context));
        start = end + 1;
        end = bytes.indexOf(10, start);
      }
      if (records.length) {
        window = {
          bytes,
          readPosition,
          windowOffset,
          start,
          count,
          identity,
          revision,
          sourceBytes,
        };
        yield { records, end: windowOffset + start };
        window = null;
        continue;
      }
      if (readPosition === sourceBytes || count - start === bytes.length)
        throw error("record exceeds byte budget or is torn");
      bytes.copyWithin(0, start, count);
      count -= start;
      windowOffset += start;
      start = 0;
      const target = Math.min(bytes.length - count, sourceBytes - readPosition);
      const loaded = await fillWindow(handle, bytes, { count, readPosition, target }, error);
      count += loaded;
      readPosition += loaded;
    }
  };
}
