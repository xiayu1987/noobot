/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { createPluginActivationResult, PLUGIN_SURFACE } from "@noobot/plugin-protocol";
import { configureImportedAssetStore } from "./runtime/importedAssetStore.js";
import { setupCharacterSessionArtifactPanel } from "./runtime/sessionArtifactPanel.js";
import { useCharacterLocale } from "./i18n/index.js";
import { text, isFunction } from "@noobot/shared/value";

export async function activate(ctx = {}) {
  const contribute = ctx?.contributeExtension;
  const points = ctx?.extensionPoints;
  const pluginId = text(ctx?.pluginMeta?.pluginId);
  if (!isFunction(contribute) || !points) {
    throw new Error("frontend contribution API is required");
  }
  if (!pluginId) throw new Error("frontend plugin identity is required");
  configureImportedAssetStore({ request: ctx?.services?.authenticatedRequest?.request });
  const { translate } = useCharacterLocale();
  const resolveAssetProps = (context = {}, mode) => ({
    pluginModelConfig: context?.pluginModelConfig?.[pluginId] || {},
    updatePluginModelConfig: (next = {}) => context?.updatePluginModelConfig?.(pluginId, next),
    connected: context?.connected === true,
    mode,
  });
  contribute(points.SESSION_ARTIFACT_PANEL, {
    id: "character-session-artifacts",
    setupPanel: setupCharacterSessionArtifactPanel,
  });
  contribute(points.COMPOSER_MORE_ACTIONS, {
    id: "character-more-actions",
    resolveTitle: () => translate("character.select"),
    capability: "character.animation.assets",
    resolveProps: (context = {}) => resolveAssetProps(context, "select"),
  });
  contribute(points.RIGHT_TOOL_PANEL, {
    id: "character-right-panel",
    resolveTitle: () => translate("character.feature"),
    capability: "character.animation.assets",
    resolveProps: (context = {}) => resolveAssetProps(context, "manage"),
  });

  return createPluginActivationResult({
    pluginId: "character",
    surface: PLUGIN_SURFACE.FRONTEND,
  });
}
