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
    <svg
      v-if="busy"
      class="noobot-loading-indicator"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      stroke-width="1.5"
      aria-hidden="true"
    >
      <circle class="noobot-loading-track" cx="8" cy="8" r="6" />
      <path d="M 8 2 A 6 6 0 0 1 13.64 10.05" stroke-linecap="round" />
    </svg>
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
  inline-size: 1em;
  block-size: 1em;
  margin-block-start: calc((1lh - 1em) / 2);
  color: var(--noobot-text-accent);
  transform-origin: center;
}

.noobot-loading-track {
  stroke-opacity: 0.22;
}

.noobot-loading-label {
  min-inline-size: 0;
  overflow-wrap: anywhere;
}

@media (prefers-reduced-motion: no-preference) {
  .noobot-loading-indicator {
    animation: noobot-loading-turn var(--noobot-duration-spin) var(--noobot-ease-linear) infinite;
  }
}

@keyframes noobot-loading-turn {
  to {
    transform: rotate(1turn);
  }
}
</style>
