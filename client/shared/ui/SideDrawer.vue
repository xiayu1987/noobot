<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
defineOptions({ inheritAttrs: false });
defineProps({
  title: { type: String, required: true },
  compact: Boolean,
  contentScroll: Boolean,
  destroyOnClose: Boolean,
});
const open = defineModel({ type: Boolean, required: true });
const emit = defineEmits(["opened", "closed"]);
function requestClose() {
  open.value = false;
}
</script>

<template>
  <el-drawer
    :model-value="open"
    :before-close="requestClose"
    :title="title"
    append-to-body
    modal-class="noobot-side-drawer-overlay"
    :destroy-on-close="destroyOnClose"
    class="noobot-side-drawer"
    :class="[
      $attrs.class,
      {
        'noobot-side-drawer--compact': compact,
        'noobot-side-drawer--content-scroll': contentScroll,
      },
    ]"
    :data-testid="$attrs['data-testid']"
    direction="rtl"
    size="var(--noobot-side-drawer-width)"
    @opened="emit('opened')"
    @closed="emit('closed')"
  >
    <slot />
    <template v-if="$slots.footer" #footer><slot name="footer" /></template>
  </el-drawer>
</template>
