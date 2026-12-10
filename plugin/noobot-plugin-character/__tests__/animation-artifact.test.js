/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { shallowRef } from "vue";
import {
  createPluginArtifactCommitReceipt,
  createPluginArtifactEnvelope,
  createPluginArtifactQueryResult,
  reducePluginArtifact,
} from "@noobot/event-protocol/plugin-artifact-event";
import { assertSessionArtifactEvents } from "@noobot/event-protocol";
import { setupCharacterSessionArtifactPanel } from "../frontend/runtime/sessionArtifactPanel.js";
import { readAnimationArtifactDiagnostics } from "../src/animation-artifact-protocol.js";
import { analyzeAnimationSpatial, characterPositionAt } from "../src/spatial-analysis.js";
import { createAnimationTools } from "../src/animation-tools.js";
import {
  CHARACTER_ANIMATION_ARTIFACT_TYPE,
  CHARACTER_ANIMATION_TOOL_ID,
  CHARACTER_ANIMATION_UPGRADE_TOOL_ID,
  CHARACTER_PLUGIN_ID,
} from "../src/contract.js";
import { assets, generationProtocol, protocol } from "./fixtures/animation-fixtures.js";

function envelopeFor(request, revision) {
  return createPluginArtifactEnvelope({
    pluginId: CHARACTER_PLUGIN_ID,
    artifactType: CHARACTER_ANIMATION_ARTIFACT_TYPE,
    artifactId: protocol.animationId,
    sessionId: "session-1",
    turnScopeId: "turn-1",
    sequence: revision,
    revision,
    occurredAt: "2026-12-10T00:00:00.000Z",
    ...request,
  });
}

test("generation persists the same diagnostics returned to the model", async () => {
  let data;
  const tools = createAnimationTools({
    resolveSelectedAssets: async () => assets,
    commitArtifact: async (request) => {
      data = request.data;
      return createPluginArtifactCommitReceipt(envelopeFor(request, 1));
    },
  });
  const tool = tools.find(({ name }) => name === CHARACTER_ANIMATION_TOOL_ID);
  const result = JSON.parse(await tool.invoke({ protocol: generationProtocol }));
  assert.equal(result.ok, true);
  assert.deepEqual(readAnimationArtifactDiagnostics(data), result.diagnostics);
  assert.throws(
    () => readAnimationArtifactDiagnostics({ ...data, diagnostics: null }),
    /Invalid animation artifact diagnostics/,
  );
});

async function assertHistoricalUpgrade(data, assertPayload) {
  const historical = envelopeFor(
    { operation: "created", baseRevision: null, data: structuredClone(data) },
    1,
  );
  assertSessionArtifactEvents([historical], historical.identity.sessionId);
  const context = shallowRef({ artifactPages: [[{ envelope: historical }]] });
  const panel = setupCharacterSessionArtifactPanel(() => context.value);
  let { artifact } = reducePluginArtifact(null, historical);
  let commits = 0;
  const tools = createAnimationTools({
    resolveSelectedAssets: async () => assert.fail("upgrade uses persisted asset descriptors"),
    getArtifact: async () => createPluginArtifactQueryResult(artifact),
    commitArtifact: async (request) => {
      commits += 1;
      const envelope = envelopeFor(request, artifact.revision + 1);
      const next = reducePluginArtifact(artifact, envelope);
      assert.equal(next.applied, true);
      artifact = next.artifact;
      context.value = { artifactPages: [[{ envelope }]] };
      return createPluginArtifactCommitReceipt(envelope);
    },
  });
  const tool = tools.find(({ name }) => name === CHARACTER_ANIMATION_UPGRADE_TOOL_ID);
  const upgrade = async (baseRevision) =>
    JSON.parse(await tool.invoke({ animationId: protocol.animationId, baseRevision }));
  assert.equal(panel.resolveProps().cards[0].diagnostics, null);
  assert.equal((await upgrade(2)).code, "ARTIFACT_REVISION_CONFLICT");
  assert.equal(commits, 0);

  const result = await upgrade(1);
  assert.equal(result.revision, 2);
  const [card] = panel.resolveProps().cards;
  assert.equal(card.revision, 2);
  assertPayload(card);
  assert.deepEqual(result.diagnostics, analyzeAnimationSpatial(card.protocol));
  assert.equal(card.diagnostics, artifact.data.diagnostics);
  assert.deepEqual(historical.payload.data, data);
  assert.equal((await upgrade(2)).upgraded, false);
  assert.equal(commits, 1);
}

test("v4 upgrades append diagnostics and preserve the timeline and assets", () =>
  assertHistoricalUpgrade({ protocol, assets }, (card) => {
    assert.deepEqual(card.protocol, protocol);
    assert.deepEqual(card.assets, assets);
  }));

test("v2 upgrades carry world-space motion, linear camera cues and the original GLB resource", () => {
  const [character] = protocol.characters;
  const { rootTransform, assetId, characterId } = character;
  const { coordinateSystem, unitHeight, groundY, collisionSpace } = protocol.scene;
  const { name, format, size, animations, nodes, bounds, importedAt, resource } = assets[0];
  const normalization = { targetHeight: 1, scale: 1, floorOffset: 0 };
  const keyframes = [
    { time: 0, position: [0, 1, 5], target: [0, 0.5, 0], fov: 40 },
    { time: 2, position: [4, 1, 5], target: [2, 0.5, 0], fov: 50 },
  ];
  const clip = { type: "native_clip", clip: "Walking", start: 0, duration: 1 };
  const legacy = {
    protocol: {
      ...protocol,
      version: 2,
      scene: {
        coordinateSystem,
        unitHeight,
        groundY,
        collisionSpace,
        cameraTrack: { type: "keyframes", keyframes },
      },
      characters: [
        {
          rootTransform,
          assetId,
          characterId,
          segments: [
            clip,
            {
              ...clip,
              start: 1,
              rootMotion: {
                keyframes: [
                  { ...rootTransform, time: 0, position: [2, 0, 0] },
                  { ...rootTransform, time: 1, position: [3, 0, 0] },
                ],
              },
            },
          ],
        },
      ],
    },
    assets: [
      {
        assetId,
        name,
        format,
        size,
        animations,
        nodes,
        bounds,
        importedAt,
        resource,
        normalization,
      },
    ],
  };
  return assertHistoricalUpgrade(legacy, (card) => {
    assert.equal(card.protocol.version, 4);
    const [migrated] = card.protocol.characters;
    assert.equal(migrated.segments[0].rootMotion, null);
    assert.deepEqual(characterPositionAt(migrated, 0.5), rootTransform.position);
    assert.deepEqual(characterPositionAt(migrated, 1), [2, 0, 0]);
    assert.deepEqual(characterPositionAt(migrated, 1.5), [2.5, 0, 0]);
    assert.deepEqual(characterPositionAt(migrated, 2), [3, 0, 0]);
    assert.deepEqual(card.protocol.scene.cameraTrack, {
      type: "keyframes",
      positionInterpolation: "linear",
      targetInterpolation: "linear",
      fovInterpolation: "linear",
      keyframes: keyframes.map((frame) => ({ ...frame, transition: "blend", easing: "linear" })),
    });
    assert.deepEqual(card.assets[0].resource, resource);
    assert.deepEqual(card.assets[0].normalization, { ...normalization, anchorOffset: [0, 0, 0] });
  });
});

test("a pre-revision v1 artifact cannot enter the current session event collection", () => {
  const historical = structuredClone(
    envelopeFor({ operation: "created", baseRevision: null, data: { protocol, assets } }, 1),
  );
  historical.protocol.schemaVersion = 1;
  historical.ordering.scopeId = `session-1:${CHARACTER_PLUGIN_ID}:${protocol.animationId}`;
  delete historical.ordering.revision;
  delete historical.payload.operation;
  delete historical.payload.revision;
  delete historical.payload.baseRevision;
  historical.payload.data.protocol.version = 1;
  assert.throws(() => assertSessionArtifactEvents([historical], "session-1"), {
    code: "SESSION_ARTIFACT_EVENTS_INVALID",
  });
});
