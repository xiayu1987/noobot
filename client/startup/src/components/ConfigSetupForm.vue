<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<template>
  <el-form
    class="setup-form noobot-form--mono-labels"
    label-position="top"
    @submit.prevent="$emit('submit')"
  >
    <p class="config-intro">
      {{ messages.config.intro }}
    </p>
    <el-tabs v-model="activeTab" class="config-category-tabs noobot-tabs noobot-tabs--wrap">
      <el-tab-pane
        :label="messages.config.builtinParams"
        name="builtin"
        class="config-category-pane"
      >
        <el-tabs v-model="builtinTab" class="noobot-tabs noobot-tabs--wrap">
          <el-tab-pane v-if="suppliers.length" :label="messages.config.modelParams" name="model">
            <section class="config-param-group">
              <div class="supplier-heading">{{ messages.config.supplier }}</div>
              <div class="supplier-options" role="group" :aria-label="messages.config.supplier">
                <button
                  v-for="name in suppliers"
                  :key="name"
                  type="button"
                  class="supplier-option"
                  :class="{ 'is-selected': supplier === name }"
                  :aria-pressed="supplier === name"
                  @click="supplier = name"
                >
                  <SupplierBrand :supplier="name" />
                </button>
              </div>
              <div class="form-grid">
                <ConfigParamField
                  v-for="item in modelParams"
                  :key="item.key"
                  :item="localizedItem(item)"
                  :value="values[item.key]"
                  :fallback-description="messages.config.valueHelp"
                  @update:value="updateValue(item.key, $event)"
                />
              </div>
            </section>
          </el-tab-pane>
          <el-tab-pane
            v-if="generalParams.length"
            :label="messages.config.otherParams"
            name="general"
          >
            <section class="config-param-group">
              <div class="form-grid">
                <ConfigParamField
                  v-for="item in generalParams"
                  :key="item.key"
                  :item="localizedItem(item)"
                  :value="values[item.key]"
                  :fallback-description="messages.config.valueHelp"
                  @update:value="updateValue(item.key, $event)"
                />
              </div>
            </section>
          </el-tab-pane>
        </el-tabs>
      </el-tab-pane>
      <el-tab-pane :label="messages.config.customParams" name="custom" class="config-category-pane">
        <div class="form-grid">
          <ConfigParamField
            v-for="item in customParams"
            :key="item.key"
            :item="localizedItem(item)"
            :value="values[item.key]"
            :fallback-description="messages.config.valueHelp"
            @update:value="updateValue(item.key, $event)"
          />
        </div>
        <p v-if="!customParams.length">{{ messages.config.noCustomParams }}</p>
      </el-tab-pane>
    </el-tabs>
    <el-alert
      v-if="error"
      class="form-error"
      :title="error"
      type="error"
      show-icon
      :closable="false"
    />
    <div class="actions">
      <el-button
        class="setup-action noobot-button--tall"
        native-type="submit"
        type="primary"
        :loading="saving"
        >{{ messages.config.save }}</el-button
      >
      <el-button
        class="setup-action noobot-button--tall"
        :loading="skipping"
        @click="$emit('skip')"
        >{{ messages.config.skip }}</el-button
      >
    </div>
  </el-form>
</template>

<script setup>
import { computed, ref, watch } from "vue";
import ConfigParamField from "./ConfigParamField.vue";
import SupplierBrand from "@noobot/client-shared/ui/supplier-brand";
import { ElTabs, ElTabPane } from "element-plus";

const props = defineProps({
  requiredParams: { type: Array, default: () => [] },
  values: { type: Object, required: true },
  error: { type: String, default: "" },
  saving: { type: Boolean, default: false },
  skipping: { type: Boolean, default: false },
  messages: { type: Object, required: true },
});
const emit = defineEmits(["submit", "skip", "update:values"]);
const activeTab = ref("builtin");
const builtinTab = ref("model");
const supplier = ref("");
const builtinModels = computed(() =>
  props.requiredParams.filter((item) => item.builtin && item.group === "model"),
);
const suppliers = computed(() => [...new Set(builtinModels.value.map((item) => item.supplier))]);
watch(
  () => props.requiredParams,
  () => {
    const selected = builtinModels.value.find(
      (item) => item.selected && item.modelField === "api_key",
    );
    supplier.value = selected ? selected.supplier : suppliers.value[0];
    builtinTab.value = suppliers.value.length ? "model" : "general";
    activeTab.value = props.requiredParams.some((item) => item.builtin) ? "builtin" : "custom";
  },
  { immediate: true },
);
const modelParams = computed(() =>
  builtinModels.value.filter((item) => item.supplier === supplier.value),
);
const generalParams = computed(() =>
  props.requiredParams.filter((item) => item.builtin && item.group === "general"),
);
const customParams = computed(() => props.requiredParams.filter((item) => !item.builtin));

function localizedItem(item) {
  return {
    ...item,
    description: item.builtin
      ? item.descriptions[props.messages.config.language]
      : item.description,
  };
}

function updateValue(key, value) {
  emit("update:values", { ...props.values, [key]: value });
}
</script>
