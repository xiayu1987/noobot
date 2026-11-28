<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
defineProps({
  title: { type: String, required: true },
  description: { type: String, required: true },
  emptyText: { type: String, default: "" },
});
</script>

<template>
  <div class="plugin-model-card noobot-list-row">
    <div class="plugin-model-heading">
      <div class="plugin-model-title">{{ title }}</div>
      <p class="plugin-model-description">{{ description }}</p>
    </div>
    <slot />
    <span v-if="emptyText" class="plugin-empty-text">{{ emptyText }}</span>
  </div>
</template>

<style scoped>
.plugin-model-card {
  gap: var(--noobot-space-md);
  min-width: 0;
}

.plugin-model-title {
  font-size: var(--noobot-font-size-sm);
  font-weight: var(--noobot-font-weight-bold);
  color: var(--noobot-text-strong);
}

.plugin-model-description {
  margin: var(--noobot-space-3xs) 0 0;
  font-size: var(--noobot-font-size-xs);
  line-height: var(--noobot-line-height-comfortable);
  color: var(--noobot-text-secondary);
}

:deep(.plugin-model-field) {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--noobot-space-xs);
  min-width: 0;
  padding-top: var(--noobot-space-sm);
  border-top: 1px solid var(--noobot-divider);
}

:deep(.plugin-model-label) {
  font-size: var(--noobot-font-size-xs);
  font-weight: var(--noobot-font-weight-semibold);
  color: var(--noobot-text-main);
}

.plugin-empty-text {
  font-size: var(--noobot-font-size-xs);
  line-height: var(--noobot-line-height-balanced);
  color: var(--noobot-text-secondary);
}
</style>
