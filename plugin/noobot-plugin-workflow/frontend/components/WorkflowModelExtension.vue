<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed } from "vue";
import { BaseModelOptionsSection, BaseModelPicker } from "noobot-chat/plugin-api/ui";
import { useWorkflowLocale } from "../i18n/index.js";
import { COMPOSER_MODEL_EXTENSION_PROPS } from "@noobot/plugin-protocol/frontend";
import { text } from "@noobot/shared/value";

const props = defineProps(COMPOSER_MODEL_EXTENSION_PROPS);
const pluginConfig = computed(() => props.pluginContext.config.get());

const { translate } = useWorkflowLocale();

function getWorkflowSemanticModel() {
  return text(pluginConfig.value?.semanticModel);
}

function onWorkflowSemanticModelChange(value = "") {
  const nextValue = text(value);
  props.pluginContext.config.patch({ semanticModel: nextValue });
}
</script>

<template>
  <BaseModelOptionsSection
    :title="translate('modelExtension.title')"
    :description="translate('modelExtension.description')"
    :empty-text="hasModelOptions ? '' : translate('modelExtension.empty')"
  >
    <label class="plugin-model-field workflow-model-field">
      <span class="plugin-model-label">{{ translate("modelExtension.field") }}</span>
      <BaseModelPicker
        :model-value="getWorkflowSemanticModel()"
        :options="modelOptions"
        :title="translate('modelExtension.field')"
        :disabled="!hasModelOptions"
        :placeholder="translate('modelExtension.placeholder')"
        @update:model-value="onWorkflowSemanticModelChange"
      />
    </label>
  </BaseModelOptionsSection>
</template>
