<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<template>
  <el-form-item class="setup-field field-full" :label="item.key">
    <el-input
      class="noobot-input--tall noobot-textarea--compact-code"
      resize="none"
      :model-value="value"
      :placeholder="item.defaultValue || ''"
      :type="
        item.modelField === 'api_key'
          ? 'password'
          : item.modelField === 'base_url'
            ? 'textarea'
            : 'text'
      "
      :autosize="item.modelField === 'base_url' ? { minRows: 1 } : false"
      :show-password="item.modelField === 'api_key'"
      autocomplete="off"
      @update:model-value="$emit('update:value', $event)"
    />
    <small>{{ item.description || fallbackDescription }}</small>
  </el-form-item>
</template>

<script setup>
defineProps({
  item: { type: Object, required: true },
  value: { type: String, default: "" },
  fallbackDescription: { type: String, default: "" },
});
defineEmits(["update:value"]);
</script>
