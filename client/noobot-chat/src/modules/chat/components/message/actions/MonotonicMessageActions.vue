<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { nextTick, ref } from "vue";
import { ElMessage } from "element-plus";
import {
  isOverlayDismissal,
  overlayMessageBox,
} from "../../../../../shared/composables/overlayMessageBox.js";
import { useMonotonicEditAttachments } from "../../../model/message-actions/useMonotonicEditAttachments.js";
import MonotonicActionBar from "./MonotonicActionBar.vue";
import MonotonicEditCard from "./MonotonicEditCard.vue";
import { text, isObjectLike } from "@noobot/shared/value";

const props = defineProps({
  visible: { type: Boolean, default: false },
  disabled: { type: Boolean, default: false },
  messageItem: { type: Object, default: () => ({}) },
  translate: { type: Function, default: (key = "") => key },
  onCopy: { type: Function, default: null },
  onDelete: { type: Function, default: null },
  onResend: { type: Function, default: null },
});

const operating = ref(false);
const editing = ref(false);
const draftContent = ref("");
const editCardRef = ref(null);

const t = (key = "", params = {}) => props.translate(key, params);

const {
  editAttachments,
  attachmentStats,
  initEditAttachments,
  addFiles,
  removeEditAttachment,
  buildEditAttachmentPayload,
  clearEditAttachments,
} = useMonotonicEditAttachments({
  getMessageItem: () => props.messageItem,
  operating,
});

function markEditing(value) {
  editing.value = value;
  if (isObjectLike(props.messageItem)) {
    props.messageItem.__monotonicEditing = value;
  }
}

async function runAction(action) {
  if (props.disabled || operating.value || typeof action !== "function") return;
  operating.value = true;
  try {
    await action();
  } catch (error) {
    ElMessage.error(error?.message || t("message.monotonicActionFailed"));
  } finally {
    operating.value = false;
  }
}

function handleEdit() {
  if (props.disabled || operating.value || typeof props.onResend !== "function") return;
  draftContent.value = String(props.messageItem?.content || "");
  initEditAttachments();
  markEditing(true);
  nextTick(() => editCardRef.value?.focusTextarea?.());
}

function handleCancelEdit() {
  if (operating.value) return;
  markEditing(false);
  draftContent.value = "";
  clearEditAttachments();
}

async function handleSendEdited() {
  const nextContent = text(draftContent.value);
  if (!nextContent) {
    ElMessage.error(t("message.contentRequired"));
    return;
  }
  await runAction(async () => {
    const sent = await props.onResend(props.messageItem, nextContent, buildEditAttachmentPayload());
    if (sent === false) {
      ElMessage.error(t("message.monotonicActionFailed"));
      return;
    }
    markEditing(false);
    clearEditAttachments();
  });
}

async function handleDelete() {
  await runAction(async () => {
    try {
      await overlayMessageBox.confirm(
        t("message.monotonicDeleteConfirm"),
        t("message.monotonicDeleteTitle"),
        {
          type: "warning",
          confirmButtonText: t("common.confirm"),
          cancelButtonText: t("common.cancel"),
        },
      );
    } catch (error) {
      if (isOverlayDismissal(error)) return;
      throw error;
    }
    await props.onDelete(props.messageItem);
  });
}
</script>

<template>
  <div v-if="visible || onCopy" class="monotonic-message-actions" :class="{ editing }">
    <MonotonicEditCard
      v-if="editing"
      ref="editCardRef"
      v-model="draftContent"
      :disabled="disabled"
      :operating="operating"
      :edit-attachments="editAttachments"
      :attachment-stats="attachmentStats"
      :t="t"
      @send="handleSendEdited"
      @cancel="handleCancelEdit"
      @add-files="addFiles"
      @remove-attachment="removeEditAttachment"
    />

    <MonotonicActionBar
      v-else
      :disabled="disabled"
      :operating="operating"
      :show-copy="!!onCopy"
      :show-resend="visible && !!onResend"
      :show-delete="visible && !!onDelete"
      :t="t"
      @copy="onCopy?.()"
      @edit="handleEdit"
      @delete="handleDelete"
    />
  </div>
</template>

<style scoped>
.monotonic-message-actions {
  width: 100%;
  margin-top: var(--noobot-space-md);
}
</style>
