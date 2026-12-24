/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { createCharacterPhysicsRuntime } from "../frontend/runtime/characterPhysicsRuntime.js";

function createRuntime() {
  return createCharacterPhysicsRuntime({
    getPlayers: () => new Map(),
    getScene: () => null,
    getRevision: () => 0,
  });
}

test("model node lookup retains traversal order and indexes absent names", () => {
  const runtime = createRuntime();
  const model = new THREE.Group();
  const first = new THREE.Group();
  const second = new THREE.Group();
  first.name = second.name = "joint";
  model.add(first, second);
  const traverse = model.traverse.bind(model);
  let traversals = 0;
  model.traverse = (visit) => {
    traversals += 1;
    traverse(visit);
  };
  assert.equal(runtime.findNode(undefined, "joint"), undefined);
  assert.equal(runtime.findNode(model, "joint"), first);
  assert.equal(runtime.findNode(model, "missing"), undefined);
  assert.equal(runtime.findNode(model, "joint"), first);
  assert.equal(runtime.findNode(model, "missing"), undefined);
  assert.equal(traversals, 1);
});

test("node indexes remain isolated when a model is replaced", () => {
  const runtime = createRuntime();
  const original = new THREE.Group();
  const replacement = new THREE.Group();
  original.name = replacement.name = "joint";
  assert.equal(runtime.findNode(original, "joint"), original);
  runtime.release();
  assert.equal(runtime.findNode(replacement, "joint"), replacement);
});

test("indexed collider nodes use current world transforms after animation updates", () => {
  const runtime = createRuntime();
  const anchor = new THREE.Group();
  const model = new THREE.Group();
  const joint = new THREE.Group();
  joint.name = "joint";
  model.add(joint);
  anchor.add(model);
  const player = { anchor, model };
  const collider = { node: "joint", shape: { center: [1, 0, 0] } };
  assert.deepEqual(runtime.colliderWorldTransform(player, collider).position.toArray(), [1, 0, 0]);
  anchor.position.set(3, 0, 0);
  anchor.scale.setScalar(2);
  joint.position.set(0, 2, 0);
  const transform = runtime.colliderWorldTransform(player, collider);
  assert.deepEqual(transform.position.toArray(), [5, 4, 0]);
  assert.deepEqual(transform.scale.toArray(), [2, 2, 2]);
  assert.deepEqual(
    runtime.colliderWorldTransform(player, { ...collider, node: "missing" }).position.toArray(),
    [5, 0, 0],
  );
});
