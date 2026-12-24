/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createPreferenceSession } from "../storage/preferenceSession.js";
import { computed, ref, watch } from "vue";
import {
  hasStoredSelectedPluginKeys,
  loadSelectedPluginKeys,
  normalizeAvailablePlugins,
  persistSelectedPlugins as persistSelectedPluginsState,
  syncSelectedPluginsWithConfig as syncSelectedPluginsWithConfigState,
} from "../state/pluginSelectionState.js";
import {
  hasStoredSelectedModelPreference,
  loadUiPreferences,
  normalizeAvailableBotScenarios,
  readPluginModelConfigPreference,
  readMemoryModelPreference,
  readSelectedModelPreference,
  syncBotScenarioWithConfig as syncBotScenarioWithConfigState,
  updateAllowUserInteractionPreference,
  updateBotScenarioPreference,
  updateSafeConfirmPreference,
  updateSafeConfirmLevelPreference,
  updateSanitizeOutputPreference,
  updatePluginModelConfigPreference,
  persistMemoryModelPreference,
  updateSelectedModelPreference,
  updateStreamOutputPreference,
  applyPluginPreferenceDefaults,
} from "../storage/uiPreferencesStorage.js";
import { resolvePluginPreferenceDefaults } from "../../plugins/plugin-preference-defaults.js";
import { isPlainObject, text } from "@noobot/shared/value";

function resolveDefaultSelectedModelFromConfig(config, scenarioKey) {
  const scenarioModel = scenarioKey ? config.definitions?.[scenarioKey]?.model : "";
  return text(scenarioModel) || text(config.defaultModelAlias);
}

function usePluginSelection(userId, currentScenarioConfig) {
  const hasStoredSelectedPlugins = ref(hasStoredSelectedPluginKeys(userId.value));
  const selectedPlugins = ref(loadSelectedPluginKeys(userId.value));
  const availablePlugins = computed(() =>
    normalizeAvailablePlugins(currentScenarioConfig.value.plugins),
  );
  const selectableKeys = computed(() => new Set(availablePlugins.value.map(({ key }) => key)));

  function syncSelectedPluginsWithConfig() {
    hasStoredSelectedPlugins.value = hasStoredSelectedPluginKeys(userId.value);
    selectedPlugins.value = loadSelectedPluginKeys(userId.value);
    syncSelectedPluginsWithConfigState({
      pluginOptions: availablePlugins.value,
      selectedPlugins,
      hasStoredSelectedPlugins,
      userId: userId.value,
    });
  }

  function onSelectedPluginsUpdate(value) {
    const keys = selectableKeys.value;
    selectedPlugins.value = value.map(text).filter((key) => keys.has(key));
    persistSelectedPluginsState({
      userId: userId.value,
      selectedPlugins,
      hasStoredSelectedPlugins,
    });
  }

  function onUserIdUpdate(value) {
    const nextUserId = text(value);
    if (nextUserId === userId.value) return;
    userId.value = nextUserId;
    hasStoredSelectedPlugins.value = false;
    selectedPlugins.value = [];
  }

  return {
    selectedPlugins,
    availablePlugins,
    syncSelectedPluginsWithConfig,
    onSelectedPluginsUpdate,
    onUserIdUpdate,
  };
}

function useExecutionPreferences(uiPreferences) {
  const allowUserInteraction = ref(uiPreferences.allowUserInteraction);
  const safeConfirm = ref(uiPreferences.safeConfirm);
  const safeConfirmLevel = ref(uiPreferences.safeConfirmLevel);
  const sanitizeOutput = ref(uiPreferences.sanitizeOutput);
  const streamOutput = ref(uiPreferences.streamOutput);
  return {
    allowUserInteraction,
    safeConfirm,
    safeConfirmLevel,
    sanitizeOutput,
    streamOutput,
    onAllowUserInteractionUpdate(value) {
      updateAllowUserInteractionPreference({ preferenceRef: allowUserInteraction, value });
    },
    onSafeConfirmUpdate(value) {
      updateSafeConfirmPreference({ preferenceRef: safeConfirm, value });
    },
    onSafeConfirmLevelUpdate(value) {
      updateSafeConfirmLevelPreference({ preferenceRef: safeConfirmLevel, value });
    },
    onSanitizeOutputUpdate(value) {
      updateSanitizeOutputPreference({ preferenceRef: sanitizeOutput, value });
    },
    onStreamOutputUpdate(value) {
      updateStreamOutputPreference({ preferenceRef: streamOutput, value });
    },
  };
}

export function useAppShellPreferences(onFailure) {
  const savedQuickSettings = ref({});
  const preferences = createPreferenceSession(hydrate, onFailure);
  const scenarioConfigRef = ref(null);
  const currentScenarioConfig = computed(() => scenarioConfigRef.value?.value || {});
  const uiPreferences = loadUiPreferences();
  const execution = useExecutionPreferences(uiPreferences);
  const pluginPreferenceDefaults = resolvePluginPreferenceDefaults();
  const userId = ref(uiPreferences.userId);
  const botScenario = ref(uiPreferences.botScenario);
  const selectedModel = ref(uiPreferences.selectedModel);
  const memoryModel = ref(uiPreferences.memoryModel);
  const pluginModelConfig = ref(
    applyPluginPreferenceDefaults(uiPreferences.pluginModelConfig, pluginPreferenceDefaults),
  );
  const frontendThresholdsEnabled = ref(false);
  const summaryPolicy = ref({});
  const { syncSelectedPluginsWithConfig, ...pluginSelection } = usePluginSelection(
    userId,
    currentScenarioConfig,
  );
  const availableBotScenarios = computed(() =>
    normalizeAvailableBotScenarios(currentScenarioConfig.value?.definitions),
  );

  const availableModelOptions = computed(() => currentScenarioConfig.value?.enabledModels || []);

  function syncBotScenarioWithConfig() {
    syncBotScenarioWithConfigState({
      configuredDefaultScenario: currentScenarioConfig.value?.default,
      availableBotScenarios: availableBotScenarios.value,
      preferenceRef: botScenario,
    });
  }

  function syncSelectedModelWithConfig() {
    const currentScenarioKey = text(botScenario.value);
    if (hasStoredSelectedModelPreference(currentScenarioKey)) {
      selectedModel.value = readSelectedModelPreference(currentScenarioKey);
      return;
    }
    selectedModel.value = resolveDefaultSelectedModelFromConfig(
      currentScenarioConfig.value,
      currentScenarioKey,
    );
  }

  function syncPluginModelConfigWithPreference() {
    const currentScenarioKey = text(botScenario.value);
    pluginModelConfig.value = applyPluginPreferenceDefaults(
      readPluginModelConfigPreference(currentScenarioKey),
      pluginPreferenceDefaults,
    );
    memoryModel.value = readMemoryModelPreference(currentScenarioKey);
  }

  function onBotScenarioUpdate(value = "") {
    updateBotScenarioPreference({
      preferenceRef: botScenario,
      value,
      availableBotScenarios: availableBotScenarios.value,
    });
  }

  function onSelectedModelUpdate(value = "") {
    updateSelectedModelPreference({
      preferenceRef: selectedModel,
      value,
      scenarioKey: botScenario.value,
    });
  }

  function onMemoryModelUpdate(value) {
    const nextModel = text(value);
    persistMemoryModelPreference(nextModel, botScenario.value);
    memoryModel.value = nextModel;
  }

  function onPluginModelConfigUpdate(value = {}) {
    updatePluginModelConfigPreference({
      preferenceRef: pluginModelConfig,
      value,
      scenarioKey: botScenario.value,
    });
  }

  function onSummaryPolicyUpdate(value = {}) {
    summaryPolicy.value = isPlainObject(value) ? { ...value } : {};
  }

  function onFrontendThresholdsEnabledUpdate(value = false) {
    frontendThresholdsEnabled.value = value === true;
  }

  function hydrate(values) {
    const restored = loadUiPreferences();
    for (const key of [
      "allowUserInteraction",
      "safeConfirm",
      "safeConfirmLevel",
      "sanitizeOutput",
      "streamOutput",
    ])
      execution[key].value = restored[key];
    savedQuickSettings.value = values.quickSettings ?? {};
    botScenario.value = restored.botScenario;
    syncBotScenarioWithConfig();
    syncSelectedPluginsWithConfig();
    syncSelectedModelWithConfig();
    syncPluginModelConfigWithPreference();
  }

  function bindScenarioConfig(nextScenarioConfig) {
    scenarioConfigRef.value = nextScenarioConfig || null;
  }

  watch(
    () => currentScenarioConfig.value,
    () => {
      syncBotScenarioWithConfig();
      syncSelectedPluginsWithConfig();
      syncSelectedModelWithConfig();
      syncPluginModelConfigWithPreference();
    },
    { deep: true, immediate: true },
  );

  watch(
    () => botScenario.value,
    () => {
      syncSelectedModelWithConfig();
      syncPluginModelConfigWithPreference();
    },
  );

  return {
    userId,
    ...execution,
    preferences,
    savedQuickSettings,
    botScenario,
    selectedModel,
    memoryModel,
    pluginModelConfig,
    frontendThresholdsEnabled,
    summaryPolicy,
    ...pluginSelection,
    availableBotScenarios,
    availableModelOptions,
    bindScenarioConfig,
    onBotScenarioUpdate,
    onSelectedModelUpdate,
    onMemoryModelUpdate,
    onPluginModelConfigUpdate,
    onFrontendThresholdsEnabledUpdate,
    onSummaryPolicyUpdate,
  };
}
