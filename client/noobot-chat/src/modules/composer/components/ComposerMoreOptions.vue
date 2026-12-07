<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed } from "vue";
import BaseModelPicker from "../../../shared/ui/BaseModelPicker.vue";
import BaseDrawerSection from "../../../shared/ui/BaseDrawerSection.vue";
import { useLocale } from "../../../shared/i18n/useLocale.js";
import ExtensionOutlet from "../../../extensions/components/ExtensionOutlet.vue";
import { normalizeClientModelOptions } from "@noobot/agent-config-protocol";
import { EXTENSION_POINTS } from "@noobot/plugin-protocol/frontend";
import { sharedComposerOptionProps } from "../model/composerOptionProps.js";
import {
  provideExtensionValues,
  resolveExtensionPoint,
} from "../../../extensions/extension-registry.js";
import { createPluginContext } from "../../../extensions/create-plugin-context.js";
import { SECURITY_RISK_LEVELS } from "@noobot/security-assessment-protocol";
import { text } from "@noobot/shared/value";

const props = defineProps({
  ...sharedComposerOptionProps,
  normalizedScenarioOptions: { type: Array, default: () => [] },
  selectedScenarioDescription: { type: String, default: "" },
  normalizedPluginOptions: { type: Array, default: () => [] },
  selectedPluginKeySet: { type: Object, default: () => new Set() },
  resolveScenarioLabel: { type: Function, required: true },
});

const emit = defineEmits([
  "update:allowUserInteraction",
  "update:safeConfirm",
  "update:safeConfirmLevel",
  "update:sanitizeOutput",
  "update:streamOutput",
  "select-scenario",
  "toggle-programming-scenario",
  "toggle-plugin",
  "update:selectedModel",
  "update:memoryModel",
  "update:pluginModelConfig",
  "update:frontendThresholdsEnabled",
  "update:summaryPolicy",
]);

const { translate } = useLocale();
const safeConfirmMarks = computed(() =>
  Object.fromEntries(
    SECURITY_RISK_LEVELS.map((level, index) => [
      index,
      translate(`composer.safeConfirmLevel.${level}`),
    ]),
  ),
);
const safeConfirmSliderValue = computed(() =>
  Math.max(0, SECURITY_RISK_LEVELS.indexOf(props.safeConfirmLevel)),
);

const selectedPluginKeys = computed(() =>
  Array.from(props.selectedPluginKeySet instanceof Set ? props.selectedPluginKeySet : [])
    .map((key) => String(key).trim())
    .filter(Boolean)
    .sort(),
);
const selectedPluginKeySetSnapshot = computed(() => new Set(selectedPluginKeys.value));

function updateSafeConfirmSlider(value) {
  emit(
    "update:safeConfirmLevel",
    SECURITY_RISK_LEVELS[Math.round(Number(value))] || SECURITY_RISK_LEVELS[0],
  );
}

const normalizedModelOptions = computed(() =>
  normalizeClientModelOptions([
    ...(Array.isArray(props.modelOptions) ? props.modelOptions : []),
    ...provideExtensionValues(EXTENSION_POINTS.COMPOSER_MODEL_OPTIONS, {
      selectedPluginKeySet: selectedPluginKeySetSnapshot.value,
    }),
  ]),
);

const hasModelOptions = computed(() => normalizedModelOptions.value.length > 0);
const modelSelectionRows = computed(() => [
  {
    key: "main",
    label: translate("composer.mainFlowModel"),
    hint: translate("composer.mainFlowModelHint"),
    modelValue: props.selectedModel,
    updateEvent: "update:selectedModel",
  },
  {
    key: "memory",
    label: translate("composer.memoryExperienceModel"),
    hint: translate("composer.memoryExperienceModelHint"),
    modelValue: props.memoryModel,
    updateEvent: "update:memoryModel",
  },
]);

function updatePluginModelConfig(nextConfig = {}) {
  emit("update:pluginModelConfig", nextConfig && typeof nextConfig === "object" ? nextConfig : {});
}

function pluginContext(pluginId = "") {
  return createPluginContext({
    pluginId,
    getConfig: () => props.pluginModelConfig,
    updateConfig: updatePluginModelConfig,
  });
}

function getSelectedModelLabel() {
  const selectedValue = text(props.selectedModel);
  if (!selectedValue) return translate("composer.modelUsingDefault");
  return selectedValue;
}

const composerModelExtensionContext = computed(() => ({
  modelOptions: normalizedModelOptions.value,
  pluginModelConfig:
    props.pluginModelConfig && typeof props.pluginModelConfig === "object"
      ? props.pluginModelConfig
      : {},
  selectedPluginKeySet: selectedPluginKeySetSnapshot.value,
  updatePluginModelConfig,
  hasModelOptions: hasModelOptions.value,
  pluginContext,
}));

const composerModelExtensionRenderers = computed(() =>
  resolveExtensionPoint(
    EXTENSION_POINTS.COMPOSER_OPTIONS_MODEL,
    composerModelExtensionContext.value,
  ),
);

const composerExtensionBaseProps = computed(() => ({
  modelOptions: normalizedModelOptions.value,
  pluginModelConfig:
    props.pluginModelConfig && typeof props.pluginModelConfig === "object"
      ? props.pluginModelConfig
      : {},
  selectedPluginKeySet: selectedPluginKeySetSnapshot.value,
  hasModelOptions: hasModelOptions.value,
  updatePluginModelConfig,
  pluginContext,
}));
</script>

<template>
  <div class="composer-options">
    <BaseDrawerSection>
      <div class="composer-toggle-panel">
        <el-switch
          :model-value="allowUserInteraction"
          inline-prompt
          :active-text="translate('composer.allowInteraction')"
          :inactive-text="translate('composer.disallowInteraction')"
          class="interaction-switch"
          @update:model-value="emit('update:allowUserInteraction', $event)"
        />
        <el-switch
          :model-value="streamOutput"
          inline-prompt
          :active-text="translate('composer.streaming')"
          :inactive-text="translate('composer.nonStreaming')"
          class="interaction-switch"
          @update:model-value="emit('update:streamOutput', $event)"
        />
        <el-switch
          :model-value="sanitizeOutput"
          inline-prompt
          :active-text="translate('composer.sanitizeOutput')"
          :inactive-text="translate('composer.unsanitizedOutput')"
          class="interaction-switch"
          @update:model-value="emit('update:sanitizeOutput', $event)"
        />
        <el-switch
          :model-value="safeConfirm"
          inline-prompt
          :active-text="translate('composer.safeConfirm')"
          :inactive-text="translate('composer.notSafeConfirm')"
          class="interaction-switch"
          @update:model-value="emit('update:safeConfirm', $event)"
        />
        <div v-if="safeConfirm" class="safe-confirm-level">
          <span class="safe-confirm-level-label">{{
            translate("composer.safeConfirmLevelLabel")
          }}</span>
          <el-slider
            class="safe-confirm-level-slider"
            :model-value="safeConfirmSliderValue"
            :min="0"
            :max="3"
            :step="1"
            :marks="safeConfirmMarks"
            :show-tooltip="false"
            @update:model-value="updateSafeConfirmSlider"
          />
        </div>
      </div>
    </BaseDrawerSection>

    <BaseDrawerSection class="scenario-selector" :title="translate('composer.botScenario')">
      <div
        v-if="normalizedScenarioOptions.length"
        class="option-button-group scenario-button-group"
      >
        <el-button
          v-for="scenarioItem in normalizedScenarioOptions"
          :key="scenarioItem.key"
          :data-scenario-key="scenarioItem.key"
          size="small"
          class="composer-option-button scenario-option-button noobot-pill-option"
          :type="String(botScenario || '').trim() === scenarioItem.key ? 'primary' : 'default'"
          :title="scenarioItem.description || resolveScenarioLabel(scenarioItem)"
          @click="emit('select-scenario', scenarioItem.key)"
        >
          {{ resolveScenarioLabel(scenarioItem) }}
        </el-button>
      </div>
      <el-button
        v-else
        size="small"
        class="composer-option-button scenario-option-button noobot-pill-option"
        :type="
          String(botScenario || '')
            .trim()
            .toLowerCase() === 'programming'
            ? 'primary'
            : 'default'
        "
        @click="emit('toggle-programming-scenario')"
      >
        {{ translate("composer.scenarioProgramming") }}
      </el-button>
      <p v-if="selectedScenarioDescription" class="scenario-description">
        {{ selectedScenarioDescription }}
      </p>
    </BaseDrawerSection>

    <BaseDrawerSection class="plugin-selector" :title="translate('composer.availablePlugins')">
      <div v-if="normalizedPluginOptions.length" class="option-button-group plugin-button-group">
        <el-button
          v-for="pluginItem in normalizedPluginOptions"
          :key="pluginItem.key"
          size="small"
          class="composer-option-button plugin-option-button noobot-pill-option"
          :type="selectedPluginKeySet.has(pluginItem.key) ? 'primary' : 'default'"
          :disabled="pluginItem.enabled === false"
          :title="pluginItem.description || pluginItem.key"
          @click="emit('toggle-plugin', pluginItem.key)"
        >
          {{ pluginItem.key }}
        </el-button>
      </div>
      <span v-else class="plugin-empty-text">{{ translate("composer.noAvailablePlugins") }}</span>
    </BaseDrawerSection>

    <BaseDrawerSection class="model-config-panel" :title="translate('composer.modelSelection')">
      <template #actions>
        <el-tag size="small" effect="plain" class="model-status-tag">
          {{ getSelectedModelLabel() }}
        </el-tag>
      </template>
      <p class="model-config-description">{{ translate("composer.modelSelectionDescription") }}</p>
      <div v-for="row in modelSelectionRows" :key="row.key" class="model-select-card">
        <div class="model-field-copy">
          <span class="model-field-label">{{ row.label }}</span>
          <span class="model-field-hint">{{ row.hint }}</span>
        </div>
        <BaseModelPicker
          :model-value="row.modelValue"
          :options="normalizedModelOptions"
          :title="row.label"
          :disabled="!hasModelOptions"
          :placeholder="translate('composer.useDefaultModel')"
          @update:model-value="emit(row.updateEvent, String($event || '').trim())"
        />
        <span v-if="row.key === 'main' && !hasModelOptions" class="plugin-empty-text">
          {{ translate("composer.noAvailableModels") }}
        </span>
      </div>

      <div class="plugin-model-extension">
        <div class="plugin-extension-heading">
          <h4 class="noobot-side-drawer__section-title">
            {{ translate("composer.pluginModelExtensions") }}
          </h4>
          <p class="model-config-description">
            {{ translate("composer.pluginModelExtensionsDescription") }}
          </p>
        </div>
        <ExtensionOutlet
          :point="EXTENSION_POINTS.COMPOSER_OPTIONS_MODEL"
          :context="composerModelExtensionContext"
          :extra-props="composerExtensionBaseProps"
        />
        <span v-if="!composerModelExtensionRenderers.length" class="plugin-empty-text">
          {{ translate("composer.noPluginModelExtensions") }}
        </span>
      </div>
    </BaseDrawerSection>
  </div>
</template>

<style scoped>
.composer-options {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--noobot-space-md);
}

.interaction-switch {
  --el-switch-on-color: var(--noobot-accent);
  --el-switch-off-color: var(--noobot-status-idle);
}

.composer-toggle-panel {
  display: inline-flex;
  flex-direction: row;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--noobot-space-sm);
  min-width: 0;
}

.safe-confirm-level {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  column-gap: var(--noobot-space-2xl);
  flex: 1 0 100%;
  width: 100%;
  box-sizing: border-box;
  padding: var(--noobot-space-xs) var(--noobot-space-sm) var(--noobot-space-lg);
  border-top: 1px solid color-mix(in srgb, var(--noobot-panel-border) 55%, transparent);
}

.safe-confirm-level-label {
  color: var(--noobot-text-secondary);
  font-size: var(--noobot-font-size-xs);
  font-weight: var(--noobot-font-weight-semibold);
  line-height: var(--noobot-line-height-comfortable);
  white-space: nowrap;
}

.safe-confirm-level-slider {
  height: auto;
  min-width: 0;
  padding: 0 var(--noobot-space-xs);
}

.safe-confirm-level-slider :deep(.el-slider__runway) {
  height: 4px;
  margin: var(--noobot-space-lg) 0 var(--noobot-space-3xl);
}

.safe-confirm-level-slider :deep(.el-slider__bar) {
  height: 4px;
}

.safe-confirm-level-slider :deep(.el-slider__button-wrapper) {
  top: -16px;
}

.safe-confirm-level-slider :deep(.el-slider__button) {
  width: 14px;
  height: 14px;
  border-width: 2px;
}

.safe-confirm-level-slider :deep(.el-slider__marks-text) {
  top: 100%;
  margin-top: var(--noobot-space-xl);
  color: var(--noobot-text-secondary);
  font-size: var(--noobot-font-size-xs);
  font-weight: var(--noobot-font-weight-medium);
  line-height: var(--noobot-line-height-compact);
  white-space: nowrap;
}

@media (--noobot-narrow) {
  .safe-confirm-level {
    grid-template-columns: 1fr;
    row-gap: var(--noobot-space-3xs);
    padding-inline: var(--noobot-space-2xs);
  }

  .safe-confirm-level-slider {
    padding-inline: var(--noobot-space-lg);
  }
}

.option-button-group {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--noobot-space-xs);
  min-width: 0;
  max-width: 100%;
}

.composer-option-button {
  max-width: 100%;
  min-width: 0;
  height: auto;
  white-space: normal;
  overflow-wrap: anywhere;
}

.composer-option-button :deep(span) {
  min-width: 0;
  overflow-wrap: anywhere;
}

.plugin-empty-text {
  font-size: var(--noobot-font-size-sm);
  color: var(--noobot-text-secondary);
}

.plugin-extension-heading {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--noobot-space-xs);
  min-width: 0;
}

.model-config-description,
.model-field-hint {
  margin: var(--noobot-space-2xs) 0 0;
  font-size: var(--noobot-font-size-sm);
  line-height: var(--noobot-line-height-comfortable);
  color: var(--noobot-text-secondary);
}

.model-status-tag {
  max-width: min(220px, 45%);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--noobot-text-accent);
  border-color: color-mix(in srgb, var(--noobot-accent) 42%, var(--noobot-panel-border));
  background: color-mix(in srgb, var(--noobot-accent) 9%, var(--noobot-panel-bg));
}

.model-status-tag :deep(.el-tag__content) {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.model-select-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  align-items: center;
  gap: var(--noobot-space-md);
  width: 100%;
  min-width: 0;
  padding-block: var(--noobot-space-sm);
  border-bottom: 1px solid var(--noobot-divider);
}

.model-field-copy {
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow-wrap: anywhere;
}

.model-field-label {
  font-size: var(--noobot-font-size-md);
  font-weight: var(--noobot-font-weight-semibold);
  color: var(--noobot-text-main);
}

.plugin-model-extension {
  display: flex;
  flex-direction: column;
  gap: var(--noobot-space-sm);
  min-width: 0;
  padding-top: var(--noobot-space-3xs);
}

.scenario-description {
  margin: 0;
  width: 100%;
  font-size: var(--noobot-font-size-sm);
  color: var(--noobot-text-secondary);
}

@media (--noobot-mobile) {
  .composer-options,
  .composer-toggle-panel,
  .model-select-card,
  .plugin-extension-heading {
    width: 100%;
    align-items: flex-start;
  }

  .model-select-card,
  .plugin-extension-heading {
    display: flex;
    flex-direction: column;
  }

  .model-status-tag {
    max-width: 100%;
    min-height: var(--noobot-control-icon-size-sm);
  }

  .model-field-copy {
    width: 100%;
    min-width: 0;
    flex-basis: auto;
  }

  .composer-toggle-panel {
    gap: var(--noobot-space-xs);
  }

  .option-button-group {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(92px, 1fr));
    width: 100%;
    gap: var(--noobot-space-xs);
  }

  .composer-option-button {
    width: 100%;
    min-height: var(--noobot-control-icon-size);
    padding: var(--noobot-space-2xs) var(--noobot-space-xs);
    justify-content: center;
  }
}

@media (--noobot-extra-narrow) {
  .model-select-card {
    display: flex;
    padding-block: var(--noobot-space-sm);
  }

  .model-config-description,
  .model-field-hint,
  .scenario-description {
    font-size: var(--noobot-font-size-sm);
    line-height: var(--noobot-line-height-comfortable);
  }
}
</style>
