<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<template>
  <el-card class="log-panel noobot-card--flush" shadow="never">
    <template #header
      ><div class="log-header">
        <span>{{ messages.hero.logTitle }}</span><span class="log-dots"
          ><i></i><i></i><i></i
        ></span></div
    ></template>
    <pre
      ref="logRef"
      class="log-panel__output noobot-focus-inset"
      tabindex="0"
      role="region"
      :aria-label="messages.hero.logTitle"
      >{{ text }}</pre>
  </el-card>
</template>

<script setup>
import { nextTick, watch, ref } from "vue";

const props = defineProps({
  text: { type: String, default: "" },
  messages: { type: Object, required: true },
});
const logRef = ref(null);

watch(
  () => props.text,
  () => {
    nextTick(() => {
      if (logRef.value) logRef.value.scrollTop = logRef.value.scrollHeight;
    });
  },
);
</script>
