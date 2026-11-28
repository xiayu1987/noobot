<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { nextTick, ref, watch } from "vue";
import { useLocale } from "../../../../shared/i18n/useLocale.js";
import { text } from "@noobot/shared/value";
import ChatMessageNavigatorItem from "./ChatMessageNavigatorItem.vue";

const props = defineProps({
  items: { type: Array, default: () => [] },
  currentId: { type: String, default: "" },
  isMobile: { type: Boolean, default: false },
  syncCurrentIntoView: { type: Boolean, default: true },
});

const emit = defineEmits(["select"]);
const { translate } = useLocale();
const navigatorRef = ref(null);

function syncCurrentNavigatorItemIntoView() {
  const root = navigatorRef.value?.$el;
  const currentId = text(props.currentId);
  if (!root || !currentId) return;
  const currentLink = root.querySelector?.(`[data-chat-message-nav-id="${CSS.escape(currentId)}"]`);
  currentLink?.scrollIntoView?.({
    block: "nearest",
    inline: "nearest",
  });
}

watch(
  () => [props.currentId, props.items.length, props.syncCurrentIntoView],
  () => {
    if (!props.syncCurrentIntoView) return;
    nextTick(syncCurrentNavigatorItemIntoView);
  },
  { flush: "post" },
);
</script>

<template>
  <el-anchor
    ref="navigatorRef"
    class="chat-message-navigator noobot-surface-card noobot-subtle-list"
    :class="{ 'is-empty': !items.length }"
    :container="null"
    :marker="false"
    :offset="16"
    :bound="80"
    @click.prevent
  >
    <ChatMessageNavigatorItem
      v-for="item in items"
      :key="item.id"
      :id="item.id"
      :role="item.role"
      :role-label="item.roleLabel"
      :preview="item.preview"
      :content="item.content"
      :is-current="item.id === currentId"
      :is-mobile="isMobile"
      @select="emit('select', item)"
    />
    <span v-if="!items.length" class="chat-message-navigator__empty">
      {{ translate("common.noMessages") }}
    </span>
  </el-anchor>
</template>

<style scoped>
.chat-message-navigator {
  box-sizing: border-box;
  width: 100%;
  max-height: min(70vh, 560px);
  overflow: auto;
  padding: var(--noobot-space-sm) var(--noobot-space-md);
  color: var(--noobot-text-main);
  --el-anchor-marker-bg-color: var(--noobot-accent);
  --el-anchor-bg-color: transparent;
  --el-anchor-text-color: var(--noobot-text-secondary);
}

.chat-message-navigator.is-empty {
  min-height: 42px;
}

.chat-message-navigator__empty {
  display: block;
  padding: var(--noobot-space-xs) var(--noobot-space-2xs);
  color: var(--noobot-text-secondary);
  font-size: var(--noobot-font-size-xs);
  text-align: center;
}

.chat-message-navigator.el-anchor > :deep(.el-anchor__list) {
  padding: 0;
  margin: 0;
}

:deep(.el-anchor__item) {
  position: relative;
}

:deep(.el-anchor__link) {
  position: relative;
  display: block;
  box-sizing: border-box;
  width: 100%;
  max-width: 100%;
  margin: var(--noobot-space-3xs) 0;
  padding: var(--noobot-space-xs) var(--noobot-space-lg);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--noobot-text-secondary);
  font-size: var(--noobot-font-size-sm);
  line-height: var(--noobot-line-height-balanced);
}

@media (max-width: 768px) {
  .chat-message-navigator {
    max-height: calc(100dvh - 120px);
    padding: var(--noobot-space-xs) var(--noobot-space-sm);
    border-color: color-mix(in srgb, var(--noobot-panel-border) 58%, transparent);
    background: color-mix(in srgb, var(--noobot-panel-bg) 96%, transparent);
  }

  :deep(.el-anchor__link) {
    max-width: none;
    padding: var(--noobot-space-sm) var(--noobot-space-lg);
    font-size: var(--noobot-font-size-md);
  }
}
</style>
