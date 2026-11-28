<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
defineProps({ title: { type: String, default: "" } });
</script>

<template>
  <section class="noobot-side-drawer__section noobot-flat-card noobot-workspace-panel">
    <header v-if="title || $slots.header" class="noobot-workspace-head">
      <slot name="header">
        <h3 class="noobot-side-drawer__section-title noobot-workspace-title">{{ title }}</h3>
      </slot>
      <slot name="actions" />
    </header>
    <div class="noobot-side-drawer__section-body noobot-workspace-body"><slot /></div>
  </section>
</template>
