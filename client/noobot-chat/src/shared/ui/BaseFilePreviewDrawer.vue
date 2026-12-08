<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import SideDrawer from "@noobot/client-shared/ui/side-drawer";
import { OVERLAY_ROUTE, useOverlayHistory } from "../composables/useOverlayHistory.js";

defineProps({ title: { type: String, required: true } });
const visible = defineModel({ type: Boolean, required: true });
useOverlayHistory(visible, () => (visible.value = false), {
  route: OVERLAY_ROUTE.FILE_PREVIEW,
});
</script>

<template>
  <SideDrawer
    v-model="visible"
    :title="title"
    content-scroll
    class="noobot-file-preview-drawer"
    destroy-on-close
  >
    <slot />
  </SideDrawer>
</template>
