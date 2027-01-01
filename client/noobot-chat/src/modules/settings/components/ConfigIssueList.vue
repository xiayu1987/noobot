<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { ArrowRight } from "@element-plus/icons-vue";
import { useLocale } from "../../../shared/i18n/useLocale.js";

defineProps({ issues: { type: Array, required: true } });
const emit = defineEmits(["select"]);
const { translate } = useLocale();
</script>

<template>
  <div class="issue-list">
    <div class="issue-hint">{{ translate("configDiagnostics.correctionHint") }}</div>
    <button
      v-for="issue in issues"
      :key="issue.id"
      type="button"
      class="config-issue"
      :disabled="!issue.section"
      @click="emit('select', issue)"
    >
      <span class="issue-summary">
        <span>{{ issue.label }}</span>
        <code v-if="issue.alias" class="issue-alias">{{ issue.alias }}</code>
        <code class="issue-path">{{ issue.path }}</code>
      </span>
      <el-icon v-if="issue.section"><ArrowRight /></el-icon>
    </button>
  </div>
</template>

<style scoped>
.issue-list {
  color: var(--noobot-text-secondary);
  font-size: var(--noobot-font-size-sm);
  line-height: var(--noobot-line-height-comfortable);
  overflow-wrap: anywhere;
}

.issue-hint {
  padding: var(--noobot-space-xs) var(--noobot-space-sm);
}

.config-issue {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--noobot-space-sm);
  box-sizing: border-box;
  width: 100%;
  padding: var(--noobot-space-sm);
  border: none;
  border-top: 1px solid var(--noobot-border-weak);
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
}

.config-issue:enabled:is(:hover, :focus-visible, :active) {
  cursor: pointer;
  background: color-mix(in srgb, var(--noobot-accent) 8%, transparent);
  color: var(--noobot-text-accent);
}

.issue-summary {
  display: grid;
  min-width: 0;
  gap: var(--noobot-space-2xs);
  color: var(--noobot-text-main);
  font-size: var(--noobot-font-size-md);
}

.issue-summary code {
  font-family: var(--noobot-font-mono);
  font-size: var(--noobot-font-size-sm);
}

.issue-alias {
  justify-self: start;
  padding: 0 var(--noobot-space-xs);
  border-radius: var(--noobot-radius-xs);
  background: color-mix(in srgb, var(--noobot-status-warning) 12%, transparent);
}

.issue-path {
  color: var(--noobot-text-secondary);
}
</style>
