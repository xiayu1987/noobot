/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

const ANIMATION_ARTIFACT_VERSION = 1;

export function createAnimationArtifactData({ protocol, assets, diagnostics }) {
  const data = { schemaVersion: ANIMATION_ARTIFACT_VERSION, protocol, assets, diagnostics };
  readAnimationArtifactDiagnostics(data);
  return data;
}

export function readAnimationArtifactDiagnostics(data) {
  const isLegacyArtifact =
    !Object.hasOwn(data, "schemaVersion") && !Object.hasOwn(data, "diagnostics");
  if (isLegacyArtifact) return null;
  if (data.schemaVersion !== ANIMATION_ARTIFACT_VERSION) {
    throw new TypeError(`Unsupported animation artifact version: ${data.schemaVersion}`);
  }
  const { diagnostics } = data;
  if (
    !diagnostics ||
    diagnostics.units !== data.protocol.scene.coordinateSystem ||
    !Number.isFinite(diagnostics.sampleRate) ||
    !diagnostics.characters ||
    !Array.isArray(diagnostics.penetrationIntervals)
  ) {
    throw new TypeError("Invalid animation artifact diagnostics");
  }
  for (const { characterId } of data.protocol.characters) {
    const item = diagnostics.characters[characterId];
    if (
      !Object.hasOwn(diagnostics.characters, characterId) ||
      !Number.isFinite(item?.distance) ||
      !Number.isFinite(item.displacement) ||
      !Number.isFinite(item.averageSpeed) ||
      !Number.isFinite(item.maxSpeed) ||
      (item.minClearance !== null && !Number.isFinite(item.minClearance))
    ) {
      throw new TypeError(`Invalid animation artifact diagnostics for ${characterId}`);
    }
  }
  return diagnostics;
}
