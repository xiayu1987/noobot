/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isPlainObject, text } from "@noobot/shared/value";

export const SELECTED_PLUGINS_STORAGE_KEY = "noobot_selected_plugins";

export function selectedPluginsStorageKey(userId = "") {
  const owner = text(userId);
  return owner ? `${SELECTED_PLUGINS_STORAGE_KEY}:${encodeURIComponent(owner)}` : "";
}

export function safeParseStringArray(rawValue = "") {
  try {
    const parsed = JSON.parse(String(rawValue || "[]"));
    return Array.isArray(parsed) ? parsed.map((item) => text(item)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

export function hasStoredSelectedPluginKeys(userId = "") {
  const storageKey = selectedPluginsStorageKey(userId);
  return Boolean(storageKey) && localStorage.getItem(storageKey) !== null;
}

export function loadSelectedPluginKeys(userId = "") {
  const storageKey = selectedPluginsStorageKey(userId);
  return storageKey ? safeParseStringArray(localStorage.getItem(storageKey)) : [];
}

export function normalizeAvailablePlugins(pluginDefinitions = {}) {
  if (!isPlainObject(pluginDefinitions)) throw new TypeError("Invalid plugin definitions");
  return Object.entries(pluginDefinitions)
    .map(([pluginKey, pluginDefinition]) => {
      if (!isPlainObject(pluginDefinition)) throw new TypeError(`Invalid plugin: ${pluginKey}`);
      return {
        key: text(pluginKey),
        description: text(pluginDefinition.description),
        enabled: pluginDefinition.enabled === true,
        selectedByDefault: text(pluginDefinition.mode).toLowerCase() === "on",
      };
    })
    .filter((pluginItem) => Boolean(pluginItem.key) && pluginItem.enabled === true);
}

export function persistSelectedPlugins({ userId, selectedPlugins, hasStoredSelectedPlugins }) {
  const storageKey = selectedPluginsStorageKey(userId);
  if (!storageKey) return;
  localStorage.setItem(storageKey, JSON.stringify(selectedPlugins.value));
  hasStoredSelectedPlugins.value = true;
}

function retainEnabledSelection(pluginOptions, selectedKeys) {
  const remaining = new Set();
  for (const item of pluginOptions) {
    if (item.enabled === true) remaining.add(item.key);
  }
  return selectedKeys.filter((key) => remaining.delete(key));
}

export function syncSelectedPluginsWithConfig({
  pluginOptions,
  selectedPlugins,
  hasStoredSelectedPlugins,
  userId,
}) {
  if (!Array.isArray(pluginOptions)) throw new TypeError("Invalid plugin options");
  if (!pluginOptions.length) return;
  if (hasStoredSelectedPlugins.value) {
    selectedPlugins.value = retainEnabledSelection(pluginOptions, selectedPlugins.value);
  } else {
    selectedPlugins.value = pluginOptions
      .filter((item) => item.enabled === true && item.selectedByDefault === true)
      .map((item) => item.key);
  }
  persistSelectedPlugins({ userId, selectedPlugins, hasStoredSelectedPlugins });
}
