<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed } from "vue";
import { WarningFilled } from "@element-plus/icons-vue";
import { text } from "@noobot/shared/value";

const props = defineProps({
  error: { type: String, default: "" },
});

const normalizedError = computed(() => text(props.error));
</script>

<template>
  <div v-if="normalizedError" class="base-message-error-alert noobot-error-surface" role="alert">
    <el-icon class="base-message-error-icon" aria-hidden="true"><WarningFilled /></el-icon>
    <span class="base-message-error-text">{{ normalizedError }}</span>
  </div>
</template>

<style scoped>
.base-message-error-alert {
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: var(--noobot-space-xs);
  margin-bottom: var(--noobot-space-md);
  padding: var(--noobot-space-sm) var(--noobot-space-lg);
  font-size: var(--noobot-msg-caption-font-size);
}

.base-message-error-icon {
  flex-shrink: 0;
  font-size: var(--noobot-font-size-md);
}

.base-message-error-text {
  min-width: 0;
  overflow-wrap: anywhere;
}
</style>
