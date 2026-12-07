<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed } from "vue";
import { text } from "@noobot/shared/value";
import { useLocale } from "../../../../shared/i18n/useLocale.js";
import { BaseMessageErrorAlert } from "../../../../shared/public-api/ui.js";
import {
  resolveTurnTerminalNoticeLabelKey,
  TURN_RUNTIME_TERMINAL,
} from "../../runtime/run-state-machine/turnTerminal.js";

const props = defineProps({
  turnStatus: { type: Object, required: true },
});
const { translate } = useLocale();

const notice = computed(() => {
  const { status, failureMessage } = props.turnStatus;
  const labelKey = resolveTurnTerminalNoticeLabelKey(status);
  if (!labelKey) return null;
  const failed = status === TURN_RUNTIME_TERMINAL.ERROR;
  const reason = failed ? text(failureMessage) : "";
  const label = translate(labelKey);
  return {
    failed,
    message: reason
      ? `${label} — ${translate("message.turnTerminalErrorDetail", { error: reason })}`
      : label,
  };
});
</script>

<template>
  <BaseMessageErrorAlert
    v-if="notice?.failed"
    class="message-turn-terminal-notice"
    :error="notice.message"
  />
  <p v-else-if="notice" class="message-turn-terminal-notice" role="status">
    {{ notice.message }}
  </p>
</template>
