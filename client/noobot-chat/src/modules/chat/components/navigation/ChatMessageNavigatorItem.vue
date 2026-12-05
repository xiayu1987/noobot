<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { ref } from "vue";
import { useViewportDismiss } from "../../../../shared/composables/useViewportDismiss.js";
import { useLocale } from "../../../../shared/i18n/useLocale.js";

defineProps({
  id: { type: String, required: true },
  role: { type: String, required: true },
  roleLabel: { type: String, default: "" },
  preview: { type: String, required: true },
  content: { type: String, required: true },
  isCurrent: { type: Boolean, required: true },
  isMobile: { type: Boolean, required: true },
});
const emit = defineEmits(["select"]);
const { translate } = useLocale();
const detailPopover = ref(null);
useViewportDismiss(() => detailPopover.value?.hide());
</script>

<template>
  <el-anchor-link
    :href="`#${id}`"
    :data-chat-message-nav-id="id"
    :class="{ 'is-current': isCurrent }"
    @click="emit('select')"
  >
    <el-popover
      ref="detailPopover"
      trigger="hover"
      :disabled="isMobile"
      placement="left"
      :width="264"
      :show-after="220"
      :hide-after="80"
      :persistent="false"
      popper-class="chat-message-navigator-popover noobot-navigation-popover"
    >
      <template #reference>
        <span
          class="chat-message-navigator__item"
          :class="`is-${
            String(role || 'session')
              .trim()
              .toLowerCase() || 'session'
          }`"
          :aria-label="`${roleLabel || role}: ${preview || ''}`"
        >
          <span class="chat-message-navigator__content">{{ preview || roleLabel || role }}</span>
        </span>
      </template>
      <div class="chat-nav-popover noobot-navigation-popover__body">
        <ul class="chat-nav-popover__meta">
          <li>
            <span class="k">{{ translate("common.navRole") }}</span>
            <span class="v">{{ roleLabel || role }}</span>
          </li>
          <li v-if="content">
            <span class="k">{{ translate("common.navContent") }}</span>
            <span class="v">{{ content }}</span>
          </li>
        </ul>
      </div>
    </el-popover>
  </el-anchor-link>
</template>

<style scoped>
.chat-message-navigator__item {
  display: block;
  min-width: 0;
  width: 100%;
  color: var(--noobot-text-secondary);
}

.chat-message-navigator__item.is-user {
  color: var(--noobot-msg-user-text);
}

.chat-message-navigator__item.is-assistant {
  color: var(--noobot-accent);
}

.chat-message-navigator__content {
  display: block;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chat-nav-popover__meta {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--noobot-space-2xs);
}

.chat-nav-popover__meta li {
  display: flex;
  gap: var(--noobot-space-xs);
  font-size: var(--noobot-font-size-sm);
  line-height: var(--noobot-line-height-comfortable);
}

.chat-nav-popover__meta .k {
  flex: 0 0 auto;
  min-width: 40px;
  color: var(--noobot-text-secondary);
}

.chat-nav-popover__meta .v {
  flex: 1;
  min-width: 0;
  color: var(--noobot-text-strong);
  word-break: break-word;
}
</style>
