<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed } from "vue";
import {
  BaseModelOptionsSection,
  BaseModelPicker,
  ComposerQuickSettingSlider,
} from "noobot-chat/plugin-api/ui";
import { useHarnessLocale } from "../i18n/index.js";
import { text } from "@noobot/shared/value";

const props = defineProps({
  modelOptions: { type: Array, default: () => [] },
  hasModelOptions: { type: Boolean, default: false },
  pluginContext: { type: Object, required: true },
});

const pluginConfig = computed(() => props.pluginContext.config.get());
function patchPluginConfig(value = {}) {
  props.pluginContext.config.patch(value);
}

const HARNESS_MODEL_STEPS = [
  { key: "planning", label: "Planning" },
  { key: "guidance", label: "Guidance" },
  { key: "acceptance", label: "Planning Acceptance" },
  { key: "default", label: "Default" },
];

const { translate } = useHarnessLocale();

function getHarnessStepModel(stepKey = "") {
  return text(pluginConfig.value?.stepModels?.[stepKey]);
}

function onHarnessStepModelChange(stepKey = "", value = "") {
  const key = text(stepKey);
  if (!key) return;
  if (isHarnessStepModelDisabled(key)) return;
  const nextValue = text(value);
  const currentConfig = pluginConfig.value;
  const currentStepModels =
    currentConfig?.stepModels && typeof currentConfig.stepModels === "object"
      ? currentConfig.stepModels
      : {};
  const nextStepModels = { ...currentStepModels };
  if (nextValue) nextStepModels[key] = nextValue;
  else delete nextStepModels[key];
  patchPluginConfig({ stepModels: nextStepModels });
}

function isHarnessCapabilityEnabled(capabilityKey = "") {
  const key = text(capabilityKey);
  if (!key) return true;
  const configuredValue = pluginConfig.value?.capabilityProfile?.[key]?.enabled;
  if (key === "planning" || key === "acceptance") return configuredValue === true;
  return configuredValue !== false;
}

function onHarnessCapabilityEnabledChange(capabilityKey = "", value = true) {
  const key = text(capabilityKey);
  if (!key) return;
  if (key === "guidance") return;
  const enabled = value !== false;
  const currentHarness = pluginConfig.value;
  const currentProfile =
    currentHarness.capabilityProfile && typeof currentHarness.capabilityProfile === "object"
      ? currentHarness.capabilityProfile
      : {};
  const nextProfile = { ...currentProfile };
  const nextCapability =
    nextProfile[key] && typeof nextProfile[key] === "object" ? { ...nextProfile[key] } : {};
  nextCapability.enabled = enabled;
  if (Object.keys(nextCapability).length) nextProfile[key] = nextCapability;
  else delete nextProfile[key];
  patchPluginConfig({ capabilityProfile: nextProfile });
}

function canToggleHarnessCapability(stepKey = "") {
  const key = text(stepKey);
  return key && key !== "default" && key !== "guidance";
}

function isHarnessStepModelDisabled(stepKey = "") {
  const key = text(stepKey);
  if (!props.hasModelOptions) return true;
  return canToggleHarnessCapability(key) && !isHarnessCapabilityEnabled(key);
}
</script>

<template>
  <BaseModelOptionsSection
    :title="translate('modelExtension.title')"
    :description="translate('modelExtension.description')"
    :empty-text="hasModelOptions ? '' : translate('modelExtension.empty')"
  >
    <div class="plugin-model-grid">
      <div
        v-for="stepItem in HARNESS_MODEL_STEPS"
        :key="stepItem.key"
        :data-harness-step="stepItem.key"
        class="plugin-model-field"
      >
        <span class="plugin-model-label">{{ stepItem.label }}</span>
        <el-radio-group
          v-if="canToggleHarnessCapability(stepItem.key)"
          :model-value="isHarnessCapabilityEnabled(stepItem.key)"
          size="small"
          class="plugin-capability-toggle"
          @update:model-value="onHarnessCapabilityEnabledChange(stepItem.key, $event)"
        >
          <el-radio-button :value="true">{{ translate("modelExtension.enabled") }}</el-radio-button>
          <el-radio-button :value="false">{{
            translate("modelExtension.disabled")
          }}</el-radio-button>
        </el-radio-group>
        <ComposerQuickSettingSlider
          v-else-if="stepItem.key === 'guidance'"
          :plugin-id="pluginContext.pluginId"
          setting-id="analysisTurns"
        />
        <BaseModelPicker
          :model-value="getHarnessStepModel(stepItem.key)"
          :options="modelOptions"
          :title="stepItem.label"
          :disabled="isHarnessStepModelDisabled(stepItem.key)"
          :placeholder="
            stepItem.key === 'acceptance' && !isHarnessCapabilityEnabled(stepItem.key)
              ? translate('modelExtension.acceptanceModelDisabled')
              : translate('modelExtension.placeholder')
          "
          @update:model-value="onHarnessStepModelChange(stepItem.key, $event)"
        />
      </div>
    </div>
  </BaseModelOptionsSection>
</template>

<style scoped>
.plugin-model-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr));
  gap: var(--noobot-space-md);
}

.plugin-capability-toggle {
  width: 100%;
  height: 28px;
  min-height: 28px;
  align-items: stretch;
  box-sizing: border-box;
}

.plugin-capability-toggle :deep(.el-radio-button) {
  flex: 1 1 0;
}

.plugin-capability-toggle :deep(.el-radio-button__inner) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 28px;
  line-height: var(--noobot-line-height-none);
  padding-top: 0;
  padding-bottom: 0;
  padding-left: var(--noobot-space-xs);
  padding-right: var(--noobot-space-xs);
  box-sizing: border-box;
  font-size: var(--noobot-font-size-xs);
  border-color: var(--noobot-panel-border);
  background: var(--noobot-control-bg);
  color: var(--noobot-text-secondary);
  box-shadow: none;
}

.plugin-capability-toggle
  :deep(.el-radio-button__original-radio:checked + .el-radio-button__inner) {
  border-color: var(--noobot-accent);
  background: var(--noobot-accent);
  color: var(--noobot-text-on-accent);
  box-shadow: none;
}

@media (max-width: 768px) {
  .plugin-model-grid {
    grid-template-columns: 1fr;
  }
}
</style>
