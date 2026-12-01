/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  requireJournalTransport,
  requireStorageReadBudget,
  requireStorageCounter,
} from "@noobot/storage-protocol";
import { fsOpen } from "./fs-adapter.js";
import { withStorageCleanup } from "./durable-file.js";

export function createJournalTransport(contract) {
  const { frame, bodyDigest, corruptionError } = requireJournalTransport(contract);
  const { headerBytes, lengthBytes, trailer } = frame;

  function encodeFrame(payload) {
    const digest = bodyDigest(payload);
    const digestBytes = Buffer.from(digest, "hex");
    if (digestBytes.length !== headerBytes - lengthBytes)
      throw new TypeError("Journal digest does not match the transport header");
    const bytes = Buffer.alloc(headerBytes + payload.length + trailer.length);
    bytes.writeUInt32BE(payload.length);
    bytes.set(digestBytes, lengthBytes);
    bytes.set(payload, headerBytes);
    bytes.write(trailer, headerBytes + payload.length, "ascii");
    return { frame: bytes, digest };
  }

  async function openCommittedFile(file, description, flags = "r") {
    try {
      return await fsOpen(file, flags);
    } catch (cause) {
      if (cause.code !== "ENOENT") throw cause;
      throw corruptionError(`Committed storage ${description} is missing`, { cause });
    }
  }

  async function readBytes(handle, { length, offset, work, readBudget }) {
    requireStorageCounter(work, "readBytes");
    requireStorageReadBudget(readBudget);
    readBudget?.consume(length);
    const bytes = Buffer.alloc(length);
    let consumed = 0;
    while (consumed < length) {
      const result = await handle.read(bytes, consumed, length - consumed, offset + consumed);
      work.readBytes += result.bytesRead;
      if (result.bytesRead === 0) throw corruptionError("Committed journal range is truncated");
      consumed += result.bytesRead;
    }
    return bytes;
  }

  async function writeBytes(handle, bytes, offset, work) {
    requireStorageCounter(work, "writeBytes");
    let written = 0;
    while (written < bytes.length) {
      const result = await handle.write(bytes, written, bytes.length - written, offset + written);
      if (result.bytesWritten === 0) throw new Error("Journal write made no progress");
      written += result.bytesWritten;
      work.writeBytes += result.bytesWritten;
    }
  }

  function decodeFrameHeader(header, { offset, end, limits, remainingBytes }) {
    const length = header.readUInt32BE(0);
    const frameBytes = headerBytes + length + trailer.length;
    if (frameBytes > limits.transactionBytes || offset + frameBytes > end)
      throw corruptionError("Committed journal frame exceeds its boundary");
    if (frameBytes > remainingBytes) return null;
    return { length, frameBytes };
  }

  async function readFramePrefix(handle, range, prefixBytes) {
    const { offset, end, work, remainingBytes, readBudget } = range;
    if (remainingBytes < headerBytes) return null;
    if (offset + prefixBytes > end) throw corruptionError("Committed journal header is truncated");
    return readBytes(handle, { length: prefixBytes, offset, work, readBudget });
  }

  async function readFrame(handle, range) {
    const prefix = await readFramePrefix(handle, range, headerBytes);
    if (prefix === null) return null;
    const header = decodeFrameHeader(prefix, range);
    if (header === null) return null;
    const { length, frameBytes } = header;
    const digest = prefix.subarray(lengthBytes).toString("hex");
    const { offset, work, readBudget } = range;
    const bytes = await readBytes(handle, {
      length: length + trailer.length,
      offset: offset + headerBytes,
      work,
      readBudget,
    });
    const body = bytes.subarray(0, length);
    if (bytes.subarray(length).toString("latin1") !== trailer || digest !== bodyDigest(body))
      throw corruptionError("Committed journal integrity check failed");
    return { body, digest, bytes: frameBytes };
  }

  async function clampTail(handle, committedBytes) {
    const { size } = await handle.stat();
    if (size < committedBytes) throw corruptionError("Published storage tail is truncated");
    if (size > committedBytes) await handle.truncate(committedBytes);
  }

  async function restoreDurableTail(file, committedBytes, description) {
    if (committedBytes === 0) return;
    const handle = await openCommittedFile(file, description, "r+");
    return withStorageCleanup(
      async () => {
        await clampTail(handle, committedBytes);
        await handle.sync();
      },
      () => handle.close(),
    );
  }

  return Object.freeze({
    encodeFrame,
    openCommittedFile,
    readBytes,
    writeBytes,
    decodeFrameHeader,
    readFramePrefix,
    readFrame,
    clampTail,
    restoreDurableTail,
  });
}
