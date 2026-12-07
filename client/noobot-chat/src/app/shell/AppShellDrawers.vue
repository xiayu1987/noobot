<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { ref } from "vue";
import ChatMessageNavigator from "../../modules/chat/components/navigation/ChatMessageNavigator.vue";
import SideDrawer from "@noobot/client-shared/ui/side-drawer";

defineProps({
  drawerPanels: { type: Array, default: () => [] },
  isMobile: { type: Boolean, default: false },
  mobileChatNavigatorVisible: { type: Boolean, default: false },
  chatMessageNavItems: { type: Array, default: () => [] },
  currentMessageAnchorId: { type: String, default: "" },
  translate: { type: Function, default: (key) => key },
});

const emit = defineEmits([
  "drawer-model-update",
  "update:mobile-chat-navigator-visible",
  "mobile-chat-navigator-closed",
  "select-chat-message-nav-item",
]);

const mobileNavigatorOpened = ref(false);

function handleMobileNavigatorOpen() {
  mobileNavigatorOpened.value = true;
}

function handleMobileNavigatorClose() {
  mobileNavigatorOpened.value = false;
  emit("mobile-chat-navigator-closed");
}
</script>

<template>
  <SideDrawer
    v-for="drawer in drawerPanels"
    :key="drawer.key"
    :model-value="drawer.model.value"
    @update:model-value="emit('drawer-model-update', drawer, $event)"
    :title="drawer.title"
    destroy-on-close
  >
    <component :is="drawer.component" v-bind="drawer.props" v-on="drawer.listeners" />
  </SideDrawer>

  <SideDrawer
    v-if="isMobile"
    :model-value="mobileChatNavigatorVisible"
    @update:model-value="emit('update:mobile-chat-navigator-visible', $event)"
    :title="translate('common.chatNavigator')"
    @opened="handleMobileNavigatorOpen"
    @closed="handleMobileNavigatorClose"
    class="chat-message-nav-drawer"
  >
    <ChatMessageNavigator
      :items="chatMessageNavItems"
      :current-id="currentMessageAnchorId"
      :is-mobile="isMobile"
      :sync-current-into-view="mobileNavigatorOpened"
      @select="emit('select-chat-message-nav-item', $event)"
    />
  </SideDrawer>
</template>
