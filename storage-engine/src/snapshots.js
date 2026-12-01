/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { filePath as path } from "@noobot/path-resolver";
import { isFunction } from "@noobot/shared/value";
import {
  requireSnapshotStore,
  requireStorageCounter,
  requireStorageRetentionLimit,
} from "@noobot/storage-protocol";
import { fsOpen, fsRm, fsStat } from "./fs-adapter.js";
import { syncStorageDirectory, withStorageCleanup } from "./durable-file.js";

class SnapshotStore {
  constructor(contract) {
    this.contract = requireSnapshotStore(contract);
    this.capabilities = new Map();
    this.unclaimedReleases = new WeakMap();
    this.reads = new AsyncLocalStorage();
  }

  snapshotPath(journal, slot) {
    return path.join(this.contract.retentionsDirectory(journal.root), `${slot}.json`);
  }

  async recoverSnapshotRetentions(journal, head) {
    const limit = requireStorageRetentionLimit(head);
    const directory = this.contract.retentionsDirectory(journal.root);
    try {
      await fsStat(directory);
    } catch (error) {
      if (error.code === "ENOENT") return;
      throw error;
    }
    for (let slot = 0; slot < limit; slot += 1)
      await this.contract.discardFileStage(this.snapshotPath(journal, slot));
    await this.removeAbandonedRetentions(journal, head);
    await syncStorageDirectory(directory);
  }

  async readSnapshotSlot(journal, head, slot, decode = this.contract.decodeControl) {
    let handle;
    try {
      handle = await fsOpen(this.snapshotPath(journal, slot), "r");
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
    return withStorageCleanup(
      async () => {
        try {
          const { size } = await handle.stat();
          if (size > this.contract.layout.controlBytes())
            throw new RangeError("Snapshot retention exceeds its reserved size");
          const bytes = await this.contract.readBytes(handle, {
            length: size,
            offset: 0,
            work: journal.work,
          });
          return this.contract.requireSnapshotRecord(decode(bytes.toString("utf8")), head, slot);
        } catch (cause) {
          throw Object.assign(
            this.contract.error("corrupt", "Invalid durable snapshot retention"),
            { cause },
          );
        }
      },
      () => handle.close(),
    );
  }

  async removeAbandonedRetentions(journal, head, decode) {
    const limit = requireStorageRetentionLimit(head);
    let liveReaders = 0;
    for (let slot = 0; slot < limit; slot += 1) {
      const record = await this.readSnapshotSlot(journal, head, slot, decode);
      if (record === null) continue;
      const owner = await this.contract.tryLockOwner(journal, slot, { slotHasRetention: true });
      if (owner === null) {
        liveReaders += 1;
        continue;
      }
      await withStorageCleanup(
        async () => {
          await fsRm(this.snapshotPath(journal, slot));
          await syncStorageDirectory(path.dirname(this.snapshotPath(journal, slot)));
        },
        () => owner.close(),
      );
    }
    return liveReaders;
  }

  async drainJournalRetentions(journal, head, decode) {
    if (await this.removeAbandonedRetentions(journal, head, decode))
      throw this.contract.error("busy", "Journal readers must drain");
  }

  withUnretainedJournal(root, operation, { residentJournal, removalDirectory } = {}) {
    const lockPath = path.join(root, this.contract.layout.publicationLock);
    const remove = async () => {
      if (residentJournal) await this.relinquishUnclaimedSnapshots(residentJournal);
      await this.contract.assertOwnersDrained(root);
      return operation();
    };
    return removalDirectory
      ? this.contract.withRemovalLock(removalDirectory, lockPath, remove)
      : this.contract.withPublicationLock(lockPath, remove);
  }

  async acquireJournalSnapshot(journal) {
    requireStorageCounter(journal.work, "controlWriteBytes");
    await this.retryUnclaimedSnapshotReleases(journal);
    let snapshot;
    try {
      const retained = await this.contract.withPublicationLock(journal.lockPath, async () => {
        const head = this.contract.captureSnapshot(
          await this.contract.readHead(journal.root, journal.work),
        );
        const limit = requireStorageRetentionLimit(head);
        if (!this.contract.sameIdentity(head, journal.head))
          throw this.contract.error("identity", "Journal identity changed");
        const directory = this.contract.retentionsDirectory(journal.root);
        await this.contract.prepareDirectory(journal.root, directory);
        let slot = 0;
        let owner;
        for (; slot < limit; slot += 1) {
          const previous = await this.readSnapshotSlot(journal, head, slot);
          owner = await this.contract.tryLockOwner(journal, slot, {
            slotHasRetention: previous !== null,
          });
          if (owner !== null) break;
        }
        if (slot === limit) throw this.contract.capacityError();
        try {
          await syncStorageDirectory(directory);
          const record = this.contract.requireSnapshotRecord(
            {
              format: this.contract.layout.format,
              token: randomBytes(16).toString("hex"),
              slot,
              head,
            },
            head,
            slot,
          );
          const bytes = Buffer.from(this.contract.encodeControl(record));
          if (bytes.length > this.contract.layout.controlBytes())
            throw this.contract.error("budget", "Snapshot exceeds its reserved size");

          const capability = {
            root: journal.root,
            slot,
            token: record.token,
            active: 0,
            closing: true,
            released: false,
            removed: false,
            uncertain: true,
            draining: [],
            release: null,
            owner,
          };
          this.capabilities.set(head, capability);
          snapshot = head;
          try {
            await this.contract.replaceFile(this.snapshotPath(journal, slot), bytes);
          } catch (error) {
            return withStorageCleanup(
              async () => {
                throw error;
              },
              async () => {
                const published = await this.readSnapshotSlot(journal, head, slot);
                if (published?.token !== record.token) {
                  capability.removed = true;
                  await owner.close();
                  capability.owner = null;
                }
              },
            );
          }
          journal.work.controlWriteBytes += bytes.length;
          return head;
        } catch (error) {
          if (!snapshot)
            return withStorageCleanup(
              async () => {
                throw error;
              },
              () => owner.close(),
            );
          throw error;
        }
      });
      const capability = this.capabilities.get(retained);
      capability.uncertain = false;
      capability.closing = false;
      return retained;
    } catch (cause) {
      if (!snapshot) throw cause;
      throw this.contract.snapshotFailure("acquire", cause, snapshot);
    }
  }

  async withLockedJournalSnapshot(journal, head, operation) {
    const snapshot = this.contract.captureSnapshot(head);
    const capability = { root: journal.root, active: 0, closing: false, draining: [] };
    this.capabilities.set(snapshot, capability);
    try {
      return await this.withJournalSnapshot(journal, snapshot, () => operation(snapshot));
    } finally {
      capability.closing = true;
      if (capability.active) await new Promise((resolve) => capability.draining.push(resolve));
      this.capabilities.delete(snapshot);
    }
  }

  requireCapability(journal, snapshot) {
    if (!this.contract.sameIdentity(snapshot, journal.head))
      throw this.contract.error("identity", "Snapshot belongs to another journal");
    const capability = this.capabilities.get(snapshot);
    if (!capability || capability.root !== journal.root || capability.released)
      throw this.contract.error("released", "A live retained snapshot is required");
    return capability;
  }

  requireRetainedJournalSnapshotId(journal, snapshot) {
    const capability = this.requireCapability(journal, snapshot);
    if (capability.slot === undefined || capability.uncertain)
      throw this.contract.error("inUse", "A published reader snapshot is required");
    return capability.token;
  }

  finishSnapshotRead(capability, lease) {
    lease.active = false;
    capability.active -= 1;
    if (capability.active) return;
    for (const resolve of capability.draining.splice(0)) resolve();
  }

  async withJournalSnapshot(journal, snapshot, operation) {
    const capability = this.requireCapability(journal, snapshot);
    const inherited = this.reads.getStore();
    if (capability.closing && !inherited?.get(snapshot)?.active)
      throw this.contract.error("released", "Snapshot is being released");
    const lease = { active: true };
    const scope = new Map(inherited);
    scope.set(snapshot, lease);
    capability.active += 1;
    try {
      return await this.reads.run(scope, operation);
    } finally {
      this.finishSnapshotRead(capability, lease);
    }
  }

  withCurrentJournalSnapshot(journal, snapshot, operation) {
    return this.withJournalSnapshot(journal, snapshot, () =>
      this.contract.withPublicationLock(journal.lockPath, async () => {
        const head = await this.contract.readHead(journal.root, journal.work);
        this.contract.assertCurrentPublication(head, snapshot);
        return operation();
      }),
    );
  }

  async usingJournalSnapshot(journal, operation) {
    if (!isFunction(operation)) throw new TypeError("Snapshot operation is required");
    let snapshot;
    return withStorageCleanup(
      async () => {
        try {
          snapshot = await this.acquireJournalSnapshot(journal);
        } catch (error) {
          if (this.contract.isAcquisitionFailure(error)) snapshot = error.snapshot;
          throw error;
        }
        return this.withJournalSnapshot(journal, snapshot, () => operation(snapshot));
      },
      async () => {
        if (snapshot) await this.releaseUnclaimedJournalSnapshot(journal, snapshot);
      },
    ).catch((cause) => {
      if (!snapshot || !this.capabilities.has(snapshot)) throw cause;
      throw this.contract.snapshotFailure("release", cause, snapshot);
    });
  }

  async releaseUnclaimedJournalSnapshot(journal, snapshot) {
    const capability = this.requireCapability(journal, snapshot);
    try {
      await journal.releaseSnapshot(snapshot);
    } catch (cause) {
      if (!this.unclaimedReleases.has(journal)) this.unclaimedReleases.set(journal, new Set());
      const pending = this.unclaimedReleases.get(journal);
      pending.add(snapshot);
      capability.unclaimedReleases = pending;
      throw cause;
    }
  }

  async closeSnapshotOwner(capability) {
    if (capability.owner === null) return;
    await capability.owner.close();
    capability.owner = null;
  }

  finishSnapshotRelease(snapshot, capability) {
    capability.released = true;
    capability.unclaimedReleases?.delete(snapshot);
    this.capabilities.delete(snapshot);
  }

  async relinquishUnclaimedSnapshots(journal) {
    const pending = this.unclaimedReleases.get(journal);
    if (!pending) return;
    for (const snapshot of pending) {
      const capability = this.requireCapability(journal, snapshot);
      if (capability.active || capability.release)
        throw this.contract.error("busy", "Snapshot cleanup must drain");
      capability.closing = true;

      try {
        await this.closeSnapshotOwner(capability);
      } catch (cause) {
        throw this.contract.snapshotFailure("release", cause, snapshot);
      }
      this.finishSnapshotRelease(snapshot, capability);
    }
  }

  async retryUnclaimedSnapshotReleases(journal) {
    const pending = this.unclaimedReleases.get(journal);
    if (!pending) return;
    for (const snapshot of pending) {
      try {
        await journal.releaseSnapshot(snapshot);
      } catch (cause) {
        throw this.contract.snapshotFailure("release", cause, snapshot);
      }
    }
  }

  async removeSnapshotSlot(journal, head, capability) {
    const record = await this.readSnapshotSlot(journal, head, capability.slot);
    if (record !== null && record.token !== capability.token && !capability.uncertain)
      throw this.contract.error("identity", "Snapshot slot was replaced");

    if (record?.token === capability.token) await fsRm(this.snapshotPath(journal, capability.slot));
    capability.removed = true;
  }

  async releaseRetentionSlot(journal, snapshot, capability) {
    const head = await this.contract.readHead(journal.root, journal.work);
    if (!this.contract.sameIdentity(head, snapshot))
      throw this.contract.error("identity", "Journal identity changed");

    if (!capability.removed) await this.removeSnapshotSlot(journal, head, capability);
    await syncStorageDirectory(path.dirname(this.snapshotPath(journal, capability.slot)));
  }

  async releaseJournalSnapshot(journal, snapshot) {
    const capability = this.requireCapability(journal, snapshot);
    if (capability.slot === undefined)
      throw this.contract.error("inUse", "The writer owns this snapshot");
    if (this.reads.getStore()?.get(snapshot)?.active)
      throw this.contract.error("inUse", "Cannot release a snapshot from its own read operation");
    if (capability.release) return capability.release;
    capability.closing = true;
    capability.release = (async () => {
      if (capability.active) await new Promise((resolve) => capability.draining.push(resolve));
      await this.contract.withPublicationLock(journal.lockPath, async () => {
        await this.releaseRetentionSlot(journal, snapshot, capability);
        await this.closeSnapshotOwner(capability);
      });
      this.finishSnapshotRelease(snapshot, capability);
    })();
    try {
      await capability.release;
    } catch (error) {
      capability.release = null;
      throw error;
    }
  }
}

export function createSnapshotStore(contract) {
  const store = new SnapshotStore(contract);
  return Object.freeze({
    recoverSnapshotRetentions: store.recoverSnapshotRetentions.bind(store),
    drainJournalRetentions: store.drainJournalRetentions.bind(store),
    withUnretainedJournal: store.withUnretainedJournal.bind(store),
    acquireJournalSnapshot: store.acquireJournalSnapshot.bind(store),
    withLockedJournalSnapshot: store.withLockedJournalSnapshot.bind(store),
    requireRetainedJournalSnapshotId: store.requireRetainedJournalSnapshotId.bind(store),
    withJournalSnapshot: store.withJournalSnapshot.bind(store),
    withCurrentJournalSnapshot: store.withCurrentJournalSnapshot.bind(store),
    usingJournalSnapshot: store.usingJournalSnapshot.bind(store),
    releaseUnclaimedJournalSnapshot: store.releaseUnclaimedJournalSnapshot.bind(store),
    retryUnclaimedSnapshotReleases: store.retryUnclaimedSnapshotReleases.bind(store),
    releaseJournalSnapshot: store.releaseJournalSnapshot.bind(store),
  });
}
