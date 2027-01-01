<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
defineProps({
  label: { type: String, default: "" },
  type: { type: String, default: "button" },
  primary: Boolean,
  tall: Boolean,
});

defineEmits(["click"]);
</script>

<template>
  <button
    :type="type"
    class="base-pill-btn noobot-flat-chip"
    :class="{
      'base-pill-btn--primary': primary,
      'base-pill-btn--tall': tall,
      'noobot-flat-chip--compact': !tall,
    }"
    @click="$emit('click')"
  >
    {{ label }}
  </button>
</template>

<style scoped>
.base-pill-btn {
  appearance: none;
  -webkit-appearance: none;
  justify-content: center;
  transition: var(--noobot-btn-transition);
}

.base-pill-btn--tall {
  min-height: var(--noobot-control-height-xl);
  padding: 0 var(--noobot-space-lg);
}

.base-pill-btn:disabled {
  cursor: not-allowed;
  opacity: var(--noobot-btn-disabled-opacity);
}

.base-pill-btn:enabled {
  cursor: pointer;
}

.base-pill-btn:not(.base-pill-btn--primary):enabled:hover {
  background: var(--noobot-surface-soft-hover);
  color: var(--noobot-text-strong);
}

.base-pill-btn--primary {
  color: var(--noobot-text-accent);
  border-color: var(--noobot-accent-border);
  background: var(--noobot-accent-hover-soft);
  font-weight: var(--noobot-font-weight-semibold);
}

.base-pill-btn--primary:enabled:hover {
  border-color: var(--noobot-accent);
  background: var(--noobot-accent-soft);
}

.base-pill-btn--primary:enabled:active {
  background: var(--noobot-btn-primary-bg);
  color: var(--noobot-base-white);
}
</style>
