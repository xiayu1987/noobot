/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { partitionJournalError } from "./partition-journal.js";
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";

export const PARTITION_CONTENT_CHUNK_BYTES =
  LENGTH_THRESHOLDS.partitionStorage.partitionContentChunkBytes;

const utf8 = new TextEncoder();
const jsonEscapedOrMultibyte = /[^\x20-\x21\x23-\x5b\x5d-\x7f]/;

function jsonPointBytes(code) {
  if (code < 0x20) return [8, 9, 10, 12, 13].includes(code) ? 2 : 6;
  if (code === 0x22 || code === 0x5c) return 2;
  if (code >= 0xd800 && code <= 0xdfff) return 6;
  if (code < 0x80) return 1;
  if (code < 0x800) return 2;
  return code > 0xffff ? 4 : 3;
}

function measureChunk(content, start, plainAscii) {
  if (plainAscii) {
    const byteLength = Math.min(PARTITION_CONTENT_CHUNK_BYTES, content.length - start);
    return { end: start + byteLength, byteLength };
  }
  let end = start;
  let byteLength = 0;
  while (end < content.length) {
    const code = content.codePointAt(end);
    const size = jsonPointBytes(code);
    if (byteLength + size > PARTITION_CONTENT_CHUNK_BYTES) break;
    byteLength += size;
    end += code > 0xffff ? 2 : 1;
  }
  return { end, byteLength };
}

export function planPartitionContentRanges(content, byteOffset) {
  if (typeof content !== "string")
    throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Invalid message content chunk");
  if (!Number.isSafeInteger(byteOffset) || byteOffset < 1)
    throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Invalid message content range");
  const ranges = [];
  const plainAscii = !jsonEscapedOrMultibyte.test(content);
  let offset = 0;
  do {
    const { end, byteLength } = measureChunk(content, offset, plainAscii);
    ranges.push([byteOffset, content.slice(offset, end)]);
    offset = end;
    byteOffset += byteLength;
  } while (offset < content.length);
  const contentBytes = byteOffset + 1;
  if (!Number.isSafeInteger(contentBytes))
    throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Invalid message content length");
  return { ranges, contentBytes };
}

export function requirePartitionContentBoundaries(record) {
  const { firstChunk, firstByteChunk, lastChunk, contentBytes } = record;
  if (
    !Number.isSafeInteger(firstChunk) ||
    !Number.isSafeInteger(lastChunk) ||
    firstChunk < 1 ||
    lastChunk < firstChunk ||
    !Number.isSafeInteger(contentBytes) ||
    contentBytes < 2 ||
    (contentBytes === 2
      ? firstByteChunk !== null || firstChunk !== lastChunk
      : !Number.isSafeInteger(firstByteChunk) ||
        firstByteChunk < firstChunk ||
        firstByteChunk > lastChunk)
  )
    throw partitionJournalError(
      "SESSION_STORAGE_CORRUPT",
      "Invalid partition message content boundaries",
    );
}

export function requirePartitionContentRange(value, record) {
  if (
    !Array.isArray(value) ||
    value.length !== 2 ||
    Object.keys(value).length !== 2 ||
    !Number.isSafeInteger(value[0]) ||
    value[0] < 1 ||
    typeof value[1] !== "string" ||
    value[1].length > PARTITION_CONTENT_CHUNK_BYTES
  )
    throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Invalid message content range");
  const [byteOffset, content] = value;
  const { end, byteLength } = measureChunk(content, 0, !jsonEscapedOrMultibyte.test(content));
  if (end !== content.length || byteOffset > record.contentBytes - 1 - byteLength)
    throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Invalid message content range");
  return { byteOffset, byteLength, content };
}

export function encodePartitionContentRange({ content }) {
  return utf8.encode(JSON.stringify(content).slice(1, -1));
}

export function advancePartitionContentRange(range, offset, contentBytes, last) {
  const end = offset + range.byteLength;
  if (range.byteOffset !== offset || (last && end !== contentBytes - 1))
    throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Non-contiguous message content");
  return end;
}

export function partitionContentAppendNeedsBoundary(appended) {
  if (typeof appended !== "string")
    throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Invalid message content boundary");
  const first = appended.charCodeAt(0);
  return first >= 0xdc00 && first <= 0xdfff;
}

export function partitionContentAppendBoundary(previous, appended) {
  if (typeof previous !== "string" || typeof appended !== "string")
    throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Invalid message content boundary");
  const last = previous.charCodeAt(previous.length - 1);
  const joinsSurrogates =
    last >= 0xd800 && last <= 0xdbff && partitionContentAppendNeedsBoundary(appended);
  return joinsSurrogates
    ? { previous: previous.slice(0, -1), appended: previous.slice(-1) + appended }
    : { previous, appended };
}
