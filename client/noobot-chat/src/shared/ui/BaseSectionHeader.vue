<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
defineProps({
  title: { type: String, default: "" },
});
</script>

<template>
  <div class="base-section-header">
    <span class="base-section-header__title">{{ title }}</span>
    <slot name="extra"></slot>
  </div>
</template>

<style scoped>
.base-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--noobot-space-sm);
}
.base-section-header__title {
  color: var(--noobot-text-secondary);
  font-size: var(--noobot-font-size-sm);
  font-weight: var(--noobot-font-weight-semibold);
}
</style>
