<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed, inject, ref, watch } from "vue";
import { pluginRuntimeParamKey } from "@noobot/plugin-protocol";
import { useLocale } from "../../../shared/i18n/useLocale.js";
import { COMPOSER_QUICK_SETTINGS, sliderValue } from "../model/pluginQuickSettings.js";

const props = defineProps({
  pluginId: { type: String, required: true },
  settingId: { type: String, required: true },
});

const settings = inject(COMPOSER_QUICK_SETTINGS);
const { locale, translate } = useLocale();
const key = computed(() => pluginRuntimeParamKey(props.pluginId, props.settingId));
const item = computed(() => settings.read(key.value));
const draft = ref(null);
const saveFailed = ref(false);
const messages = computed(() => item.value?.messages[locale.value]);
const position = computed(() => draft.value ?? sliderValue(item.value, item.value.value));

watch([settings.scenario, key], () => {
  draft.value = null;
  saveFailed.value = false;
});

function commit(value) {
  try {
    settings.select(key.value, value);
    saveFailed.value = false;
  } catch {
    saveFailed.value = true;
  } finally {
    draft.value = null;
  }
}
</script>

<template>
  <div v-if="item">
    <div
      class="quick-setting-slider"
      @click.stop
      @mousedown.stop
      @pointerdown.stop
      @touchstart.stop
    >
      <span class="quick-setting-label" :title="messages.description">
        {{ messages.name }} <strong>{{ position }}</strong>
      </span>
      <el-slider
        :data-quick-setting="item.key"
        :aria-label="messages.name"
        :model-value="position"
        :min="item.minimum"
        :max="item.maximum"
        :step="1"
        show-stops
        size="small"
        @update:model-value="draft = $event"
        @change="commit"
      />
    </div>
    <span v-if="saveFailed" role="alert" class="quick-setting-error">
      {{ translate("composer.quickSettingSaveFailed") }}
    </span>
  </div>
</template>

<style scoped>
.quick-setting-slider {
  display: flex;
  align-items: center;
  gap: var(--noobot-space-md);
  min-height: 28px;
}

.quick-setting-label,
.quick-setting-error {
  font-size: var(--noobot-font-size-xs);
  line-height: var(--noobot-line-height-compact);
  color: var(--noobot-text-secondary);
}

.quick-setting-label {
  display: inline-flex;
  align-items: center;
  flex: 0 0 auto;
  gap: var(--noobot-space-xs);
  max-width: 42%;
  white-space: nowrap;
}

.quick-setting-label strong {
  color: var(--noobot-text-accent);
  font-size: var(--noobot-font-size-sm);
  font-weight: var(--noobot-font-weight-bold);
}

.quick-setting-slider :deep(.el-slider) {
  --el-slider-height: 4px;
  --el-slider-button-size: 13px;
  flex: 1 1 auto;
  width: auto;
  min-width: 0;
  height: 28px;
  padding-inline: var(--noobot-space-xs);
}

.quick-setting-slider :deep(.el-slider__runway) {
  margin: var(--noobot-space-md) 0;
}

.quick-setting-slider :deep(.el-slider__stop) {
  width: 3px;
  height: 3px;
}

.quick-setting-slider :deep(.el-slider__button) {
  box-shadow: none;
}

@media (max-width: 768px) {
  .quick-setting-slider {
    flex-wrap: wrap;
    gap: var(--noobot-space-xs);
  }

  .quick-setting-label {
    max-width: 100%;
    white-space: normal;
  }
}
</style>
