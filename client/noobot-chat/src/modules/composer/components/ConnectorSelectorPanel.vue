<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed } from "vue";
import { Connection } from "@element-plus/icons-vue";
import { useLocale } from "../../../shared/i18n/useLocale.js";
import BaseDrawerSection from "../../../shared/ui/BaseDrawerSection.vue";

const props = defineProps({
  connectorPanelState: { type: Object, required: true },
});
const emit = defineEmits(["selection-change"]);
const { translate } = useLocale();

const connectedConnectors = computed(() =>
  props.connectorPanelState.connectors.filter((item) => item.status === "connected"),
);
const selectedConnectorIds = computed(() => {
  const connectedIds = new Set(connectedConnectors.value.map((item) => item.connectorId));
  return props.connectorPanelState.selectedConnectorIds.filter((id) => connectedIds.has(id));
});
</script>

<template>
  <BaseDrawerSection class="connector-selector">
    <template #header>
      <h3
        class="connector-selector-header noobot-side-drawer__section-title noobot-workspace-title"
      >
        <el-icon><Connection /></el-icon>
        <span>{{ translate("composer.connectors") }}</span>
      </h3>
    </template>
    <el-checkbox-group
      class="connector-options"
      :model-value="selectedConnectorIds"
      @update:model-value="emit('selection-change', $event)"
    >
      <el-checkbox
        v-for="connector in connectedConnectors"
        :key="connector.connectorId"
        :value="connector.connectorId"
        class="connector-option noobot-selectable-row noobot-checkbox--wrap"
      >
        <span class="connector-name">{{ connector.name }}</span>
        <span class="connector-kind">{{ connector.type }} / {{ connector.subType }}</span>
      </el-checkbox>
    </el-checkbox-group>
    <div v-if="connectorPanelState.catalogError" role="alert">
      {{ connectorPanelState.catalogError }}
    </div>
    <div v-else-if="!connectedConnectors.length" class="connector-empty">
      {{ translate("composer.noAvailableConnections") }}
    </div>
  </BaseDrawerSection>
</template>

<style scoped>
.connector-selector-header {
  display: flex;
  align-items: center;
  gap: var(--noobot-space-xs);
  font-weight: var(--noobot-font-weight-semibold);
}
.connector-options {
  display: grid;
  gap: var(--noobot-space-xs);
}
.connector-option {
  width: 100%;
  min-width: 0;
  height: auto;
  margin: 0;
  padding: var(--noobot-space-xs);
}
.connector-name {
  color: var(--noobot-text-main);
  font-weight: var(--noobot-font-weight-semibold);
}
.connector-kind {
  margin-left: var(--noobot-space-xs);
  color: var(--noobot-text-secondary);
  font-size: var(--noobot-font-size-xs);
}
.connector-empty {
  padding: var(--noobot-space-lg) var(--noobot-space-2xs) var(--noobot-space-2xs);
  color: var(--noobot-text-secondary);
  font-size: var(--noobot-font-size-sm);
}
</style>
