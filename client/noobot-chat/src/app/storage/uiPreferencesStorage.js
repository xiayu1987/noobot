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

export const LEGACY_PLUGIN_PREFERENCE_STORAGE_KEYS = Object.freeze({
  global: "noobot_plugin_model_config",
  byScenario: "noobot_plugin_model_config_by_scenario_v2",
});

let preferenceStorage;
export function bindPreferenceStorage(storage) {
  preferenceStorage = storage;
}
export function getStorage() {
  return preferenceStorage;
}

export function readStorageValue(key, fallback = "") {
  return getStorage()?.getItem(key) ?? fallback;
}

export function writeStorageValue(key, value) {
  getStorage().setItem(key, String(value));
  return true;
}

function normalizePreferenceString(value = "") {
  return text(value);
}

export const DEFAULT_SCENARIO_PREFERENCE_KEY = "__default__";

function normalizeScenarioPreferenceKey(value = "") {
  return normalizePreferenceString(value) || DEFAULT_SCENARIO_PREFERENCE_KEY;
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

function normalizePluginPreferenceArray(node) {
  const result = [];
  node.forEach((item) => {
    const normalized = normalizePluginPreferenceNode(item);
    if (normalized !== undefined) result.push(normalized);
  });
  return result.length ? result : undefined;
}

function normalizePluginPreferenceObject(node) {
  const result = {};
  for (const [rawKey, value] of Object.entries(node)) {
    const key = normalizePreferenceString(rawKey);
    if (!key) continue;
    const normalized = normalizePluginPreferenceNode(value);
    if (normalized !== undefined) result[key] = normalized;
  }
  return Object.keys(result).length ? result : undefined;
}

function normalizePluginPreferenceNode(node) {
  if (typeof node === "boolean") return node;
  if (typeof node === "string") return normalizePreferenceString(node) || undefined;
  if (typeof node === "number") return Number.isFinite(node) ? node : undefined;
  if (Array.isArray(node)) return normalizePluginPreferenceArray(node);
  if (isObjectLike(node)) return normalizePluginPreferenceObject(node);
  return undefined;
}

export function normalizePluginModelConfig(value = {}) {
  return normalizePluginPreferenceNode(value) || {};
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

function readJsonStorageValue(key) {
  const raw = getStorage()?.getItem(key);
  if (raw == null) return {};
  const record = JSON.parse(raw);
  if (!isPlainObject(record)) throw new TypeError(`invalid preference record: ${key}`);
  return record;
}

function writeJsonStorageValue(key, value) {
  if (!isPlainObject(value)) throw new TypeError(`invalid preference record: ${key}`);
  return writeStorageValue(key, JSON.stringify(value));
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
    readJsonStorageValue(UI_PREFERENCE_STORAGE_KEYS.selectedModelSelectionByScenario),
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
    readJsonStorageValue(UI_PREFERENCE_STORAGE_KEYS.memoryModelByScenario),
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

function parsePluginPreferenceRecord(key, raw) {
  if (raw == null) return undefined;
  const record = JSON.parse(raw);
  if (!isPlainObject(record)) throw new TypeError(`invalid plugin preference record: ${key}`);
  return record;
}

export function readLegacyPluginPreferences(entries) {
  const read = (key) => parsePluginPreferenceRecord(key, entries.get(key));
  const stored = read(UI_PREFERENCE_STORAGE_KEYS.pluginPreferences);
  if (stored) {
    if (stored.version === 1) {
      validatePluginScenarios(stored.scenarios);
      return migratePluginPreferences(stored.scenarios);
    }
    return decodePluginPreferences(stored);
  }
  const scenarios = read(LEGACY_PLUGIN_PREFERENCE_STORAGE_KEYS.byScenario);
  const legacyGlobal = read(LEGACY_PLUGIN_PREFERENCE_STORAGE_KEYS.global);
  const defaultScenarioKey = normalizeScenarioPreferenceKey("");
  return migratePluginPreferences({
    ...(legacyGlobal && { [defaultScenarioKey]: legacyGlobal }),
    ...scenarios,
  });
}

function writePluginPreferences(preferences) {
  return writeJsonStorageValue(UI_PREFERENCE_STORAGE_KEYS.pluginPreferences, preferences);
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
  return {
    version: PLUGIN_PREFERENCES_VERSION,
    scenarios: Object.fromEntries(modelOptions),
    ...(quickSettings.length ? { quickSettings: Object.fromEntries(quickSettings) } : {}),
  };
}

export function loadPluginPreferences() {
  const key = UI_PREFERENCE_STORAGE_KEYS.pluginPreferences;
  const stored = parsePluginPreferenceRecord(key, getStorage()?.getItem(key));
  return stored
    ? decodePluginPreferences(stored)
    : { version: PLUGIN_PREFERENCES_VERSION, scenarios: {} };
}

function validatePluginScenarios(scenarios) {
  if (!isPlainObject(scenarios) || !Object.values(scenarios).every(isPlainObject)) {
    throw new TypeError("invalid plugin preference scenarios");
  }
}

function decodePluginPreferences(stored) {
  if (stored.version !== PLUGIN_PREFERENCES_VERSION) {
    throw new TypeError(`unsupported plugin preferences version: ${stored.version}`);
  }
  validatePluginScenarios(stored.scenarios);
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
  writePluginPreferences(preferences);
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

export function normalizeAvailableBotScenarios(definitions) {
  if (definitions == null) return [];
  if (!isPlainObject(definitions)) throw new TypeError("Invalid scenario definitions");
  return Object.entries(definitions)
    .map(([key, definition]) => ({
      key: text(key),
      localizations: definition.localizations,
      label: text(definition.name),
      description: text(definition.description),
      model: text(definition.model),
    }))
    .filter((scenario) => scenario.key);
}

function getAvailableScenarioKeySet(availableBotScenarios = []) {
  return new Set(
    (Array.isArray(availableBotScenarios) ? availableBotScenarios : [])
      .map((scenarioItem) => normalizePreferenceString(scenarioItem?.key))
      .filter(Boolean),
  );
}

export function resolveBotScenarioWithConfig({
  configuredDefaultScenario,
  currentScenario,
  savedScenario,
  availableBotScenarios,
}) {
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
    value: availableScenarioKeySet.has(defaultScenario) ? defaultScenario : "",
    persist: true,
  };
}

export function syncBotScenarioWithConfig({
  configuredDefaultScenario,
  availableBotScenarios,
  preferenceRef,
}) {
  const resolved = resolveBotScenarioWithConfig({
    configuredDefaultScenario,
    currentScenario: preferenceRef.value,
    savedScenario: readStorageValue(UI_PREFERENCE_STORAGE_KEYS.botScenario, ""),
    availableBotScenarios,
  });
  preferenceRef.value = resolved.value;
  return resolved;
}

function commitPreference(preferenceRef, key, nextValue, persist) {
  if (!isObjectLike(preferenceRef) || !("value" in preferenceRef)) {
    throw new TypeError(`invalid preference ref: ${key}`);
  }
  persist(nextValue);
  preferenceRef.value = nextValue;
  return nextValue;
}

function updateBooleanPreference(key, { preferenceRef, value }) {
  return commitPreference(preferenceRef, key, Boolean(value), (nextValue) =>
    persistBooleanPreference(key, nextValue),
  );
}

export function updateAllowUserInteractionPreference(update) {
  return updateBooleanPreference(UI_PREFERENCE_STORAGE_KEYS.allowUserInteraction, update);
}

export function updateSafeConfirmPreference(update) {
  return updateBooleanPreference(UI_PREFERENCE_STORAGE_KEYS.safeConfirm, update);
}

export function updateSafeConfirmLevelPreference({ preferenceRef, value }) {
  const key = UI_PREFERENCE_STORAGE_KEYS.safeConfirmLevel;
  return commitPreference(preferenceRef, key, normalizeSafeConfirmLevel(value), (level) =>
    writeStorageValue(key, level),
  );
}

export function updateSanitizeOutputPreference(update) {
  return updateBooleanPreference(UI_PREFERENCE_STORAGE_KEYS.sanitizeOutput, update);
}

export function updateStreamOutputPreference(update) {
  return updateBooleanPreference(UI_PREFERENCE_STORAGE_KEYS.streamOutput, update);
}

export function updateBotScenarioPreference({ preferenceRef, value, availableBotScenarios }) {
  const nextScenario = normalizePreferenceString(value);
  const availableScenarioKeySet = getAvailableScenarioKeySet(availableBotScenarios);
  const resolvedScenario =
    nextScenario && availableScenarioKeySet.has(nextScenario) ? nextScenario : "";
  return commitPreference(
    preferenceRef,
    UI_PREFERENCE_STORAGE_KEYS.botScenario,
    resolvedScenario,
    persistBotScenarioPreference,
  );
}

export function updateSelectedModelPreference({ preferenceRef, value, scenarioKey }) {
  return commitPreference(
    preferenceRef,
    UI_PREFERENCE_STORAGE_KEYS.selectedModelSelectionByScenario,
    text(value),
    (model) => persistSelectedModelPreference(model, scenarioKey),
  );
}

export function updatePluginModelConfigPreference({ preferenceRef, value, scenarioKey }) {
  return commitPreference(
    preferenceRef,
    UI_PREFERENCE_STORAGE_KEYS.pluginPreferences,
    normalizePluginModelConfig(value),
    (config) => persistPluginModelConfigPreferenceByScenario(config, scenarioKey),
  );
}
