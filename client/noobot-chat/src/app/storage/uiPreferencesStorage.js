/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  SECURITY_RISK_LEVEL,
  normalizeSecurityRiskLevel,
} from "@noobot/security-assessment-protocol";
import { isPlainObject, text, isObjectLike } from "@noobot/shared/value";
import {
  isPluginQuickSettingsSelection,
  migratePluginQuickSettingPreferences,
} from "@noobot/plugin-protocol";
import { externalFrontendPluginEntries } from "../../plugins/generated/external-entries.js";

export const UI_PREFERENCE_STORAGE_KEYS = Object.freeze({
  userId: "noobot_user_id",
  allowUserInteraction: "noobot_allow_user_interaction",
  safeConfirm: "noobot_safe_confirm",
  safeConfirmLevel: "noobot_safe_confirm_level",
  sanitizeOutput: "noobot_sanitize_output",
  streamOutput: "noobot_stream_output",
  botScenario: "noobot_bot_scenario",
  selectedModel: "noobot_selected_model",
  selectedModelByScenario: "noobot_selected_model_by_scenario",
  selectedModelSelectionByScenario: "noobot_selected_model_selection_by_scenario_v2",
  memoryModelByScenario: "noobot_memory_model_by_scenario_v1",
  pluginPreferences: "noobot_plugin_preferences",
});

export const PLUGIN_PREFERENCES_VERSION = 2;

const LEGACY_PLUGIN_PREFERENCE_STORAGE_KEYS = Object.freeze({
  global: "noobot_plugin_model_config",
  byScenario: "noobot_plugin_model_config_by_scenario_v2",
});

function getStorage() {
  return globalThis?.localStorage;
}

export function readStorageValue(key, fallback = "") {
  try {
    const value = getStorage()?.getItem?.(key);
    return value == null ? fallback : value;
  } catch {
    return fallback;
  }
}

export function writeStorageValue(key, value) {
  try {
    getStorage()?.setItem?.(key, String(value));
    return true;
  } catch {
    return false;
  }
}

function normalizePreferenceString(value = "") {
  return text(value);
}

function normalizeScenarioPreferenceKey(value = "") {
  return normalizePreferenceString(value) || "__default__";
}

function normalizeSelectedModelByScenarioPreference(value = {}) {
  if (!isPlainObject(value)) return {};
  const nextValue = {};
  for (const [rawScenarioKey, rawModel] of Object.entries(value)) {
    const scenarioKey = normalizeScenarioPreferenceKey(rawScenarioKey);
    if (!scenarioKey) continue;
    nextValue[scenarioKey] = normalizePreferenceString(rawModel);
  }
  return nextValue;
}

function normalizeSelectedModelSelectionByScenarioPreference(value = {}) {
  if (!isPlainObject(value)) return {};
  const nextValue = {};
  for (const [rawScenarioKey, rawSelection] of Object.entries(value)) {
    const scenarioKey = normalizeScenarioPreferenceKey(rawScenarioKey);
    if (!scenarioKey) continue;
    if (typeof rawSelection === "string") continue;
    if (!isPlainObject(rawSelection)) continue;
    nextValue[scenarioKey] = {
      value: normalizePreferenceString(rawSelection.value),
      source: normalizePreferenceString(rawSelection.source) || "user",
    };
  }
  return nextValue;
}

export function normalizePluginModelConfig(value = {}) {
  const normalizeNode = (node) => {
    if (typeof node === "boolean") return node;
    if (typeof node === "string") return normalizePreferenceString(node);
    if (typeof node === "number") return Number.isFinite(node) ? node : undefined;
    if (Array.isArray(node)) {
      const nextArray = node
        .map((item) => normalizeNode(item))
        .filter((item) => {
          if (typeof item === "boolean") return true;
          if (typeof item === "number") return true;
          if (typeof item === "string") return Boolean(item);
          if (Array.isArray(item)) return item.length > 0;
          return item && typeof item === "object" && Object.keys(item).length > 0;
        });
      return nextArray.length ? nextArray : undefined;
    }
    if (!isObjectLike(node)) return undefined;
    const nextObject = {};
    for (const [rawKey, rawValue] of Object.entries(node)) {
      const key = normalizePreferenceString(rawKey);
      if (!key) continue;
      const nextValue = normalizeNode(rawValue);
      if (typeof nextValue === "boolean") {
        nextObject[key] = nextValue;
        continue;
      }
      if (typeof nextValue === "number") {
        nextObject[key] = nextValue;
        continue;
      }
      if (typeof nextValue === "string") {
        if (nextValue) nextObject[key] = nextValue;
        continue;
      }
      if (Array.isArray(nextValue)) {
        if (nextValue.length) nextObject[key] = nextValue;
        continue;
      }
      if (isObjectLike(nextValue) && Object.keys(nextValue).length) {
        nextObject[key] = nextValue;
      }
    }
    return Object.keys(nextObject).length ? nextObject : undefined;
  };
  return normalizeNode(value) || {};
}

function mergePreferenceNode(defaults, value) {
  if (!isPlainObject(defaults) || !isPlainObject(value)) {
    return typeof value === "undefined" ? defaults : value;
  }
  const merged = { ...defaults };
  for (const [key, child] of Object.entries(value)) {
    merged[key] = mergePreferenceNode(defaults[key], child);
  }
  return merged;
}

export function applyPluginPreferenceDefaults(value = {}, defaultsByPluginId = {}) {
  return normalizePluginModelConfig(
    mergePreferenceNode(
      normalizePluginModelConfig(defaultsByPluginId),
      normalizePluginModelConfig(value),
    ),
  );
}

function normalizePluginModelConfigByScenarioPreference(value = {}) {
  if (!isPlainObject(value)) return {};
  const nextValue = {};
  for (const [rawScenarioKey, rawConfig] of Object.entries(value)) {
    const scenarioKey = normalizeScenarioPreferenceKey(rawScenarioKey);
    if (!scenarioKey) continue;
    nextValue[scenarioKey] = normalizePluginModelConfig(rawConfig);
  }
  return nextValue;
}

function readJsonStorageValue(key, fallback = {}) {
  try {
    const rawValue = readStorageValue(key, "");
    if (!rawValue) return fallback;
    const parsed = JSON.parse(rawValue);
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonStorageValue(key, value = {}) {
  return writeStorageValue(key, JSON.stringify(value && typeof value === "object" ? value : {}));
}

function loadBooleanPreference(key, defaultValue = true) {
  const storedValue = readStorageValue(key, null);
  if (defaultValue) return storedValue !== "false";
  return storedValue === "true";
}

function normalizeSafeConfirmLevel(value) {
  return normalizeSecurityRiskLevel(value, SECURITY_RISK_LEVEL.LOW);
}

function persistBooleanPreference(key, value) {
  return writeStorageValue(key, Boolean(value) ? "true" : "false");
}

export function loadUiPreferences() {
  const botScenario = normalizePreferenceString(
    readStorageValue(UI_PREFERENCE_STORAGE_KEYS.botScenario, ""),
  );
  const selectedModelByScenario = loadSelectedModelByScenarioPreference();
  return {
    userId: readStorageValue(UI_PREFERENCE_STORAGE_KEYS.userId, "user-001") || "user-001",
    allowUserInteraction: loadBooleanPreference(
      UI_PREFERENCE_STORAGE_KEYS.allowUserInteraction,
      true,
    ),
    safeConfirm: loadBooleanPreference(UI_PREFERENCE_STORAGE_KEYS.safeConfirm, true),
    safeConfirmLevel: normalizeSafeConfirmLevel(
      readStorageValue(UI_PREFERENCE_STORAGE_KEYS.safeConfirmLevel, SECURITY_RISK_LEVEL.LOW),
    ),
    sanitizeOutput: loadBooleanPreference(UI_PREFERENCE_STORAGE_KEYS.sanitizeOutput, true),
    streamOutput: loadBooleanPreference(UI_PREFERENCE_STORAGE_KEYS.streamOutput, true),
    botScenario,
    selectedModel: readSelectedModelPreference(botScenario),
    selectedModelByScenario,
    memoryModel: readMemoryModelPreference(botScenario),
    pluginModelConfig: readPluginModelConfigPreference(botScenario),
  };
}

export function persistBotScenarioPreference(value = "") {
  return writeStorageValue(
    UI_PREFERENCE_STORAGE_KEYS.botScenario,
    normalizePreferenceString(value),
  );
}

function loadSelectedModelByScenarioPreference() {
  const selectedModelSelectionByScenario = loadSelectedModelSelectionByScenarioPreference();
  const selectedModelByScenario = {};
  for (const [scenarioKey, selection] of Object.entries(selectedModelSelectionByScenario)) {
    selectedModelByScenario[scenarioKey] = normalizePreferenceString(selection?.value);
  }
  return selectedModelByScenario;
}

function loadSelectedModelSelectionByScenarioPreference() {
  return normalizeSelectedModelSelectionByScenarioPreference(
    readJsonStorageValue(UI_PREFERENCE_STORAGE_KEYS.selectedModelSelectionByScenario, {}),
  );
}

export function hasStoredSelectedModelPreference(scenarioKey = "") {
  return Object.prototype.hasOwnProperty.call(
    loadSelectedModelByScenarioPreference(),
    normalizeScenarioPreferenceKey(scenarioKey),
  );
}

export function readSelectedModelPreference(scenarioKey = "") {
  const selectedModelByScenario = loadSelectedModelByScenarioPreference();
  const normalizedScenarioKey = normalizeScenarioPreferenceKey(scenarioKey);
  return Object.prototype.hasOwnProperty.call(selectedModelByScenario, normalizedScenarioKey)
    ? normalizePreferenceString(selectedModelByScenario[normalizedScenarioKey])
    : "";
}

export function persistSelectedModelPreference(value = "", scenarioKey = "") {
  const selectedModelSelectionByScenario = loadSelectedModelSelectionByScenarioPreference();
  selectedModelSelectionByScenario[normalizeScenarioPreferenceKey(scenarioKey)] = {
    value: normalizePreferenceString(value),
    source: "user",
  };
  return writeJsonStorageValue(
    UI_PREFERENCE_STORAGE_KEYS.selectedModelSelectionByScenario,
    selectedModelSelectionByScenario,
  );
}

function loadMemoryModelByScenarioPreference() {
  return normalizeSelectedModelByScenarioPreference(
    readJsonStorageValue(UI_PREFERENCE_STORAGE_KEYS.memoryModelByScenario, {}),
  );
}

export function readMemoryModelPreference(scenarioKey = "") {
  const memoryModelByScenario = loadMemoryModelByScenarioPreference();
  const normalizedScenarioKey = normalizeScenarioPreferenceKey(scenarioKey);
  return Object.prototype.hasOwnProperty.call(memoryModelByScenario, normalizedScenarioKey)
    ? normalizePreferenceString(memoryModelByScenario[normalizedScenarioKey])
    : "";
}

export function persistMemoryModelPreference(value = "", scenarioKey = "") {
  const memoryModelByScenario = loadMemoryModelByScenarioPreference();
  memoryModelByScenario[normalizeScenarioPreferenceKey(scenarioKey)] =
    normalizePreferenceString(value);
  return writeJsonStorageValue(
    UI_PREFERENCE_STORAGE_KEYS.memoryModelByScenario,
    memoryModelByScenario,
  );
}

function readPluginPreferenceRecord(key) {
  const raw = getStorage()?.getItem(key);
  if (raw == null) return undefined;
  const record = JSON.parse(raw);
  if (!isPlainObject(record)) throw new TypeError(`invalid plugin preference record: ${key}`);
  return record;
}

function rebuildPluginPreferencesFromLegacy() {
  const scenarios = readPluginPreferenceRecord(LEGACY_PLUGIN_PREFERENCE_STORAGE_KEYS.byScenario);
  const legacyGlobal = readPluginPreferenceRecord(LEGACY_PLUGIN_PREFERENCE_STORAGE_KEYS.global);
  if (!scenarios && !legacyGlobal) return undefined;
  const defaultScenarioKey = normalizeScenarioPreferenceKey("");
  return { ...(legacyGlobal && { [defaultScenarioKey]: legacyGlobal }), ...scenarios };
}

function writePluginPreferences(preferences) {
  return (
    Boolean(getStorage()) &&
    writeJsonStorageValue(UI_PREFERENCE_STORAGE_KEYS.pluginPreferences, preferences)
  );
}

function migratePluginPreferences(scenarios) {
  const modelOptions = new Map();
  const quickSettings = [];
  for (const [rawScenario, plugins] of Object.entries(scenarios)) {
    const scenario = normalizeScenarioPreferenceKey(rawScenario);
    if (!isPlainObject(plugins) || modelOptions.has(scenario)) {
      throw new TypeError(`invalid legacy plugin preference scenario: ${rawScenario}`);
    }
    const { options, selection } = migratePluginQuickSettingPreferences(
      externalFrontendPluginEntries,
      scenario,
      plugins,
    );
    modelOptions.set(scenario, normalizePluginModelConfig(options));
    if (Object.keys(selection).length) quickSettings.push([scenario, selection]);
  }
  const migrated = {
    version: PLUGIN_PREFERENCES_VERSION,
    scenarios: Object.fromEntries(modelOptions),
    ...(quickSettings.length ? { quickSettings: Object.fromEntries(quickSettings) } : {}),
  };
  if (!writePluginPreferences(migrated)) throw new Error("plugin_preferences_migration_not_saved");
  for (const key of Object.values(LEGACY_PLUGIN_PREFERENCE_STORAGE_KEYS))
    getStorage().removeItem(key);
  return migrated;
}

export function loadPluginPreferences() {
  const stored = readPluginPreferenceRecord(UI_PREFERENCE_STORAGE_KEYS.pluginPreferences);
  if (!stored) {
    const legacy = rebuildPluginPreferencesFromLegacy();
    return legacy
      ? migratePluginPreferences(legacy)
      : { version: PLUGIN_PREFERENCES_VERSION, scenarios: {} };
  }
  if (![1, PLUGIN_PREFERENCES_VERSION].includes(stored.version)) {
    throw new TypeError(`unsupported plugin preferences version: ${stored.version}`);
  }
  if (!isPlainObject(stored.scenarios) || !Object.values(stored.scenarios).every(isPlainObject)) {
    throw new TypeError("invalid plugin preference scenarios");
  }
  if (stored.version === 1) return migratePluginPreferences(stored.scenarios);
  if (
    Object.hasOwn(stored, "quickSettings") &&
    (!isPlainObject(stored.quickSettings) ||
      !Object.values(stored.quickSettings).every(isPluginQuickSettingsSelection))
  ) {
    throw new TypeError("invalid_plugin_quick_settings");
  }
  return { ...stored, scenarios: normalizePluginModelConfigByScenarioPreference(stored.scenarios) };
}

export function persistPluginQuickSettings(scenario, values) {
  if (!isPluginQuickSettingsSelection(values)) throw new TypeError("invalid_plugin_quick_settings");
  const preferences = loadPluginPreferences();
  preferences.quickSettings = {
    ...preferences.quickSettings,
    [normalizeScenarioPreferenceKey(scenario)]: values,
  };
  if (!writePluginPreferences(preferences)) throw new Error("plugin_quick_settings_not_saved");
}

export function readPluginModelConfigPreference(scenarioKey = "") {
  const { scenarios } = loadPluginPreferences();
  return normalizePluginModelConfig(scenarios[normalizeScenarioPreferenceKey(scenarioKey)]);
}

export function persistPluginModelConfigPreferenceByScenario(value = {}, scenarioKey = "") {
  const preferences = loadPluginPreferences();
  preferences.scenarios[normalizeScenarioPreferenceKey(scenarioKey)] =
    normalizePluginModelConfig(value);
  return writePluginPreferences(preferences);
}

export function normalizeAvailableBotScenarios(definitions = {}) {
  const scenarioDefinitions = definitions && typeof definitions === "object" ? definitions : {};
  return Object.keys(scenarioDefinitions)
    .map((scenarioKey) => normalizePreferenceString(scenarioKey))
    .filter(Boolean)
    .map((scenarioKey) => ({
      key: scenarioKey,
      localizations: scenarioDefinitions?.[scenarioKey]?.localizations,
      label: normalizePreferenceString(scenarioDefinitions?.[scenarioKey]?.name),
      description: normalizePreferenceString(scenarioDefinitions?.[scenarioKey]?.description),
      model: normalizePreferenceString(scenarioDefinitions?.[scenarioKey]?.model),
    }));
}

function getAvailableScenarioKeySet(availableBotScenarios = []) {
  return new Set(
    (Array.isArray(availableBotScenarios) ? availableBotScenarios : [])
      .map((scenarioItem) => normalizePreferenceString(scenarioItem?.key))
      .filter(Boolean),
  );
}

export function resolveBotScenarioWithConfig({
  configuredDefaultScenario = "",
  currentScenario = "",
  savedScenario = readStorageValue(UI_PREFERENCE_STORAGE_KEYS.botScenario, ""),
  availableBotScenarios = [],
} = {}) {
  const defaultScenario = normalizePreferenceString(configuredDefaultScenario);
  const current = normalizePreferenceString(currentScenario);
  const saved = normalizePreferenceString(savedScenario);
  const availableScenarioKeySet = getAvailableScenarioKeySet(availableBotScenarios);

  if (!availableScenarioKeySet.size) {
    return { value: current || saved || defaultScenario || "", persist: false };
  }

  if (saved && availableScenarioKeySet.has(saved)) {
    return { value: saved, persist: false };
  }

  if (current && availableScenarioKeySet.has(current)) {
    return { value: current, persist: false };
  }

  return {
    value:
      (defaultScenario && availableScenarioKeySet.has(defaultScenario) ? defaultScenario : "") ||
      "",
    persist: true,
  };
}

export function syncBotScenarioWithConfig({
  configuredDefaultScenario = "",
  availableBotScenarios = [],
  preferenceRef,
} = {}) {
  const resolved = resolveBotScenarioWithConfig({
    configuredDefaultScenario,
    currentScenario: preferenceRef?.value,
    availableBotScenarios,
  });
  if (isObjectLike(preferenceRef) && "value" in preferenceRef) {
    preferenceRef.value = resolved.value;
  }
  if (resolved.persist) persistBotScenarioPreference(resolved.value);
  return resolved;
}

function updateBooleanPreference({ preferenceRef, key, value } = {}) {
  const nextValue = Boolean(value);
  if (isObjectLike(preferenceRef) && "value" in preferenceRef) {
    preferenceRef.value = nextValue;
  }
  persistBooleanPreference(key, nextValue);
  return nextValue;
}

export function updateAllowUserInteractionPreference({ preferenceRef, value } = {}) {
  return updateBooleanPreference({
    preferenceRef,
    key: UI_PREFERENCE_STORAGE_KEYS.allowUserInteraction,
    value,
  });
}

export function updateSafeConfirmPreference({ preferenceRef, value } = {}) {
  return updateBooleanPreference({
    preferenceRef,
    key: UI_PREFERENCE_STORAGE_KEYS.safeConfirm,
    value,
  });
}

export function updateSafeConfirmLevelPreference({ preferenceRef, value } = {}) {
  const nextValue = normalizeSafeConfirmLevel(value);
  if (isObjectLike(preferenceRef) && "value" in preferenceRef) preferenceRef.value = nextValue;
  writeStorageValue(UI_PREFERENCE_STORAGE_KEYS.safeConfirmLevel, nextValue);
  return nextValue;
}

export function updateSanitizeOutputPreference({ preferenceRef, value } = {}) {
  return updateBooleanPreference({
    preferenceRef,
    key: UI_PREFERENCE_STORAGE_KEYS.sanitizeOutput,
    value,
  });
}

export function updateStreamOutputPreference({ preferenceRef, value } = {}) {
  return updateBooleanPreference({
    preferenceRef,
    key: UI_PREFERENCE_STORAGE_KEYS.streamOutput,
    value,
  });
}

export function updateBotScenarioPreference({
  preferenceRef,
  value = "",
  availableBotScenarios = [],
} = {}) {
  const nextScenario = normalizePreferenceString(value);
  const availableScenarioKeySet = getAvailableScenarioKeySet(availableBotScenarios);
  const resolvedScenario =
    nextScenario && availableScenarioKeySet.has(nextScenario) ? nextScenario : "";
  if (isObjectLike(preferenceRef) && "value" in preferenceRef) {
    preferenceRef.value = resolvedScenario;
  }
  persistBotScenarioPreference(resolvedScenario);
  return resolvedScenario;
}

export function updateSelectedModelPreference({
  preferenceRef,
  value = "",
  scenarioKey = "",
} = {}) {
  const nextModel = normalizePreferenceString(value);
  if (isObjectLike(preferenceRef) && "value" in preferenceRef) {
    preferenceRef.value = nextModel;
  }
  persistSelectedModelPreference(nextModel, scenarioKey);
  return nextModel;
}

export function updatePluginModelConfigPreference({ preferenceRef, value = {}, scenarioKey } = {}) {
  const nextConfig = normalizePluginModelConfig(value);
  if (isObjectLike(preferenceRef) && "value" in preferenceRef) {
    preferenceRef.value = nextConfig;
  }
  persistPluginModelConfigPreferenceByScenario(nextConfig, scenarioKey);
  return nextConfig;
}
