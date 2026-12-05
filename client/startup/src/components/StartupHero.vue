<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<template>
  <div class="hero">
    <el-tag class="brand-badge" effect="dark" round>Noobot Desktop</el-tag>
    <h1>{{ messages.hero.title }}</h1>
    <LoadingStatus :text="message" :busy="busy" />
  </div>
</template>

<script setup>
import LoadingStatus from "@noobot/client-shared/ui/loading-status";

defineProps({
  message: { type: String, default: "" },
  busy: { type: Boolean, required: true },
  messages: { type: Object, required: true },
});
</script>
