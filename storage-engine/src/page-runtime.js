/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { requirePageRuntime, requireStorageCounter } from "@noobot/storage-protocol";
import { fsOpen } from "./fs-adapter.js";
import { ByteCache } from "./byte-cache.js";
import { prepareDurableDirectory } from "./durable-directory.js";
import { syncStorageDirectory, withStorageCleanup } from "./durable-file.js";

class PageCache {
  #pending = new WeakMap();
  constructor(maxBytes) {
    this.nodes = new ByteCache(maxBytes);
  }
  async readPending(snapshot, key, load) {
    let pending = this.#pending.get(snapshot);
    if (!pending) this.#pending.set(snapshot, (pending = new Map()));
    let reading = pending.get(key);
    if (!reading) {
      reading = load();
      pending.set(key, reading);
    }
    try {
      return await reading;
    } finally {
      if (pending.get(key) === reading) pending.delete(key);
    }
  }
}

export function createPageCachePool(capacityForOwner) {
  const caches = new WeakMap();
  return (owner) => {
    let cache = caches.get(owner);
    if (!cache) caches.set(owner, (cache = new PageCache(capacityForOwner(owner))));
    return cache;
  };
}

export async function writeStorageVector(handle, buffers, position, work) {
  requireStorageCounter(work, "writeBytes");
  while (buffers.length) {
    const { bytesWritten } = await handle.writev(buffers, position);
    if (bytesWritten === 0) throw new Error("Storage vector write made no progress");
    position += bytesWritten;
    work.writeBytes += bytesWritten;
    let remaining = bytesWritten;
    let complete = 0;
    while (complete < buffers.length && remaining >= buffers[complete].length) {
      remaining -= buffers[complete].length;
      complete += 1;
    }
    buffers.splice(0, complete);
    if (remaining) buffers[0] = buffers[0].subarray(remaining);
  }
}

export function collectReachablePages(pages, roots, dependencies) {
  const reachable = new Map();
  const mark = (position, root) => {
    const key = `${position.segment}:${position.offset}`;
    const page = pages.get(key);
    if (!page || reachable.has(key)) return;
    reachable.set(key, root);
    for (const dependency of dependencies(page.node)) mark(dependency, root);
  };
  for (const [name, position] of roots) mark(position, name);
  return reachable;
}

export function createPageRuntime(contract) {
  const operations = requirePageRuntime(contract);
  async function persistSegment({
    file,
    pages,
    extending,
    committedBytes,
    vectorLimit,
    work,
    observe,
  }) {
    if (!Number.isSafeInteger(vectorLimit) || vectorLimit < 1)
      throw new TypeError("Page vector limit must be positive");
    const handle = extending
      ? await operations.openCommittedFile(file, "page segment", "r+")
      : await fsOpen(file, "w+");
    await withStorageCleanup(
      async () => {
        if (extending) await operations.clampTail(handle, committedBytes);
        for (let start = 0; start < pages.length; start += vectorLimit) {
          const batch = pages.slice(start, start + vectorLimit);
          await writeStorageVector(
            handle,
            batch.map((page) => page.bytes),
            batch[0].position.offset,
            work,
          );
        }
        for (const page of pages) observe(page);
        await handle.sync();
      },
      () => handle.close(),
    );
  }
  async function persistSegments({ root, directory, committed, pages, filePath, persist }) {
    const { segment, offset } = committed;
    if (pages.values().next().value.position.segment > segment)
      await operations.restoreDurableTail(filePath(segment), offset, "page segment");
    if (offset === 0) await prepareDurableDirectory(root, directory);
    const persistInOrder = async (batch) => {
      await persist(batch);
      if (batch[0].position.segment !== segment || offset === 0)
        await syncStorageDirectory(directory);
    };
    let batch = [];
    for (const page of pages.values()) {
      if (batch.length && batch[0].position.segment !== page.position.segment) {
        await persistInOrder(batch);
        batch = [];
      }
      batch.push(page);
    }
    await persistInOrder(batch);
  }
  return Object.freeze({ persistSegment, persistSegments });
}
