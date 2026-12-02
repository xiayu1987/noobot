<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
defineProps({ supplier: { type: String, required: true } });
</script>

<template>
  <span class="supplier-brand">
    <span class="supplier-brand-name">{{ supplier }}</span>
  </span>
</template>

<style scoped>
.supplier-brand {
  display: inline-flex;
  align-items: center;
  min-width: 0;
  vertical-align: middle;
  color: inherit;
  font-family: var(--noobot-font-sans);
  font-weight: var(--noobot-font-weight-medium);
  line-height: var(--noobot-line-height-comfortable);
}
.supplier-brand-name {
  min-width: 0;
  overflow-wrap: anywhere;
}
</style>
