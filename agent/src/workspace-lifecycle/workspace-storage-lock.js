/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path } from "@noobot/path-resolver";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { createStorageFileLock } from "@noobot/storage-engine/file-lock";
import { fsMkdir } from "@noobot/storage-engine/fs-adapter";
import { withStorageCleanup } from "@noobot/storage-engine/durable-file";
import { WorkspaceStorageBusyError } from "@noobot/workspace-protocol";

const STORAGE_FILE = ".session-storage.lock";
const TRANSITION_FILE = ".session-storage-startup.lock";

async function acquireLocks(workspaceRoot, { shared, signal, startup = false }) {
  signal?.throwIfAborted();
  const workspaceLock = createStorageFileLock({
    pollMs: TIME_THRESHOLDS.fileMutation.lockPollIntervalMs,
    timeoutMs: TIME_THRESHOLDS.fileMutation.lockTimeoutMs,
    missingError: (cause) => new Error("Workspace lock file is missing", { cause }),
    identityError: () => new Error("Workspace lock file identity changed"),
    busyError: () => new WorkspaceStorageBusyError(),
  });
  const transitionFile = path.join(workspaceRoot, TRANSITION_FILE);
  const storageFile = path.join(workspaceRoot, STORAGE_FILE);
  const acquireTransition = (options) =>
    workspaceLock.acquire(transitionFile, { create: true, ...options });
  const acquireStorage = (options) =>
    workspaceLock.acquire(storageFile, { create: true, ...options });
  await fsMkdir(workspaceRoot, { recursive: true });
  const transition = startup || !shared ? await acquireTransition({ signal }) : undefined;
  try {
    const lock = await acquireStorage({ shared, signal });
    return { lock, transition, acquireTransition, acquireStorage };
  } catch (error) {
    return withStorageCleanup(
      () => {
        throw error;
      },
      () => transition?.close(),
    );
  }
}

export async function acquireWorkspaceStorageLock(workspaceRoot, { shared = true, signal } = {}) {
  const { lock, transition } = await acquireLocks(workspaceRoot, { shared, signal });
  return {
    close: () =>
      withStorageCleanup(
        () => lock.close(),
        () => transition?.close(),
      ),
  };
}

export async function withExclusiveWorkspaceStorage({ base, workspaceStorage, signal }, operation) {
  if (workspaceStorage) return workspaceStorage.withExclusive(operation);
  const lock = await acquireWorkspaceStorageLock(path.dirname(base), { shared: false, signal });
  return withStorageCleanup(operation, () => lock.close());
}

export async function openWorkspaceStorage(workspaceRoot, { signal } = {}) {
  const lease = await acquireLocks(workspaceRoot, {
    shared: true,
    signal,
    startup: true,
  });
  const { acquireTransition, acquireStorage } = lease;
  let { lock: shared, transition } = lease;
  let starting = true;
  let settled = Promise.resolve();
  async function releaseTransition() {
    await transition?.close();
    transition = undefined;
  }
  function assertOpen() {
    if (!shared) throw new Error("Workspace storage lease is not held");
  }
  function serialize(operation) {
    const pending = settled.then(operation);
    settled = Promise.allSettled([pending]);
    return pending;
  }
  async function runExclusive(operation) {
    assertOpen();
    signal?.throwIfAborted();
    if (!starting) transition = await acquireTransition({ signal, wait: false });
    const reader = shared;
    shared = undefined;
    return withStorageCleanup(
      async () => {
        await reader.close();
        const lock = await acquireStorage({ signal, wait: starting });
        return withStorageCleanup(operation, () => lock.close());
      },
      async () => {
        if (starting && signal?.aborted) return releaseTransition();
        return withStorageCleanup(
          async () => {
            shared = await acquireStorage({ shared: true });
          },
          () => {
            if (!starting || !shared) return releaseTransition();
          },
        );
      },
    );
  }
  return Object.freeze({
    withExclusive: (operation) => serialize(() => runExclusive(operation)),
    finishStartup: () =>
      serialize(async () => {
        assertOpen();
        await releaseTransition();
        starting = false;
      }),
    close: () =>
      serialize(() =>
        withStorageCleanup(async () => {
          await shared?.close();
          shared = undefined;
        }, releaseTransition),
      ),
    assertOpen,
  });
}
