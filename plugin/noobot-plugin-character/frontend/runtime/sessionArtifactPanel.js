/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { computed } from "vue";
import { PLUGIN_ARTIFACT_FAMILY } from "@noobot/event-protocol/plugin-artifact-event";
import { readAnimationArtifactDiagnostics } from "../../src/animation-artifact-protocol.js";
import { CHARACTER_ANIMATION_ARTIFACT_TYPE, CHARACTER_PLUGIN_ID } from "../../src/contract.js";

function projectCharacterArtifact({ envelope }) {
  const { payload } = envelope;
  if (
    envelope.protocol.family !== PLUGIN_ARTIFACT_FAMILY ||
    payload.pluginId !== CHARACTER_PLUGIN_ID ||
    payload.artifactType !== CHARACTER_ANIMATION_ARTIFACT_TYPE
  )
    return [];
  return [
    {
      animationId: payload.artifactId,
      revision: envelope.ordering.revision,
      protocol: payload.data.protocol,
      assets: payload.data.assets,
      diagnostics: readAnimationArtifactDiagnostics(payload.data),
    },
  ];
}

export function setupCharacterSessionArtifactPanel(readContext) {
  const cards = computed(() =>
    readContext().artifactPages.flatMap((page) => page.flatMap(projectCharacterArtifact)),
  );

  return {
    isVisible: () => cards.value.length > 0,
    resolveProps: () => ({ cards: cards.value }),
    dispose() {},
  };
}
