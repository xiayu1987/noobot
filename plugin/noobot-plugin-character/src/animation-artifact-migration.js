/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  ANIMATION_PROTOCOL_VERSION,
  analyzeAnimationSpatial,
  validateAnimationArtifactData,
} from "./animation-protocol.js";
import {
  createAnimationArtifactData,
  readAnimationArtifactDiagnostics,
} from "./animation-artifact-protocol.js";
import { migrateLegacyAssetDescriptor } from "./asset-metadata-migration.js";

function migrateVersionTwoProtocol(protocol) {
  const { cameraTrack } = protocol.scene;
  return {
    ...protocol,
    version: ANIMATION_PROTOCOL_VERSION,
    characters: protocol.characters.map((character) => ({
      ...character,
      orientationMode: "authored",
      segments: character.segments.map(({ rootMotion, ...segment }) => ({
        ...segment,
        rootMotion: rootMotion === undefined ? null : { ...rootMotion, space: "normalized_world" },
      })),
    })),
    scene: {
      ...protocol.scene,
      contactConstraints: [],
      cameraTrack: {
        ...cameraTrack,
        positionInterpolation: "linear",
        targetInterpolation: "linear",
        fovInterpolation: "linear",
        keyframes: cameraTrack.keyframes.map((frame) => ({
          ...frame,
          transition: "blend",
          easing: "linear",
        })),
      },
    },
  };
}

export function upgradeAnimationArtifactData(data) {
  if (readAnimationArtifactDiagnostics(data) !== null) return data;
  const sourceVersion = data.protocol.version;
  if (sourceVersion !== 2 && sourceVersion !== ANIMATION_PROTOCOL_VERSION) {
    throw new TypeError(`Unsupported stored animation protocol version: ${sourceVersion}`);
  }
  const { protocol, assets } =
    sourceVersion === 2
      ? {
          protocol: migrateVersionTwoProtocol(data.protocol),
          assets: data.assets.map((asset) => migrateLegacyAssetDescriptor(asset)),
        }
      : data;
  if (!validateAnimationArtifactData({ protocol, assets })) {
    throw new TypeError("Invalid legacy animation artifact");
  }
  return createAnimationArtifactData({
    protocol,
    assets,
    diagnostics: analyzeAnimationSpatial(protocol),
  });
}
