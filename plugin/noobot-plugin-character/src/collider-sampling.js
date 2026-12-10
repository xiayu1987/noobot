/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { CHARACTER_ANIMATION_QUANTITIES } from "@noobot/shared/quantity-thresholds";

const MAX_SAFE_SWEEP_COORDINATE = Math.sqrt(Number.MAX_VALUE) / 8;
const MIN_SAFE_SWEEP_GAP = 2 * Math.sqrt(Number.MIN_VALUE);

function appendColliderPairs(pairs, colliders, index) {
  const source = colliders[index];
  for (let otherIndex = index + 1; otherIndex < colliders.length; otherIndex += 1) {
    const target = colliders[otherIndex];
    if (source.collider.characterId === target.collider.characterId) continue;
    pairs.push({ source, target, start: null, intervals: [] });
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

function sweptDistance(start, end) {
  const [x, y, z] = start;
  const dx = end[0] - x;
  const dy = end[1] - y;
  const dz = end[2] - z;
  const speedSquared = dx * dx + dy * dy + dz * dz;
  if (speedSquared <= 1e-12) return Math.sqrt(x ** 2 + y ** 2 + z ** 2);
  const amount = Math.min(1, Math.max(0, (-x * dx - y * dy - z * dz) / speedSquared));
  return Math.sqrt((x + dx * amount) ** 2 + (y + dy * amount) ** 2 + (z + dz * amount) ** 2);
}

function relativePosition(source, target) {
  return source.map((value, axis) => value - target[axis]);
}

function sampleColliderPair(pair, { offset, index, dt, previousPosition }) {
  const { source, target } = pair;
  const sourceSample = source.samples[offset];
  const targetSample = target.samples[offset];
  const position = relativePosition(sourceSample.position, targetSample.position);
  const clearance = Math.hypot(...position) - sourceSample.radius - targetSample.radius;
  const swept =
    previousPosition === null
      ? Infinity
      : sweptDistance(previousPosition, position) - sourceSample.radius - targetSample.radius;
  const time = index * dt;
  source.diagnostics.minClearance = Math.min(source.diagnostics.minClearance, clearance, swept);
  target.diagnostics.minClearance = Math.min(target.diagnostics.minClearance, clearance, swept);
  if (swept < 0 && pair.start === null) pair.start = (index - 1) * dt;
  if (clearance < 0 && pair.start === null) pair.start = time;
  if (clearance >= 0 && pair.start !== null) closePenetrationInterval(pair, time);
  return position;
}

function resetBlock(entry, first) {
  const previous = entry.samples.at(-1);
  entry.samples.length = 0;
  entry.samples.push(previous);
  entry.min.fill(Infinity);
  entry.max.fill(-Infinity);
  entry.maxRadius = 0;
  if (first > 0) extendBounds(entry, previous);
}

function extendBounds(entry, { position, radius }) {
  for (let axis = 0; axis < 3; axis += 1) {
    entry.min[axis] = Math.min(entry.min[axis], position[axis]);
    entry.max[axis] = Math.max(entry.max[axis], position[axis]);
  }
  entry.maxRadius = Math.max(entry.maxRadius, radius);
}

function readSampleBlock(entries, { first, end, dt }, resolveSample) {
  for (const entry of entries) resetBlock(entry, first);
  for (let index = first; index < end; index += 1) {
    const time = index * dt;
    for (const entry of entries) {
      const sample = resolveSample(entry.collider, time);
      entry.samples.push(sample);
      extendBounds(entry, sample);
    }
  }
}

function clearanceLowerBound(source, target) {
  let gap = 0;
  let magnitude = 0;
  for (let axis = 0; axis < 3; axis += 1) {
    gap = Math.max(gap, source.min[axis] - target.max[axis], target.min[axis] - source.max[axis]);
    magnitude = Math.max(
      magnitude,
      Math.abs(source.min[axis]),
      Math.abs(source.max[axis]),
      Math.abs(target.min[axis]),
      Math.abs(target.max[axis]),
    );
  }
  if (!(magnitude <= MAX_SAFE_SWEEP_COORDINATE && gap >= MIN_SAFE_SWEEP_GAP)) return -Infinity;
  const roundingAllowance = 16 * Number.EPSILON * magnitude;
  return gap - roundingAllowance - source.maxRadius - target.maxRadius;
}

function analyzePairBlock(pair, first, end, dt) {
  const { source, target } = pair;
  const requiredClearance = Math.max(
    0,
    source.diagnostics.minClearance,
    target.diagnostics.minClearance,
  );
  if (pair.start === null && clearanceLowerBound(source, target) > requiredClearance) return;
  let previousPosition =
    first === 0 ? null : relativePosition(source.samples[0].position, target.samples[0].position);
  for (let index = first; index < end; index += 1) {
    previousPosition = sampleColliderPair(pair, {
      offset: index - first + 1,
      index,
      dt,
      previousPosition,
    });
  }
}

export function analyzeColliderPairs(colliders, diagnostics, sampling, resolveSample) {
  const entries = colliders.map((collider) => ({
    collider,
    diagnostics: diagnostics.get(collider.characterId),
    samples: [],
    min: [0, 0, 0],
    max: [0, 0, 0],
    maxRadius: 0,
  }));
  const pairs = createColliderPairs(entries);
  if (pairs.length === 0) return [];
  const { samples, dt, duration } = sampling;
  const { colliderSampleBlockSize } = CHARACTER_ANIMATION_QUANTITIES;
  for (let first = 0; first < samples; first += colliderSampleBlockSize) {
    const end = Math.min(samples, first + colliderSampleBlockSize);
    readSampleBlock(entries, { first, end, dt }, resolveSample);
    for (const pair of pairs) analyzePairBlock(pair, first, end, dt);
  }
  return pairs.flatMap((pair) => {
    if (pair.start !== null) closePenetrationInterval(pair, duration);
    return pair.intervals;
  });
}
