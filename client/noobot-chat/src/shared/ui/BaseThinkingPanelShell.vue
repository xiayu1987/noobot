<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed } from "vue";

const props = defineProps({
  modelValue: { type: [Array, String, Number], default: () => [] },
  itemName: { type: String, default: "thinking-panel" },
});

const emit = defineEmits(["update:modelValue"]);

const collapseValue = computed({
  get: () => props.modelValue,
  set: (nextValue) => emit("update:modelValue", nextValue),
});
</script>

<template>
  <el-collapse v-model="collapseValue" class="base-thinking-collapse noobot-collapse--inline">
    <el-collapse-item :name="itemName">
      <template #title>
        <slot name="title"></slot>
      </template>
      <slot></slot>
      <div v-if="$slots.footer" class="base-thinking-footer">
        <slot name="footer"></slot>
      </div>
    </el-collapse-item>
  </el-collapse>
</template>

<style scoped>
.base-thinking-collapse {
  margin-bottom: var(--noobot-space-md);
  border-radius: var(--noobot-radius-xs);
  overflow: hidden;
}

.base-thinking-footer {
  display: flex;
  justify-content: flex-end;
  margin-top: var(--noobot-space-xs);
}
</style>
