<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
defineOptions({ inheritAttrs: false });
defineProps({ title: { type: String, required: true }, compact: Boolean });
const open = defineModel({ type: Boolean, required: true });
const emit = defineEmits(["closed"]);
</script>

<template>
  <el-dialog
    v-model="open"
    :title="title"
    append-to-body
    class="noobot-modal-dialog"
    :class="{ 'noobot-modal-dialog--compact': compact }"
    @closed="emit('closed')"
  >
    <slot />
    <template v-if="$slots.footer" #footer><slot name="footer" /></template>
  </el-dialog>
</template>
