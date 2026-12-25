<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { WORKSPACE_SECTION } from "@noobot/workspace-protocol/sections";
import ModalDialog from "@noobot/client-shared/ui/modal-dialog";
import { useOverlayHistory } from "../../../shared/composables/useOverlayHistory.js";

const props = defineProps({
  visible: { type: Boolean, default: false },
  sections: { type: Array, default: () => [] },
  title: { type: String, default: "" },
  sectionOptions: { type: Array, default: () => [] },
  confirmLoading: { type: Boolean, default: false },
  translate: { type: Function, required: true },
});

const emit = defineEmits([
  "update:visible",
  "update:sections",
  "select-all",
  "clear-all",
  "confirm",
]);
useOverlayHistory(
  () => props.visible,
  () => emit("update:visible", false),
);
</script>

<template>
  <ModalDialog
    :model-value="visible"
    :title="title"
    compact
    @update:model-value="$emit('update:visible', $event)"
  >
    <div class="reset-dialog-tip noobot-flat-card">
      {{ translate("settings.resetDialogTip") }}
    </div>
    <div class="reset-dialog-toolbar">
      <el-button text size="small" @click="$emit('select-all')">{{
        translate("settings.selectAll")
      }}</el-button>
      <el-button text size="small" @click="$emit('clear-all')">{{
        translate("settings.clear")
      }}</el-button>
    </div>
    <el-checkbox-group
      :model-value="sections"
      class="reset-section-group"
      @update:model-value="$emit('update:sections', $event)"
    >
      <el-checkbox
        v-for="item in sectionOptions"
        :key="item.value"
        :value="item.value"
        :label="item.label"
        border
        class="reset-section-item"
      >
        {{ item.label }}
      </el-checkbox>
    </el-checkbox-group>
    <el-alert
      v-if="sections.includes(WORKSPACE_SECTION.USER_FILES)"
      type="warning"
      :closable="false"
      :title="translate('settings.userFilesResetWarning')"
    />
    <div class="reset-dialog-note">{{ translate("settings.resetDialogNote") }}</div>
    <template #footer>
      <el-button @click="$emit('update:visible', false)">{{
        translate("settings.cancel")
      }}</el-button>
      <el-button type="danger" :loading="confirmLoading" @click="$emit('confirm')">
        {{ translate("settings.confirmReset") }}
      </el-button>
    </template>
  </ModalDialog>
</template>

<style scoped>
.reset-section-group {
  margin-top: var(--noobot-space-xs);
  display: grid;
  grid-template-columns: repeat(2, minmax(120px, 1fr));
  gap: var(--noobot-space-xs) var(--noobot-space-md);
}

.reset-dialog-tip {
  font-size: var(--noobot-font-size-md);
  color: var(--noobot-text-secondary);
  line-height: var(--noobot-line-height-body);
  padding: var(--noobot-space-sm) var(--noobot-space-md);
  background: var(--noobot-panel-muted);
}

.reset-dialog-toolbar {
  margin-top: var(--noobot-space-sm);
  display: flex;
  justify-content: flex-end;
  gap: var(--noobot-space-2xs);
}

.reset-section-item {
  margin-right: 0;
}

.reset-dialog-note {
  margin-top: var(--noobot-space-sm);
  font-size: var(--noobot-font-size-sm);
  color: var(--noobot-text-secondary);
}

@media (--noobot-mobile) {
  .reset-section-group {
    grid-template-columns: 1fr;
    gap: var(--noobot-space-xs);
  }

  .reset-dialog-toolbar {
    justify-content: space-between;
  }
}
</style>
