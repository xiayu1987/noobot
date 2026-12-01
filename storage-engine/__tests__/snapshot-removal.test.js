/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createSnapshotStore } from "../src/snapshots.js";

function removalStore(assertOwnersDrained, withRemovalLock) {
  const unused = () => assert.fail("Removal invoked an unrelated snapshot operation");
  return createSnapshotStore({
    layout: { format: "test", publicationLock: "LOCK", controlBytes: unused },
    assertCurrentPublication: unused,
    captureSnapshot: unused,
    decodeControl: unused,
    encodeControl: unused,
    error: unused,
    snapshotFailure: unused,
    isAcquisitionFailure: unused,
    requireSnapshotRecord: unused,
    sameIdentity: unused,
    capacityError: unused,
    withPublicationLock: unused,
    withRemovalLock,
    assertOwnersDrained,
    tryLockOwner: unused,
    discardFileStage: unused,
    replaceFile: unused,
    retentionsDirectory: unused,
    prepareDirectory: unused,
    readBytes: unused,
    readHead: unused,
  });
}

test("directory removal uses the removal lock and rejects active readers before deleting", async () => {
  const busy = new Error("reader owns snapshot");
  let locked = false;
  let activeReader = true;
  let deleted = false;
  const store = removalStore(
    async (root) => {
      assert.equal(root, "/journal");
      assert.equal(locked, true);
      if (activeReader) throw busy;
    },
    async (directory, lockPath, operation) => {
      assert.equal(directory, "/session");
      assert.match(lockPath, /LOCK$/);
      locked = true;
      try {
        return await operation();
      } finally {
        locked = false;
      }
    },
  );
  const remove = () =>
    store.withUnretainedJournal(
      "/journal",
      () => {
        deleted = true;
      },
      {
        removalDirectory: "/session",
      },
    );
  await assert.rejects(remove(), (error) => error === busy);
  assert.equal(deleted, false);
  activeReader = false;
  await remove();
  assert.equal(deleted, true);
  assert.equal(locked, false);
});
