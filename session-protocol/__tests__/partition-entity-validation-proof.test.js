/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { deepFreeze } from "@noobot/shared/deep-freeze";
import {
  PARTITION_ENTITY_DIRECTORY_FORMAT,
  applyPartitionEntityPageDelta,
  decodePartitionEntityPageDelta,
  decodePartitionEntityDirectoryPage,
  encodePartitionEntityPageDelta,
  encodePartitionEntityDirectoryPage,
  partitionEntityPageCapacity,
  requireEntityDirectoryNode,
  sealPartitionEntityDirectoryNode,
} from "../src/partition-entity-directory.js";
import { partitionEntityKey } from "../src/partition-transaction.js";

function fixture() {
  const epoch = "f".repeat(32);
  const head = {
    epoch,
    sequence: 10,
    tail: { partition: 2 },
    limits: { pageBytes: 65536, partitionBytes: 65536 },
  };
  const node = {
    format: PARTITION_ENTITY_DIRECTORY_FORMAT,
    epoch,
    level: 0,
    entries: [
      [
        partitionEntityKey("messages", "m"),
        {
          owner: { epoch, sequence: 4, partition: 1, slot: 0 },
          reference: { record: { epoch, sequence: 8, partition: 2 }, slot: 0 },
        },
      ],
    ],
  };
  return { head, node };
}

test("materialized deltas share sealed base entries and seal their new containers", () => {
  const { head, node } = fixture();
  const base = decodePartitionEntityDirectoryPage(encodePartitionEntityDirectoryPage(node), head);
  const added = structuredClone(node.entries[0]);
  added[0] = partitionEntityKey("messages", "n");
  const next = { ...base, entries: [...base.entries, added] };
  const position = { segment: 0, offset: 100, bytes: 20 };
  const wire = encodePartitionEntityPageDelta(position, base, next);
  const delta = decodePartitionEntityPageDelta(wire, head, { segment: 0, offset: 200, bytes: 20 });
  const materialized = applyPartitionEntityPageDelta(base, delta, head);
  assert.deepEqual(materialized, next);
  assert.equal(materialized.entries[0], base.entries[0]);
  assert.equal(materialized.entries[1], delta.entries[0]);
  for (const entry of materialized.entries) {
    for (const value of [
      entry,
      entry[1],
      entry[1].owner,
      entry[1].reference,
      entry[1].reference.record,
    ])
      assert.ok(Object.isFrozen(value));
  }
  assert.ok(Object.isFrozen(materialized));
  assert.ok(Object.isFrozen(materialized.entries));
  assert.equal(base.entries.length, 1);
  assert.throws(() => requireEntityDirectoryNode(materialized, { ...head, sequence: 7 }));
  assert.throws(() =>
    requireEntityDirectoryNode(materialized, { ...head, tail: { partition: 1 } }),
  );
  assert.throws(() => requireEntityDirectoryNode(materialized, { ...head, epoch: "e".repeat(32) }));
  const invalid = structuredClone(delta);
  invalid.entries[0][1].reference.record.sequence = 11;
  assert.throws(() => applyPartitionEntityPageDelta(base, invalid, head));
});

test("decoded directory pages freeze every container and retain snapshot boundaries", () => {
  const { head, node } = fixture();
  const decoded = decodePartitionEntityDirectoryPage(
    encodePartitionEntityDirectoryPage(node),
    head,
  );
  const [entry] = decoded.entries;
  const [, pointer] = entry;
  for (const value of [
    decoded,
    decoded.entries,
    entry,
    pointer,
    pointer.owner,
    pointer.reference,
    pointer.reference.record,
  ])
    assert.ok(Object.isFrozen(value));
  assert.equal(requireEntityDirectoryNode(decoded, head), decoded);
  assert.throws(() => requireEntityDirectoryNode(decoded, { ...head, sequence: 7 }));
  assert.throws(() => requireEntityDirectoryNode(decoded, { ...head, tail: { partition: 1 } }));
});

test("sealing owns mutable entries and reuses only immutable validated entries", () => {
  const { head, node } = fixture();
  const sealed = sealPartitionEntityDirectoryNode(node, head);
  assert.notEqual(sealed, node);
  assert.notEqual(sealed.entries, node.entries);
  assert.notEqual(sealed.entries[0], node.entries[0]);
  assert.deepEqual(sealed, node);
  node.entries[0][1].reference.record.sequence = 99;
  assert.equal(sealed.entries[0][1].reference.record.sequence, 8);
  const derived = sealPartitionEntityDirectoryNode(
    { ...sealed, entries: [...sealed.entries] },
    head,
  );
  assert.equal(derived.entries[0], sealed.entries[0]);
  assert.ok(Object.isFrozen(derived));
  assert.ok(Object.isFrozen(derived.entries));
  assert.ok(Object.isFrozen(derived.entries[0][1].reference.record));
  assert.throws(() => sealPartitionEntityDirectoryNode(derived, { ...head, sequence: 7 }));
  assert.throws(() =>
    sealPartitionEntityDirectoryNode(derived, { ...head, tail: { partition: 1 } }),
  );
  assert.throws(() =>
    sealPartitionEntityDirectoryNode(derived, { ...head, epoch: "e".repeat(32) }),
  );
  assert.throws(() => sealPartitionEntityDirectoryNode({ ...derived, historical: true }, head));
  assert.throws(() =>
    sealPartitionEntityDirectoryNode(
      { ...derived, entries: [derived.entries[0], derived.entries[0]] },
      head,
    ),
  );
});

test("immutable validation proofs preserve epoch, sequence and partition boundaries", () => {
  const { head, node } = fixture();
  deepFreeze(node);
  assert.equal(requireEntityDirectoryNode(node, head), node);
  assert.equal(requireEntityDirectoryNode(node, { ...head, sequence: 20 }), node);
  assert.throws(() => requireEntityDirectoryNode(node, { ...head, epoch: "e".repeat(32) }));
  assert.throws(() => requireEntityDirectoryNode(node, { ...head, sequence: 7 }));
  assert.throws(() => requireEntityDirectoryNode(node, { ...head, tail: { partition: 1 } }));
  assert.equal(requireEntityDirectoryNode(node, { ...head, sequence: 8 }), node);
  head.sequence = 7;
  assert.throws(() => requireEntityDirectoryNode(node, head));
});

test("mutable and shallow-frozen pages never acquire immutable validation proofs", () => {
  for (const freeze of [(node) => node, Object.freeze]) {
    const { head, node } = fixture();
    freeze(node);
    requireEntityDirectoryNode(node, head);
    node.entries[0][1].reference.record.sequence = 11;
    assert.throws(() => requireEntityDirectoryNode(node, head));
  }
});

test("reused entries cannot bypass page kind, ordering or publication checks", () => {
  const { head, node } = fixture();
  deepFreeze(node);
  requireEntityDirectoryNode(node, head);
  const [entry] = node.entries;
  const page = (overrides) => deepFreeze({ ...node, ...overrides });
  const derived = page({ entries: [entry] });
  assert.equal(requireEntityDirectoryNode(derived, { ...head, sequence: 8 }), derived);
  assert.throws(() => requireEntityDirectoryNode(page({ entries: [entry, entry] }), head));
  assert.throws(() => requireEntityDirectoryNode(page({ historical: true }), head));
  assert.throws(() => requireEntityDirectoryNode(derived, { ...head, sequence: 7 }));
  assert.throws(() => requireEntityDirectoryNode(derived, { ...head, tail: { partition: 1 } }));
});

test("cloning a verified page cannot transfer a proof to modified data", () => {
  const { head, node } = fixture();
  deepFreeze(node);
  requireEntityDirectoryNode(node, head);
  const clone = structuredClone(node);
  clone.entries[0][0] = "invalid-key";
  deepFreeze(clone);
  assert.throws(() => requireEntityDirectoryNode(clone, head));
});

test("branch proofs revalidate smaller page capacity and child publication sequence", () => {
  const { head } = fixture();
  const smaller = { pageBytes: 4096, partitionBytes: 4096 };
  const count = partitionEntityPageCapacity(smaller) + 1;
  assert.ok(count <= partitionEntityPageCapacity(head.limits));
  const node = deepFreeze({
    format: PARTITION_ENTITY_DIRECTORY_FORMAT,
    epoch: head.epoch,
    level: 1,
    entries: Array.from({ length: count }, (_, index) => [
      partitionEntityKey("messages", String(index).padStart(6, "0")),
      { segment: 0, offset: index, bytes: 1 },
      9,
    ]),
  });
  requireEntityDirectoryNode(node, head);
  assert.throws(() => requireEntityDirectoryNode(node, { ...head, limits: smaller }));
  assert.throws(() => requireEntityDirectoryNode(node, { ...head, sequence: 8 }));
  assert.equal(requireEntityDirectoryNode(node, { ...head, sequence: 11 }), node);
});
