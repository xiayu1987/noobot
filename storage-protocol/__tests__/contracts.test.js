/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  requireJournalCommitter,
  requireJournalTransport,
  requireSnapshotStore,
  requireStorageFilesystem,
  requireStorageCounter,
  requireStorageRetentionLimit,
  requireStorageOrderedTree,
  STORAGE_FILESYSTEM_METHODS,
} from "../src/index.js";

test("filesystem contract rejects partial adapters instead of supplying defaults", () => {
  const adapter = Object.fromEntries(STORAGE_FILESYSTEM_METHODS.map((name) => [name, () => {}]));
  const contract = requireStorageFilesystem(adapter);
  assert.ok(Object.isFrozen(contract));
  for (const name of STORAGE_FILESYSTEM_METHODS) {
    const partial = { ...adapter };
    delete partial[name];
    assert.throws(() => requireStorageFilesystem(partial), TypeError);
  }
});

test("snapshot limits reject missing or unbounded retention instead of skipping cleanup", () => {
  for (const retentionRecords of [undefined, 0, -1, 1.5, Infinity, NaN])
    assert.throws(() => requireStorageRetentionLimit({ limits: { retentionRecords } }), TypeError);
  assert.equal(requireStorageRetentionLimit({ limits: { retentionRecords: 1 } }), 1);
});

test("I/O counters reject missing and invalid facts instead of producing NaN", () => {
  for (const readBytes of [undefined, -1, 0.5, Infinity, NaN])
    assert.throws(() => requireStorageCounter({ readBytes }, "readBytes"), TypeError);
  requireStorageCounter({ readBytes: 0 }, "readBytes");
});

test("storage factories reject incomplete domain ports at construction", () => {
  assert.throws(() => requireJournalCommitter({}), TypeError);
  assert.throws(() => requireSnapshotStore({}), TypeError);
  assert.throws(() => requireJournalTransport({}), TypeError);
});

test("journal transport rejects ambiguous framing", () => {
  const valid = {
    frame: { lengthBytes: 4, headerBytes: 36, trailer: "\n" },
    bodyDigest: () => "00".repeat(32),
    corruptionError: (message) => new Error(message),
  };
  assert.ok(Object.isFrozen(requireJournalTransport(valid).frame));
  for (const trailer of ["", "非ASCII"]) {
    assert.throws(
      () => requireJournalTransport({ ...valid, frame: { ...valid.frame, trailer } }),
      TypeError,
    );
  }
});

test("ordered trees reject missing operations instead of inferring domain behavior", () => {
  const contract = {
    readNode() {},
    validateNode() {},
    describeChild() {},
    shouldDescend() {},
    readConcurrency() {},
    error() {},
  };
  assert.ok(Object.isFrozen(requireStorageOrderedTree(contract)));
  for (const method of Object.keys(contract)) {
    const partial = { ...contract };
    delete partial[method];
    assert.throws(() => requireStorageOrderedTree(partial), TypeError);
  }
});
