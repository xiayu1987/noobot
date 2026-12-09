/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { rotateVector } from "./quaternion.js";

function normalizeQuaternion(value) {
  const length = Math.hypot(...value);
  return length > 1e-12 ? value.map((item) => item / length) : [0, 0, 0, 1];
}

function slerpQuaternion(left, right, amount) {
  const a = normalizeQuaternion(left);
  let b = normalizeQuaternion(right);
  let dot = a.reduce((sum, value, index) => sum + value * b[index], 0);
  if (dot < 0) {
    b = b.map((value) => -value);
    dot = -dot;
  }
  if (dot > 0.9995) {
    return normalizeQuaternion(a.map((value, index) => value + (b[index] - value) * amount));
  }
  const theta = Math.acos(Math.min(1, Math.max(-1, dot)));
  const sinTheta = Math.sin(theta);
  const leftWeight = Math.sin((1 - amount) * theta) / sinTheta;
  const rightWeight = Math.sin(amount * theta) / sinTheta;
  return normalizeQuaternion(a.map((value, index) => value * leftWeight + b[index] * rightWeight));
}

function findRightRootMotionFrame(frames, time) {
  let low = 1;
  let high = frames.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (frames[middle].time < time) low = middle + 1;
    else high = middle;
  }
  return low;
}

function interpolateRootMotion(character, time) {
  const segment = character.segments.find(
    (item) => item.rootMotion && time >= item.start && time <= item.start + item.duration,
  );
  if (!segment) {
    return {
      position: character.rootTransform.position,
      rotation: character.rootTransform.rotation,
      scale: character.rootTransform.scale,
    };
  }
  const frames = segment.rootMotion.keyframes;
  const localTime = Math.min(segment.duration, Math.max(0, time - segment.start));
  const rightIndex = findRightRootMotionFrame(frames, localTime);
  const left = frames[rightIndex < frames.length ? rightIndex - 1 : 0];
  const right = frames[Math.min(rightIndex, frames.length - 1)];
  const amount = Math.min(
    1,
    Math.max(0, (localTime - left.time) / Math.max(0.000001, right.time - left.time)),
  );
  return {
    position: left.position.map((value, index) => value + (right.position[index] - value) * amount),
    rotation: slerpQuaternion(left.rotation, right.rotation, amount),
    scale: left.scale.map((value, index) => value + (right.scale[index] - value) * amount),
  };
}

export function characterPositionAt(character, time) {
  return interpolateRootMotion(character, time).position;
}

export function characterTransformAt(character, time) {
  return interpolateRootMotion(character, time);
}

function colliderRadius(shape, scale = [1, 1, 1]) {
  const maxScale = Math.max(...scale.map((value) => Math.abs(value)), 0);
  const radius =
    shape.type === "sphere" || shape.type === "capsule"
      ? shape.radius + (shape.type === "capsule" ? shape.halfHeight : 0)
      : Math.hypot(...shape.size) / 2;
  return radius * maxScale;
}

function colliderWorldTransform(collider, character, time, options = {}) {
  const nodeTransform = options.resolveColliderNode?.(collider, character, time);
  if (nodeTransform?.position && nodeTransform?.rotation && nodeTransform?.scale) {
    return nodeTransform;
  }
  const transform = characterTransformAt(character, time);
  const localCenter = transform.scale.map((value, index) => value * collider.shape.center[index]);
  const rotatedCenter = rotateVector(transform.rotation, localCenter);
  return {
    position: transform.position.map((value, index) => value + rotatedCenter[index]),
    rotation: transform.rotation,
    scale: transform.scale,
  };
}

function distanceSquaredToSegment(point, start, end) {
  const direction = end.map((value, index) => value - start[index]);
  const lengthSquared = direction.reduce((sum, value) => sum + value * value, 0);
  if (lengthSquared <= 1e-12)
    return point.reduce((sum, value, index) => sum + (value - start[index]) ** 2, 0);
  const amount = Math.min(
    1,
    Math.max(
      0,
      direction.reduce((sum, value, index) => sum + (point[index] - start[index]) * value, 0) /
        lengthSquared,
    ),
  );
  return point.reduce(
    (sum, value, index) => sum + (value - (start[index] + direction[index] * amount)) ** 2,
    0,
  );
}

function collidersCanContact(source, target, characters, time, options = {}) {
  if (!source || !target) return false;
  const sourceCharacter = characters.get(source.characterId);
  const targetCharacter = characters.get(target.characterId);
  if (!sourceCharacter || !targetCharacter) return false;
  const sourceTransform = colliderWorldTransform(source, sourceCharacter, time, options);
  const targetTransform = colliderWorldTransform(target, targetCharacter, time, options);
  const sourceCenter = sourceTransform.position;
  const targetCenter = targetTransform.position;
  const distance = Math.hypot(...sourceCenter.map((value, index) => value - targetCenter[index]));
  return (
    distance <=
    colliderRadius(source.shape, sourceTransform.scale) +
      colliderRadius(target.shape, targetTransform.scale) +
      (options.reachAllowance || 0) +
      0.05
  );
}

function nodeReachAllowance(collider, character, time) {
  if (collider?.node == null) return 0;

  const transform = characterTransformAt(character, time);
  return Math.abs(transform.scale[1]) * 0.65;
}

export function hasSpatiallyReachableEvents(value, options = {}) {
  const characters = new Map(
    value.characters.map((character) => [character.characterId, character]),
  );
  const colliders = new Map(
    value.scene.collisionSpace.colliders.map((collider) => [collider.colliderId, collider]),
  );
  return value.events.every((event) => {
    if (event.type === "attack") {
      const source = colliders.get(event.hitboxId);
      const target = colliders.get(event.hurtboxId);
      const sourceCharacter = characters.get(source?.characterId);
      const targetCharacter = characters.get(target?.characterId);
      const reachAllowance =
        options.attackReachAllowance ??
        nodeReachAllowance(source, sourceCharacter, event.time) +
          nodeReachAllowance(target, targetCharacter, event.time);
      return collidersCanContact(source, target, characters, event.time, {
        ...options,
        reachAllowance,
      });
    }
    if (event.type === "contact")
      return collidersCanContact(
        colliders.get(event.sourceColliderId),
        colliders.get(event.targetColliderId),
        characters,
        event.time,
        options,
      );
    return true;
  });
}

function analyzeCharacterMotion(character, { duration, samples, dt }) {
  const initial = characterPositionAt(character, 0);
  let previous = initial;
  let distance = 0;
  let maxSpeed = 0;
  for (let index = 1; index < samples; index += 1) {
    const current = characterPositionAt(character, index * dt);
    const step = Math.hypot(...current.map((value, axis) => value - previous[axis]));
    distance += step;
    maxSpeed = Math.max(maxSpeed, step / dt);
    previous = current;
  }
  return {
    distance,
    displacement: Math.hypot(
      ...characterPositionAt(character, duration).map((value, index) => value - initial[index]),
    ),
    averageSpeed: distance / duration,
    maxSpeed,
    minClearance: Infinity,
    penetrationIntervals: [],
  };
}

function appendColliderPairs(pairs, colliders, index) {
  const source = colliders[index];
  for (let otherIndex = index + 1; otherIndex < colliders.length; otherIndex += 1) {
    const target = colliders[otherIndex];
    if (source.collider.characterId === target.collider.characterId) continue;
    pairs.push({
      source,
      target,
      minClearance: Infinity,
      previousPosition: null,
      start: null,
      intervals: [],
    });
  }
}

function createColliderPairs(colliders) {
  const pairs = [];
  for (let index = 0; index < colliders.length; index += 1) {
    appendColliderPairs(pairs, colliders, index);
  }
  return pairs;
}

function closePenetrationInterval(pair, end) {
  pair.intervals.push({
    sourceColliderId: pair.source.collider.colliderId,
    targetColliderId: pair.target.collider.colliderId,
    start: pair.start,
    end,
  });
  pair.start = null;
}

function sampleColliderPair(pair, time, previousTime) {
  const { source, target, previousPosition } = pair;
  const position = source.position.map((value, axis) => value - target.position[axis]);
  const clearance = Math.hypot(...position) - source.radius - target.radius;
  const swept =
    previousPosition === null
      ? Infinity
      : Math.sqrt(distanceSquaredToSegment([0, 0, 0], previousPosition, position)) -
        source.radius -
        target.radius;
  pair.previousPosition = position;
  pair.minClearance = Math.min(pair.minClearance, clearance, swept);
  if (swept < 0 && pair.start === null) pair.start = previousTime;
  if (clearance < 0 && pair.start === null) pair.start = time;
  if (clearance >= 0 && pair.start !== null) closePenetrationInterval(pair, time);
}

function sampleColliders(colliders, pairs, { samples, dt, options }) {
  for (let index = 0; index < samples; index += 1) {
    const time = index * dt;
    const previousTime = (index - 1) * dt;
    for (const entry of colliders) {
      const { collider, character } = entry;
      const { position, scale } = colliderWorldTransform(collider, character, time, options);
      entry.position = [...position];
      entry.radius = colliderRadius(collider.shape, scale);
    }
    for (const pair of pairs) sampleColliderPair(pair, time, previousTime);
  }
}

function analyzeColliderPairs(colliders, diagnostics, sampling) {
  const entries = colliders.map((collider) => ({
    collider,
    character: sampling.characters.get(collider.characterId),
    diagnostics: diagnostics.get(collider.characterId),
    position: null,
    radius: null,
  }));
  const pairs = createColliderPairs(entries);
  if (pairs.length === 0) return [];
  sampleColliders(entries, pairs, sampling);
  return pairs.flatMap((pair) => {
    if (pair.start !== null) closePenetrationInterval(pair, sampling.duration);
    const { source, target, minClearance, intervals } = pair;
    source.diagnostics.minClearance = Math.min(source.diagnostics.minClearance, minClearance);
    target.diagnostics.minClearance = Math.min(target.diagnostics.minClearance, minClearance);
    return intervals;
  });
}

export function analyzeAnimationSpatial(protocol, options = {}) {
  const samples = Math.max(2, Math.ceil(protocol.duration * 60) + 1);
  const sampling = {
    duration: protocol.duration,
    samples,
    dt: protocol.duration / (samples - 1),
    characters: new Map(protocol.characters.map((character) => [character.characterId, character])),
    options,
  };
  const diagnostics = new Map(
    protocol.characters.map((character) => [
      character.characterId,
      analyzeCharacterMotion(character, sampling),
    ]),
  );
  const penetrationIntervals = analyzeColliderPairs(
    protocol.scene.collisionSpace.colliders,
    diagnostics,
    sampling,
  );
  return {
    units: protocol.scene.coordinateSystem,
    sampleRate: (samples - 1) / protocol.duration,
    characters: Object.fromEntries(
      [...diagnostics].map(([id, value]) => [
        id,
        {
          ...value,
          minClearance: Number.isFinite(value.minClearance) ? value.minClearance : null,
        },
      ]),
    ),
    penetrationIntervals,
  };
}
