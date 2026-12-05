<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
defineProps({
  text: { type: String, required: true },
  busy: { type: Boolean, default: true },
});
</script>

<template>
  <span class="noobot-loading-status" role="status">
    <span v-if="busy" class="noobot-loading-indicator" aria-hidden="true" />
    <span class="noobot-loading-label">{{ text }}</span>
  </span>
</template>

<style scoped>
.noobot-loading-status {
  display: inline-flex;
  gap: var(--noobot-space-xs);
  max-inline-size: 100%;
  min-inline-size: 0;
  color: var(--noobot-text-secondary);
  font-size: var(--noobot-font-size-sm);
  line-height: var(--noobot-line-height-comfortable);
}

.noobot-loading-indicator {
  flex: none;
  box-sizing: border-box;
  inline-size: 1em;
  block-size: 1em;
  margin-block-start: 0.25em;
  border: 2px solid var(--noobot-accent-soft);
  border-block-start-color: var(--noobot-text-accent);
  border-radius: var(--noobot-radius-circle);
  animation: noobot-loading-turn var(--noobot-duration-pulse) var(--noobot-ease-linear) infinite;
}

.noobot-loading-label {
  min-inline-size: 0;
  overflow-wrap: anywhere;
}

@keyframes noobot-loading-turn {
  to {
    transform: rotate(1turn);
  }
}

@media (prefers-reduced-motion: reduce) {
  .noobot-loading-indicator {
    animation: none;
  }
}
</style>
