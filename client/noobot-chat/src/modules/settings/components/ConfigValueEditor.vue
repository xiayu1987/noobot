<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed, ref } from "vue";
import { useLocale } from "../../../shared/i18n/useLocale.js";
import { resolveConfigFieldLabel } from "../state/configLabels.js";

const props = defineProps({
  modelValue: { type: [Object, Array, String, Number, Boolean], default: undefined },
});
const emit = defineEmits(["update:modelValue"]);
const { translate } = useLocale();
const types = ["object", "array", "string", "number", "boolean", "null"];
const newKey = ref("");
const newType = ref("string");
const kind = computed(() => {
  if (props.modelValue === undefined) return "";
  if (props.modelValue === null) return "null";
  if (Array.isArray(props.modelValue)) return "array";
  return typeof props.modelValue;
});
const entries = computed(() =>
  kind.value === "object" || kind.value === "array" ? Object.entries(props.modelValue) : [],
);
const duplicateKey = computed(
  () => kind.value === "object" && Object.hasOwn(props.modelValue, newKey.value),
);

function emptyValue(type) {
  switch (type) {
    case "object":
      return {};
    case "array":
      return [];
    case "string":
      return "";
    case "number":
      return 0;
    case "boolean":
      return false;
    case "null":
      return null;
    default:
      throw new TypeError(`Unsupported configuration value type: ${type}`);
  }
}

function changeType(type) {
  if (type !== kind.value) emit("update:modelValue", type === "" ? undefined : emptyValue(type));
}

function updateEntry(key, value) {
  if (value === undefined) {
    removeEntry(key);
    return;
  }
  if (kind.value === "array") {
    emit(
      "update:modelValue",
      props.modelValue.map((item, index) => (String(index) === key ? value : item)),
    );
  } else {
    const next = Object.entries(props.modelValue).map(([entryKey, entryValue]) => [
      entryKey,
      entryKey === key ? value : entryValue,
    ]);
    if (!Object.hasOwn(props.modelValue, key)) next.push([key, value]);
    emit("update:modelValue", Object.fromEntries(next));
  }
}

function removeEntry(key) {
  if (kind.value === "array") {
    const next = props.modelValue.slice();
    next.splice(Number(key), 1);
    emit("update:modelValue", next);
    return;
  }
  emit(
    "update:modelValue",
    Object.fromEntries(Object.entries(props.modelValue).filter(([entryKey]) => entryKey !== key)),
  );
}

function addEntry() {
  if (kind.value === "array") {
    emit("update:modelValue", [...props.modelValue, emptyValue(newType.value)]);
  } else if (newKey.value && !duplicateKey.value) {
    updateEntry(newKey.value, emptyValue(newType.value));
    newKey.value = "";
  }
}
</script>

<template>
  <div class="config-value-editor">
    <el-select
      :model-value="kind"
      clearable
      :aria-label="translate('settings.configValueType')"
      :placeholder="translate('settings.configValueType')"
      popper-class="noobot-select-popper"
      @update:model-value="changeType"
    >
      <el-option
        v-for="type in types"
        :key="type"
        :value="type"
        :label="translate(`settings.configValueTypes.${type}`)"
      />
    </el-select>
    <el-input
      v-if="kind === 'string'"
      :model-value="modelValue"
      type="textarea"
      :autosize="{ minRows: 1, maxRows: 8 }"
      @update:model-value="emit('update:modelValue', $event)"
    />
    <el-input-number
      v-else-if="kind === 'number'"
      :model-value="modelValue"
      controls-position="right"
      @update:model-value="
        typeof $event === 'number' && Number.isFinite($event) && emit('update:modelValue', $event)
      "
    />
    <el-switch
      v-else-if="kind === 'boolean'"
      :model-value="modelValue"
      @update:model-value="emit('update:modelValue', $event)"
    />
    <template v-else-if="kind === 'object' || kind === 'array'">
      <div v-for="[key, value] in entries" :key="key" class="value-entry" :data-entry-key="key">
        <div class="value-entry-heading">
          <span>{{
            kind === "array" ? Number(key) + 1 : resolveConfigFieldLabel(translate, key)
          }}</span>
          <el-button
            size="small"
            class="noobot-action-btn noobot-flat-soft-btn"
            @click="removeEntry(key)"
            >{{ translate("settings.configRemoveEntry") }}</el-button
          >
        </div>
        <ConfigValueEditor :model-value="value" @update:model-value="updateEntry(key, $event)" />
      </div>
      <div class="value-entry-toolbar">
        <el-input
          v-if="kind === 'object'"
          v-model="newKey"
          :placeholder="translate('settings.configEntryKey')"
          @keyup.enter="addEntry"
        />
        <el-select
          v-model="newType"
          :aria-label="translate('settings.configValueType')"
          popper-class="noobot-select-popper"
        >
          <el-option
            v-for="type in types"
            :key="type"
            :value="type"
            :label="translate(`settings.configValueTypes.${type}`)"
          />
        </el-select>
        <el-button
          class="noobot-action-btn noobot-flat-soft-btn"
          :disabled="kind === 'object' && (!newKey || duplicateKey)"
          @click="addEntry"
          >{{ translate("settings.configAddEntry") }}</el-button
        >
      </div>
      <p v-if="duplicateKey" role="alert">{{ translate("settings.configDuplicateKey") }}</p>
    </template>
  </div>
</template>

<style scoped>
.config-value-editor {
  display: flex;
  flex-direction: column;
  gap: var(--noobot-space-sm);
  min-width: 0;
}
.value-entry {
  padding-left: var(--noobot-space-md);
  border-left: 1px solid var(--noobot-divider);
}
.value-entry-heading,
.value-entry-toolbar {
  display: flex;
  align-items: center;
  gap: var(--noobot-space-sm);
  margin-bottom: var(--noobot-space-xs);
}
.value-entry-heading {
  justify-content: space-between;
  overflow-wrap: anywhere;
}
.value-entry-toolbar {
  flex-wrap: wrap;
}
</style>
