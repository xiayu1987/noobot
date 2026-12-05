/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { computed, effectScope, onBeforeUnmount, shallowRef, watch } from "vue";
import { EXTENSION_POINTS, setupSessionArtifactPanel } from "@noobot/plugin-protocol/frontend";
import { resolveExtensionPoint } from "../../../extensions/extension-registry.js";

function mountPanel(contribution, readContext) {
  const scope = effectScope(true);
  try {
    const panel = scope.run(() => setupSessionArtifactPanel(contribution, readContext));
    return {
      ...panel,
      contribution,
      dispose() {
        scope.stop();
        return panel.dispose();
      },
    };
  } catch (error) {
    scope.stop();
    throw error;
  }
}

export function useSessionArtifactPanels(context) {
  const readContext = () => context.value;
  const panels = shallowRef([]);
  const contributions = computed(() =>
    resolveExtensionPoint(EXTENSION_POINTS.SESSION_ARTIFACT_PANEL, readContext()),
  );

  watch(
    contributions,
    async (entries) => {
      const previous = new Map(panels.value.map((panel) => [panel.contribution, panel]));
      const next = [];
      try {
        for (const entry of entries)
          next.push(previous.get(entry) ?? mountPanel(entry, readContext));
      } catch (error) {
        await Promise.all(
          next.filter((panel) => !previous.has(panel.contribution)).map((panel) => panel.dispose()),
        );
        throw error;
      }
      panels.value = next;
      const retained = new Set(entries);
      await Promise.all(
        [...previous.values()]
          .filter((panel) => !retained.has(panel.contribution))
          .map((panel) => panel.dispose()),
      );
    },
    { immediate: true },
  );
  onBeforeUnmount(() => Promise.all(panels.value.map((panel) => panel.dispose())));

  return computed(() => panels.value.filter((panel) => panel.isVisible()));
}
