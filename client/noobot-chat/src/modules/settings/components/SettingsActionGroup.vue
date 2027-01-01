<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed, ref } from "vue";
import { useViewportDismiss } from "../../../shared/composables/useViewportDismiss.js";
import { MoreFilled } from "@element-plus/icons-vue";

const props = defineProps({
  actions: { type: Array, required: true },
});

const emit = defineEmits(["command"]);
const actionsDropdown = ref(null);
useViewportDismiss(() => actionsDropdown.value?.handleClose());

const menuLabel = computed(() => props.actions.map((action) => action.label).join(", "));
</script>

<template>
  <div class="editor-actions">
    <div class="desktop-actions">
      <el-button
        v-for="action in actions"
        :key="action.command"
        size="small"
        :type="action.type"
        class="noobot-action-btn"
        :class="{ 'noobot-flat-soft-btn': action.type === 'default' }"
        :loading="action.loading"
        :disabled="action.disabled"
        @click="emit('command', action.command)"
      >
        {{ action.label }}
      </el-button>
    </div>
    <el-dropdown
      ref="actionsDropdown"
      class="mobile-actions"
      trigger="click"
      popper-class="noobot-dropdown-popper"
      @command="emit('command', $event)"
    >
      <el-button
        class="tail-btn noobot-action-btn noobot-tail-btn noobot-icon-button"
        :icon="MoreFilled"
        :title="menuLabel"
        :aria-label="menuLabel"
      />
      <template #dropdown>
        <el-dropdown-menu>
          <el-dropdown-item
            v-for="action in actions"
            :key="action.command"
            :command="action.command"
            :disabled="action.disabled === true || action.loading === true"
          >
            {{ action.label }}
          </el-dropdown-item>
        </el-dropdown-menu>
      </template>
    </el-dropdown>
  </div>
</template>
