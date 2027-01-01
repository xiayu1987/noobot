<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed } from "vue";
import { createClientModelOptions } from "@noobot/agent-config-protocol";
import BaseModelPicker from "../../../shared/ui/BaseModelPicker.vue";
import ConfigValueEditor from "./ConfigValueEditor.vue";
import { MODEL_SAMPLING_FIELDS, MODEL_SAMPLING_FIELDS_KEY } from "@noobot/model-protocol";
import { useLocale } from "../../../shared/i18n/useLocale.js";
import { CONFIG_FORM_NODE_KIND } from "../state/configStructureContract.js";
import {
  resolveConfigConstraintText,
  resolveConfigFieldDescription,
  resolveConfigFieldLabel,
  resolveConfigNodeHint,
} from "../state/configLabels.js";
import {
  hasConfigReferenceSource,
  resolveConfigFieldOptions,
} from "../state/configReferenceOptions.js";

const props = defineProps({
  node: { type: Object, required: true },
  container: { type: [Object, Array], required: true },
  document: { type: Object, default: null },
  declarationContainer: { type: Object, default: null },
  declarations: { type: Object, default: null },
});

const { translate } = useLocale();
const KIND = CONFIG_FORM_NODE_KIND;

const value = computed(() => props.container?.[props.node.key]);
const isKind = (kind) => props.node.kind === kind;
const label = computed(() => resolveConfigFieldLabel(translate, props.node.labelKey));
const hint = computed(() => resolveConfigNodeHint(translate, props.node.key));
const description = computed(() => resolveConfigFieldDescription(translate, props.node.key));
const constraintText = computed(() => resolveConfigConstraintText(props.node));
const selectOptions = computed(() =>
  resolveConfigFieldOptions(props.node, props.container, props.document, {
    declarationContainer: props.declarationContainer,
    declarations: props.declarations,
  }),
);
const isReferenceSelect = computed(
  () =>
    props.node.kind === KIND.STRING &&
    (hasConfigReferenceSource(props.node) || Boolean(props.node.optionsField)),
);
const isOpenOptionField = computed(
  () => props.node.kind === KIND.STRING && Boolean(props.node.optionsField),
);
const modelOptions = computed(() =>
  props.node.modelReference
    ? createClientModelOptions(props.document?.providers, props.node.modelReference)
    : [],
);

function writeValue(next) {
  if (next === undefined) delete props.container[props.node.key];
  else props.container[props.node.key] = next;
}

function writeScalar(next) {
  if (next === undefined || next === null || next === "") delete props.container[props.node.key];
  else writeValue(next);
}

const isSamplingField = computed(
  () => !Array.isArray(props.container) && MODEL_SAMPLING_FIELDS.includes(String(props.node.key)),
);
const samplingSelected = computed(() => {
  const list = props.container?.[MODEL_SAMPLING_FIELDS_KEY];
  return Array.isArray(list) && list.includes(props.node.key);
});

function writeSamplingSelected(checked) {
  const current = props.container?.[MODEL_SAMPLING_FIELDS_KEY];
  const selected = new Set(Array.isArray(current) ? current : []);
  if (checked) selected.add(props.node.key);
  else selected.delete(props.node.key);
  props.container[MODEL_SAMPLING_FIELDS_KEY] = MODEL_SAMPLING_FIELDS.filter((field) =>
    selected.has(field),
  );
}

const selectionOptionSet = computed(() => new Set(selectOptions.value));
const invalidSelections = computed(() => {
  if (value.value === undefined) return [];
  const closed =
    isKind(KIND.ENUM) ||
    isKind(KIND.ENUM_LIST) ||
    hasConfigReferenceSource(props.node) ||
    (isOpenOptionField.value && selectOptions.value.length > 0);
  if (!closed) return [];
  const selected = Array.isArray(value.value) ? value.value : [value.value];
  return selected.filter((item) => !selectionOptionSet.value.has(item));
});
</script>

<template>
  <div class="config-field">
    <div class="field-label">
      <span class="field-name">{{ label }}</span>
      <span v-if="node.required" class="field-required">*</span>
      <span v-if="hint" class="field-hint">{{ hint }}</span>
    </div>
    <div v-if="description || constraintText" class="field-meta">
      <span v-if="description">{{ description }}</span>
      <span v-if="constraintText" class="field-constraint">{{ constraintText }}</span>
    </div>

    <div class="field-control">
      <el-switch
        v-if="isKind(KIND.BOOLEAN)"
        :model-value="value === true"
        @update:model-value="writeValue($event)"
      />
      <div v-else-if="isKind(KIND.INTEGER) || isKind(KIND.NUMBER)" class="field-number">
        <el-checkbox
          v-if="isSamplingField"
          :model-value="samplingSelected"
          :aria-label="translate('settings.configSamplingTransmitLabel', { field: label })"
          class="field-sampling-toggle"
          @update:model-value="writeSamplingSelected($event)"
        >
          {{ translate("settings.configSamplingTransmit") }}
        </el-checkbox>
        <el-input-number
          :model-value="typeof value === 'number' ? value : undefined"
          :min="node.minimum ?? undefined"
          :max="node.maximum ?? undefined"
          :step="isKind(KIND.INTEGER) ? 1 : 0.1"
          :precision="isKind(KIND.INTEGER) ? 0 : undefined"
          controls-position="right"
          class="field-input"
          @update:model-value="writeScalar($event)"
        />
      </div>
      <BaseModelPicker
        v-else-if="node.modelReference"
        :model-value="value ?? ''"
        :options="modelOptions"
        :allow-default="!node.nonEmpty"
        :title="label"
        @update:model-value="writeScalar($event)"
      />
      <el-select
        v-else-if="isKind(KIND.ENUM)"
        :model-value="value ?? ''"
        clearable
        filterable
        :disabled="selectOptions.length === 0 && value === undefined"
        popper-class="noobot-select-popper"
        class="field-input"
        :placeholder="translate('settings.configSelectPlaceholder')"
        @update:model-value="writeScalar($event)"
      >
        <el-option v-for="option in selectOptions" :key="option" :label="option" :value="option" />
      </el-select>
      <el-select
        v-else-if="isReferenceSelect && (!isOpenOptionField || selectOptions.length > 0)"
        :model-value="value ?? ''"
        clearable
        filterable
        popper-class="noobot-select-popper"
        class="field-input"
        :placeholder="translate('settings.configSelectPlaceholder')"
        @update:model-value="writeScalar($event)"
      >
        <el-option v-for="option in selectOptions" :key="option" :label="option" :value="option" />
      </el-select>
      <el-select
        v-else-if="isKind(KIND.ENUM_LIST)"
        :model-value="Array.isArray(value) ? value : []"
        multiple
        filterable
        clearable
        popper-class="noobot-select-popper"
        class="field-input"
        :placeholder="translate('settings.configSelectPlaceholder')"
        @update:model-value="writeValue($event)"
      >
        <el-option v-for="option in selectOptions" :key="option" :label="option" :value="option" />
      </el-select>
      <el-select
        v-else-if="isKind(KIND.STRING_LIST)"
        :model-value="Array.isArray(value) ? value : []"
        multiple
        filterable
        allow-create
        default-first-option
        collapse-tags
        collapse-tags-tooltip
        popper-class="noobot-select-popper"
        class="field-input"
        :placeholder="translate('settings.configListPlaceholder')"
        @update:model-value="writeValue($event)"
      />
      <ConfigValueEditor
        v-else-if="isKind(KIND.RAW)"
        :model-value="value"
        @update:model-value="writeValue"
      />
      <el-input
        v-else
        :model-value="typeof value === 'string' ? value : ''"
        :type="node.sensitive ? 'password' : 'text'"
        :show-password="node.sensitive === true"
        :autocomplete="node.sensitive ? 'new-password' : undefined"
        clearable
        class="field-input"
        :placeholder="translate('settings.configValuePlaceholder')"
        @update:model-value="writeScalar($event)"
      />
    </div>
    <slot>
      <p v-if="invalidSelections.length" role="alert" class="field-meta">
        {{ translate("settings.configInvalidSelection", { values: invalidSelections.join(", ") }) }}
      </p>
    </slot>
  </div>
</template>

<style scoped>
.config-field {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--noobot-space-xs);
  padding: var(--noobot-space-sm) 0;
  border-bottom: 1px solid color-mix(in srgb, var(--noobot-divider) 42%, transparent);
}

.config-field:last-child {
  border-bottom: none;
}

.field-label {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--noobot-space-2xs);
  min-width: 0;
}

.field-name {
  font-size: var(--noobot-font-size-md);
  color: var(--noobot-text-main);
}

.field-required {
  color: var(--noobot-status-error);
}

.field-hint {
  font-family: var(--noobot-font-mono);
  font-size: var(--noobot-font-size-xs);
  color: var(--noobot-text-secondary);
  word-break: break-all;
}

.field-meta {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--noobot-space-xs);
  color: var(--noobot-text-secondary);
  font-size: var(--noobot-font-size-xs);
  line-height: var(--noobot-line-height-body);
}

.field-constraint {
  white-space: nowrap;
}

.field-control {
  min-width: 0;
}

.field-input {
  width: 100%;
  max-width: none;
}

.field-number {
  display: flex;
  align-items: center;
  gap: var(--noobot-space-sm);
  min-width: 0;
}

.field-sampling-toggle {
  flex: none;
}
</style>
