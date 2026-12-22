<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
defineProps({
  title: { type: String, default: "" },
  scale: { type: Number, default: 1 },
  resetLabel: { type: String, required: true },
});

defineEmits(["zoom-in", "zoom-out", "zoom-reset"]);
</script>

<template>
  <div class="base-zoom-toolbar">
    <div class="base-zoom-toolbar__title">{{ title }}</div>
    <div class="base-zoom-toolbar__actions">
      <button type="button" class="base-zoom-btn" @click="$emit('zoom-out')">-</button>
      <span class="base-zoom-text">{{ Math.round(Number(scale || 1) * 100) }}%</span>
      <button type="button" class="base-zoom-btn" @click="$emit('zoom-in')">+</button>
      <button type="button" class="base-zoom-reset" @click="$emit('zoom-reset')">
        {{ resetLabel }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.base-zoom-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: var(--noobot-space-sm);
}

.base-zoom-toolbar__title {
  font-size: var(--noobot-font-size-md);
  color: var(--noobot-text-secondary);
}

.base-zoom-toolbar__actions {
  --zoom-control-size: 24px;
  display: inline-flex;
  align-items: center;
  gap: var(--noobot-space-xs);
}

.base-zoom-btn,
.base-zoom-reset {
  height: var(--zoom-control-size);
  border: 1px solid var(--noobot-btn-secondary-border);
  background: var(--noobot-btn-secondary-bg);
  border-radius: var(--noobot-btn-radius);
  cursor: pointer;
  color: var(--noobot-btn-secondary-text);
}

.base-zoom-btn {
  width: var(--zoom-control-size);
}

.base-zoom-reset {
  padding: 0 var(--noobot-space-sm);
}

.base-zoom-text {
  font-size: var(--noobot-font-size-sm);
  color: var(--noobot-text-secondary);
  min-width: 44px;
  text-align: center;
}

@media (--noobot-extra-narrow) {
  .base-zoom-toolbar {
    gap: var(--noobot-space-xs);
    margin-bottom: var(--noobot-space-xs);
  }

  .base-zoom-toolbar__title {
    display: none;
  }

  .base-zoom-toolbar__actions {
    --zoom-control-size: var(--noobot-control-height-xs);
    margin-left: auto;
    gap: var(--noobot-space-2xs);
  }

  .base-zoom-reset {
    padding: 0 var(--noobot-space-xs);
  }

  .base-zoom-text {
    min-width: 38px;
    font-size: var(--noobot-font-size-xs);
  }
}
</style>
