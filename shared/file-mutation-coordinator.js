/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import nodePath from "node:path";
import fs from "node:fs/promises";
import { requireFunctionDependencies, requirePositiveInteger, text } from "@noobot/shared/value";

const WAITER_TICKET_WIDTH = 16;
const TRANSIENT_EXCLUSIVE_CREATE_WINDOW_MS = 1000;
const TRANSIENT_EXCLUSIVE_CREATE_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);

function isTransientExclusiveCreateFailure(error) {
  return TRANSIENT_EXCLUSIVE_CREATE_CODES.has(String(error?.code || ""));
}

function heartbeatInterval(staleMs) {
  return Math.max(1, Math.floor(staleMs / 3));
}

export function isHeartbeatFresh(lockStat, staleMs) {
  return Date.now() - lockStat.mtimeMs <= staleMs;
}

async function withLockCleanup(operation, ...cleanups) {
  const failures = [];
  let result;
  try {
    result = await operation();
  } catch (error) {
    failures.push(error);
  }
  for (const cleanup of cleanups) {
    try {
      await cleanup();
    } catch (error) {
      if (!failures.includes(error)) failures.push(error);
    }
  }
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1)
    throw new AggregateError(failures, "File mutation operation and cleanup failed", {
      cause: failures[0],
    });
  return result;
}

export function readConfiguredLockTiming() {
  const { lockTimeoutMs, lockStaleMs, lockPollIntervalMs } = TIME_THRESHOLDS.fileMutation;
  return { timeoutMs: lockTimeoutMs, staleMs: lockStaleMs, pollMs: lockPollIntervalMs };
}

export function createFileMutationCoordinator(filesystem, path = nodePath) {
  const {
    mkdir: fsMkdir,
    open: fsOpen,
    readFile: fsReadFile,
    readdir: fsReaddir,
    rename: fsRename,
    rm: fsRm,
    stat: fsStat,
  } = filesystem;
  requireFunctionDependencies("FileMutationCoordinator filesystem", {
    fsMkdir,
    fsOpen,
    fsReadFile,
    fsReaddir,
    fsRename,
    fsRm,
    fsStat,
  });

  function waiterNames(lockPath) {
    const lockName = path.basename(lockPath);
    return {
      choosingPrefix: `${lockName}.wait-choosing-`,
      settledPrefix: `${lockName}.wait-`,
    };
  }

  function parseWaiterTicket(name, settledPrefix) {
    if (!name.startsWith(settledPrefix) || name.startsWith(`${settledPrefix}choosing-`))
      return null;
    const separator = name.indexOf("-", settledPrefix.length);
    if (separator < 0) return null;
    const ticketText = name.slice(settledPrefix.length, separator);
    if (!/^\d+$/.test(ticketText)) return null;
    const ticket = Number(ticketText);
    return Number.isSafeInteger(ticket) ? ticket : null;
  }

  function readFileIfPresent(filePath) {
    return fsReadFile(filePath, "utf8").catch((error) => {
      if (error?.code === "ENOENT") return "";
      throw error;
    });
  }

  async function inspectForeignWaiter(waiterPath, staleMs) {
    const waiterStat = await fsStat(waiterPath);
    if (isHeartbeatFresh(waiterStat, staleMs)) return waiterStat;
    await fsRm(waiterPath, { force: true });
    return null;
  }

  async function inspectForeignWaiterIfPresent(waiterPath, staleMs) {
    try {
      return await inspectForeignWaiter(waiterPath, staleMs);
    } catch (error) {
      if (error?.code === "ENOENT") return null;
      throw error;
    }
  }

  async function listLiveWaiters(lockPath, staleMs, ownerToken) {
    const parent = path.dirname(lockPath);
    const { choosingPrefix, settledPrefix } = waiterNames(lockPath);
    const ownSuffix = `-${ownerToken}`;
    const names = await fsReaddir(parent).catch((error) => {
      if (error?.code === "ENOENT") return [];
      throw error;
    });
    const live = [];
    for (const name of names) {
      const ticket = parseWaiterTicket(name, settledPrefix);
      const choosing = name.startsWith(choosingPrefix);
      if (!choosing && ticket === null) continue;
      const waiterPath = path.join(parent, name);
      if (name.endsWith(ownSuffix) || (await inspectForeignWaiterIfPresent(waiterPath, staleMs)))
        live.push({ name, path: waiterPath, choosing, ticket });
    }
    return live;
  }

  async function closeWaiter(waiter) {
    return withLockCleanup(
      () => waiter.heartbeat.stop(),
      () => waiter.handle.close(),
      () => fsRm(waiter.path, { force: true }),
    );
  }

  async function createWaiter(lockPath, staleMs, ownerToken, operationName) {
    const parent = path.dirname(lockPath);
    const { choosingPrefix, settledPrefix } = waiterNames(lockPath);
    const choosingPath = path.join(parent, `${choosingPrefix}${ownerToken}`);
    const handle = await fsOpen(choosingPath, "wx");
    const waiter = {
      path: choosingPath,
      handle,
      heartbeat: startHeartbeat(handle, staleMs, operationName, {
        lockPath,
        phase: "waiting",
      }),
    };
    try {
      await handle.writeFile(ownerToken, "utf8");
      const waiters = await listLiveWaiters(lockPath, staleMs, ownerToken);
      const maxTicket = waiters.reduce(
        (current, waiter) => (waiter.ticket === null ? current : Math.max(current, waiter.ticket)),
        0,
      );
      const ticket = maxTicket + 1;
      if (!Number.isSafeInteger(ticket)) throw new Error("file mutation waiter ticket overflow");
      const ticketText = String(ticket).padStart(WAITER_TICKET_WIDTH, "0");
      const waiterPath = path.join(parent, `${settledPrefix}${ticketText}-${ownerToken}`);
      waiter.path = waiterPath;
      await fsRename(choosingPath, waiterPath);
      return { ...waiter, name: path.basename(waiterPath) };
    } catch (error) {
      return withLockCleanup(
        () => {
          throw error;
        },
        () => closeWaiter(waiter),
        () => fsRm(choosingPath, { force: true }),
      );
    }
  }

  async function isElectedWaiter(lockPath, staleMs, ownerToken, waiterName) {
    const waiters = await listLiveWaiters(lockPath, staleMs, ownerToken);
    if (waiters.some((waiter) => waiter.choosing)) return false;
    const settled = waiters
      .filter((waiter) => waiter.ticket !== null)
      .sort((left, right) => left.ticket - right.ticket || left.name.localeCompare(right.name));
    return settled[0]?.name === waiterName;
  }

  async function statAfterExclusiveCreateFailure(lockPath, createError) {
    try {
      return await fsStat(lockPath);
    } catch (statError) {
      if (statError?.code !== "ENOENT") throw statError;
      if (createError?.code === "EEXIST") return null;
      if (isTransientExclusiveCreateFailure(createError)) return null;
      throw createError;
    }
  }

  async function reclaimStaleLock(lockPath) {
    const stalePath = `${lockPath}.stale-${randomUUID()}`;
    try {
      await fsRename(lockPath, stalePath);
    } catch (error) {
      if (error?.code === "ENOENT" || error?.code === "EEXIST") return false;
      throw error;
    }
    await fsRm(stalePath, { force: true });
    return true;
  }

  const COORDINATOR_OWNER = "FileMutationCoordinator";

  function requireText(name, value) {
    const normalized = text(value);
    if (!normalized) throw new TypeError(`${COORDINATOR_OWNER} requires non-empty ${name}`);
    return normalized;
  }

  function startHeartbeat(handle, staleMs, operationName, context) {
    let pending = null;
    let failure;
    const timer = setInterval(() => {
      if (pending) return;
      pending = Promise.resolve()
        .then(() => handle.utimes(new Date(), new Date()))
        .catch((cause) => {
          failure = Object.assign(new Error(`${operationName} failed`, { cause }), {
            code: "FILE_MUTATION_HEARTBEAT_FAILED",
            context,
          });
          clearInterval(timer);
        })
        .finally(() => {
          pending = null;
        });
    }, heartbeatInterval(staleMs));
    timer.unref?.();
    return {
      assertHealthy() {
        if (failure) throw failure;
      },
      async stop() {
        clearInterval(timer);
        await pending;
        if (failure) throw failure;
      },
    };
  }

  async function initializeLock(lockPath, ownerToken, handle) {
    try {
      await handle.writeFile(ownerToken, "utf8");
      return handle;
    } catch (error) {
      return withLockCleanup(
        () => {
          throw error;
        },
        () => handle.close(),
        () => fsRm(lockPath, { force: true }),
      );
    }
  }

  async function releaseOwnedLock(lockPath, ownerToken) {
    if ((await readFileIfPresent(lockPath)) !== ownerToken) return;
    await fsRm(lockPath, { force: true });
  }

  return class FileMutationCoordinator {
    constructor({
      readTiming = readConfiguredLockTiming,
      timeoutMessage = "file mutation lock timeout",
      timeoutErrorCode = "FILE_MUTATION_BUSY",
      operationName = "fileMutation.refreshLock",
      ...unknownOptions
    } = {}) {
      const unknownKeys = Object.keys(unknownOptions);
      if (unknownKeys.length) {
        throw new TypeError(
          `${COORDINATOR_OWNER} received unknown options: ${unknownKeys.join(", ")}`,
        );
      }
      requireFunctionDependencies(COORDINATOR_OWNER, { readTiming });
      this.readTiming = readTiming;
      this.timeoutMessage = requireText("timeoutMessage", timeoutMessage);
      this.timeoutErrorCode = requireText("timeoutErrorCode", timeoutErrorCode);
      this.operationName = requireText("operationName", operationName);
      this.asyncHeldLocks = new AsyncLocalStorage();
      this.localQueues = new Map();
    }

    lockTimingField(field) {
      return requirePositiveInteger(COORDINATOR_OWNER, field, this.readTiming()[field]);
    }

    get timeoutMs() {
      return this.lockTimingField("timeoutMs");
    }

    get staleMs() {
      return this.lockTimingField("staleMs");
    }

    get pollMs() {
      return this.lockTimingField("pollMs");
    }

    get transientCreateWindowMs() {
      return Math.max(this.pollMs, Math.min(this.staleMs, TRANSIENT_EXCLUSIVE_CREATE_WINDOW_MS));
    }

    async run(lockPath, operation) {
      const key = path.resolve(lockPath);
      const heldLocks = this.asyncHeldLocks.getStore();
      if (heldLocks?.get(key)?.released === false) return operation();
      const now = performance.now();
      const recoveryStart = recoveryPassStart.getStore();
      const deadline =
        this.timeoutMs +
        (recoveryStart === undefined ? now : Math.max(now, recoveryStart + this.staleMs));
      const previous = this.localQueues.get(key) ?? Promise.resolve();
      const released = Promise.withResolvers();
      const tail = previous.then(() => released.promise);
      this.localQueues.set(key, tail);
      try {
        await this.waitForLocalTurn(previous, deadline);
        const ownerToken = randomUUID();
        const handle = await this.acquireAsWaiter(key, ownerToken, deadline);
        return await this.runHolding({ key, handle, ownerToken }, operation);
      } finally {
        released.resolve();
        if (this.localQueues.get(key) === tail) {
          void tail.then(() => {
            if (this.localQueues.get(key) === tail) this.localQueues.delete(key);
          });
        }
      }
    }

    async waitForLocalTurn(previous, deadline) {
      const expired = Promise.withResolvers();
      const timer = setTimeout(
        () => expired.reject(this.timeoutError()),
        Math.max(0, deadline - performance.now()),
      );
      try {
        await Promise.race([previous, expired.promise]);
        this.assertBeforeDeadline(deadline);
      } finally {
        clearTimeout(timer);
      }
    }

    async acquireAsWaiter(key, ownerToken, deadline) {
      await fsMkdir(path.dirname(key), { recursive: true });
      const waiter = await createWaiter(key, this.staleMs, ownerToken, this.operationName);
      let handle;
      try {
        return await withLockCleanup(
          async () => {
            handle = await this.acquire(key, waiter, ownerToken, deadline);
            this.assertBeforeDeadline(deadline);
            return handle;
          },
          () => closeWaiter(waiter),
        );
      } catch (error) {
        if (!handle) throw error;

        return withLockCleanup(
          () => {
            throw error;
          },
          () => handle.close(),
          () => releaseOwnedLock(key, ownerToken),
        );
      }
    }

    async acquire(key, waiter, ownerToken, deadline) {
      const contention = { transientSince: null, heartbeat: null };
      while (true) {
        this.assertBeforeDeadline(deadline);
        waiter.heartbeat.assertHealthy();
        const attempt = await this.tryAcquire(key, waiter.name, ownerToken, contention, deadline);
        if (attempt.handle) return attempt.handle;
        if (!attempt.retry) {
          const remaining = this.assertBeforeDeadline(deadline);
          await new Promise((resolve) => setTimeout(resolve, Math.min(this.pollMs, remaining)));
        }
      }
    }

    async tryAcquire(key, waiterName, ownerToken, contention, deadline) {
      if (!(await isElectedWaiter(key, this.staleMs, ownerToken, waiterName))) {
        return { retry: false };
      }
      this.assertBeforeDeadline(deadline);
      let handle;
      try {
        handle = await fsOpen(key, "wx");
      } catch (error) {
        return { retry: await this.resolveCreateFailure(key, error, contention, deadline) };
      }
      return { handle: await initializeLock(key, ownerToken, handle) };
    }

    async resolveCreateFailure(key, error, contention, deadline) {
      const current = await statAfterExclusiveCreateFailure(key, error);
      this.assertBeforeDeadline(deadline);
      if (!current) {
        contention.heartbeat = null;
        if (!isTransientExclusiveCreateFailure(error)) return true;
        const now = performance.now();
        contention.transientSince ??= now;
        if (now - contention.transientSince > this.transientCreateWindowMs) throw error;
        return true;
      }
      contention.transientSince = null;
      const now = performance.now();
      const { heartbeat } = contention;
      const { dev, ino, mtimeMs, ctimeMs } = current;
      if (!heartbeat || heartbeat.dev !== dev || heartbeat.ino !== ino) {
        contention.heartbeat = {
          dev,
          ino,
          mtimeMs,
          ctimeMs,
          refreshedAt: now - Math.max(0, Date.now() - mtimeMs),
        };
      } else if (heartbeat.mtimeMs !== mtimeMs || heartbeat.ctimeMs !== ctimeMs) {
        Object.assign(heartbeat, { mtimeMs, ctimeMs, refreshedAt: now });
      }
      if (now - contention.heartbeat.refreshedAt <= this.staleMs) return false;
      await reclaimStaleLock(key);
      contention.heartbeat = null;
      return true;
    }

    async runHolding({ key, handle, ownerToken }, operation) {
      const heartbeat = startHeartbeat(handle, this.staleMs, this.operationName, {
        lockPath: key,
      });
      const heldEntry = { released: false };
      const nextHeldLocks = new Map(this.asyncHeldLocks.getStore());
      nextHeldLocks.set(key, heldEntry);
      return withLockCleanup(
        () => this.asyncHeldLocks.run(nextHeldLocks, operation),
        () => {
          heldEntry.released = true;
          return heartbeat.stop();
        },
        () => handle.close(),
        () => releaseOwnedLock(key, ownerToken),
      );
    }

    assertBeforeDeadline(deadline) {
      const remaining = deadline - performance.now();
      if (remaining <= 0) throw this.timeoutError();
      return remaining;
    }

    timeoutError() {
      const failure = new Error(this.timeoutMessage);
      failure.statusCode = 409;
      failure.code = this.timeoutErrorCode;
      return failure;
    }
  };
}

const recoveryPassStart = new AsyncLocalStorage();

export function withMutationRecovery(operation) {
  return recoveryPassStart.run(recoveryPassStart.getStore() ?? performance.now(), operation);
}

export const FileMutationCoordinator = createFileMutationCoordinator(fs);
