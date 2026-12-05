<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { inject } from "vue";
import SharedChatMessageItem from "./SharedChatMessageItem.vue";
import { chatMessageItemProps } from "../../model/messageItemProps.js";
import { SESSION_DISPLAY_CONTROLLER } from "../../../session/model/list/sessionDisplayController.js";

defineEmits(["open-thinking-details"]);

const props = defineProps(chatMessageItemProps);
const displayController = inject(SESSION_DISPLAY_CONTROLLER);
</script>

<template>
  <SharedChatMessageItem
    v-bind="props"
    :display-controller="displayController"
    @open-thinking-details="$emit('open-thinking-details', $event)"
  />
</template>
