<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed } from "vue";
import LoadingStatus from "@noobot/client-shared/ui/loading-status";
import { useLocale } from "../i18n/useLocale.js";
import "../styles/components/loading.css";

const props = defineProps({
  text: { type: String, default: "" },
  overlay: { type: Boolean, default: false },
});
const { translate } = useLocale();
const label = computed(() => props.text || translate("common.loading"));
</script>

<template>
  <div class="noobot-loading-state" :class="{ 'is-overlay': overlay }">
    <LoadingStatus :text="label" />
  </div>
</template>
