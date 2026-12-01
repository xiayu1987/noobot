/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { acquireDescriptorLock } from "@noobot/platform-compatibility/descriptor-lock";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import os from "node:os";
import { filePath as path } from "@noobot/path-resolver";
import { requireStorageLock, STORAGE_TARGET_LOCK_LAYOUT } from "@noobot/storage-protocol";
import { fsLink, fsLstat, fsOpen, fsMkdir, fsRealpath } from "./fs-adapter.js";
import { syncStorageDirectory, withStorageCleanup } from "./durable-file.js";

const coordinateTarget = createStorageLockCoordinator();

export async function canonicalStorageTarget(file) {
  const resolved = path.resolve(file);
  try {
    return await fsRealpath(resolved);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const parent = path.dirname(resolved);
    if (parent === resolved) throw error;
    return path.join(await canonicalStorageTarget(parent), path.basename(resolved));
  }
}

export async function withStorageTargetLocks(files, contract, operation) {
  requireStorageLock(contract);
  const identities = await Promise.all(files.map(canonicalStorageTarget));
  const directory = path.join(
    os.tmpdir(),
    `${STORAGE_TARGET_LOCK_LAYOUT.directoryPrefix}${process.getuid?.() ?? "user"}`,
  );
  await fsMkdir(directory, { recursive: true, mode: 0o700 });
  const locks = [...new Set(identities)].sort();
  const run = (index) => {
    if (index === locks.length) return operation(identities);
    const identity = createHash("sha256").update(locks[index]).digest("hex");
    return coordinateTarget(
      path.join(directory, `${identity}${STORAGE_TARGET_LOCK_LAYOUT.suffix}`),
      contract,
      () => run(index + 1),
    );
  };
  return run(0);
}

export function createStorageLockCoordinator() {
  const held = new AsyncLocalStorage();
  const queues = new Map();
  return async function run(file, contract, operation) {
    const { timeoutMs, busyError } = requireStorageLock(contract);
    if (held.getStore()?.get(file)?.active) return operation();
    const deadline = performance.now() + timeoutMs;
    const previous = queues.get(file) ?? Promise.resolve();
    const released = Promise.withResolvers();
    const tail = previous.then(() => released.promise);
    queues.set(file, tail);
    const expired = Promise.withResolvers();
    const timer = setTimeout(() => expired.reject(busyError()), timeoutMs);
    try {
      await Promise.race([previous, expired.promise]);
      clearTimeout(timer);
      const remaining = Math.ceil(deadline - performance.now());
      if (remaining <= 0) throw busyError();
      const handle = await createStorageFileLock({ ...contract, timeoutMs: remaining }).acquire(
        file,
        { create: true },
      );
      const entry = { active: true };
      const owned = new Map(held.getStore());
      owned.set(file, entry);
      return await withStorageCleanup(
        () => held.run(owned, operation),
        () => {
          entry.active = false;
          return handle.close();
        },
      );
    } finally {
      clearTimeout(timer);
      released.resolve();
      void tail.then(() => {
        if (queues.get(file) === tail) queues.delete(file);
      });
    }
  };
}

export function createStorageFileLock(contract) {
  const { pollMs, timeoutMs, missingError, busyError, identityError } =
    requireStorageLock(contract);
  async function requireFile(operation) {
    try {
      return await operation();
    } catch (cause) {
      if (cause.code !== "ENOENT") throw cause;
      throw missingError(cause);
    }
  }
  async function initialize(directory, file) {
    const handle = await fsOpen(file, "a+", 0o600);
    await withStorageCleanup(
      () => handle.sync(),
      () => handle.close(),
    );
    await syncStorageDirectory(directory);
  }
  async function acquire(file, { create = false, shared = false, signal } = {}) {
    signal?.throwIfAborted();
    const handle = create
      ? await requireFile(() => fsOpen(file, "a+", 0o600))
      : await requireFile(() => fsOpen(file, "r+"));
    try {
      await acquireDescriptorLock(handle, {
        deadline: performance.now() + timeoutMs,
        pollMs,
        shared,
        signal,
        timeoutError: busyError,
      });
      return handle;
    } catch (error) {
      return withStorageCleanup(
        () => {
          throw error;
        },
        () => handle.close(),
      );
    }
  }
  async function withLock(file, operation) {
    const handle = await acquire(file);
    return withStorageCleanup(
      () => operation(handle),
      () => handle.close(),
    );
  }
  async function withRemovalLock(file, externalLink, operation) {
    if (process.platform !== "win32") return withLock(file, operation);
    try {
      await requireFile(() => fsLink(file, externalLink));
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    return withLock(externalLink, async (handle) => {
      const linked = await handle.stat({ bigint: true });
      const original = await requireFile(() => fsLstat(file, { bigint: true }));
      if (!original.isFile() || original.dev !== linked.dev || original.ino !== linked.ino)
        throw identityError();
      return operation();
    });
  }
  return Object.freeze({ initialize, acquire, withLock, withRemovalLock });
}
