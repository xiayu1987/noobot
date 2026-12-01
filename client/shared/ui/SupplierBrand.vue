<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed } from "vue";

const props = defineProps({ supplier: { type: String, required: true } });
const initial = computed(() => Array.from(props.supplier.trim())[0]?.toLocaleUpperCase() || "");
const supplierPresentationColors = new Map([
  ["OpenAI", "hsl(150 85% 32%)"],
  ["Anthropic", "hsl(22 90% 40%)"],
  ["Google", "hsl(190 95% 30%)"],
  ["DeepSeek", "hsl(218 90% 46%)"],
  ["xAI", "hsl(44 95% 31%)"],
  ["Alibaba", "hsl(275 85% 46%)"],
  ["Zhipu", "hsl(325 85% 41%)"],
  ["Moonshot", "hsl(248 80% 54%)"],
  ["MiniMax", "hsl(355 85% 44%)"],
]);
const color = computed(() => {
  if (supplierPresentationColors.has(props.supplier)) {
    return supplierPresentationColors.get(props.supplier);
  }
  const hue = Array.from(props.supplier).reduce(
    (hash, char) => (hash * 31 + char.codePointAt(0)) % 360,
    0,
  );
  return `hsl(${hue} 85% 40%)`;
});
</script>

<template>
  <span class="supplier-brand">
    <span class="supplier-brand-mark" :style="{ '--supplier-color': color }" aria-hidden="true">
      <span class="supplier-brand-initial">{{ initial }}</span>
    </span>
    <span class="supplier-brand-name">{{ supplier }}</span>
  </span>
</template>

<style scoped>
.supplier-brand {
  display: inline-flex;
  align-items: center;
  gap: var(--noobot-space-sm);
  min-width: 0;
  color: inherit;
  font-weight: var(--noobot-font-weight-medium);
  line-height: var(--noobot-line-height-comfortable);
}
.supplier-brand-mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 32px;
  width: 32px;
  height: 32px;
  border-radius: var(--noobot-radius-circle);
  background: var(--supplier-color);
  color: var(--noobot-base-white);
  font-size: var(--noobot-font-size-md);
  font-weight: var(--noobot-font-weight-bold);
  line-height: var(--noobot-line-height-none);
}
.supplier-brand-initial {
  display: block;
  text-box: trim-both cap alphabetic;
  letter-spacing: var(--noobot-letter-spacing-none);
  text-indent: 0;
}
.supplier-brand-name {
  min-width: 0;
  overflow-wrap: anywhere;
}
</style>
