<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed, ref } from "vue";
import { useViewportDismiss } from "../../../shared/composables/useViewportDismiss.js";
import { Close, Paperclip } from "@element-plus/icons-vue";
import { useLocale } from "../../../shared/i18n/useLocale.js";

const props = defineProps({
  uploadFiles: { type: Array, default: () => [] },
  disabled: { type: Boolean, default: false },
});

const emit = defineEmits(["append-uploads", "clear-uploads", "remove-upload"]);

const fileInputRef = ref();
const attachmentPopover = ref(null);
useViewportDismiss(() => attachmentPopover.value?.hide());
const { translate } = useLocale();
const attachmentCount = computed(() => (props.uploadFiles || []).length);

function openFilePicker() {
  if (props.disabled) return;
  const input = fileInputRef.value;
  if (!input) return;
  input.value = "";
  input.click();
}

function onFileSelected(event) {
  const input = event?.target;
  const files = Array.from(input?.files || []).filter(Boolean);
  if (files.length) emit("append-uploads", files);
  if (input) input.value = "";
}

function clearUploadSelection() {
  if (fileInputRef.value) fileInputRef.value.value = "";
}

function onClearUploads() {
  emit("clear-uploads");
}

function onRemoveUpload(clientAttachmentId) {
  emit("remove-upload", clientAttachmentId);
}

defineExpose({
  clearUploadSelection,
});
</script>

<template>
  <div class="toolbar">
    <input
      ref="fileInputRef"
      class="native-file-input"
      type="file"
      multiple
      @change="onFileSelected"
    />
    <el-popover
      ref="attachmentPopover"
      placement="top"
      trigger="click"
      :width="320"
      :disabled="disabled"
    >
      <template #reference>
        <el-button
          class="attachment-trigger noobot-icon-button"
          :title="translate('composer.attachments')"
          :aria-label="translate('composer.attachments')"
          :disabled="disabled"
        >
          <el-icon><Paperclip /></el-icon>
        </el-button>
      </template>
      <div class="attachment-menu">
        <el-button
          size="small"
          class="poe-upload-btn noobot-action-btn noobot-flat-soft-btn"
          :disabled="disabled"
          @click="openFilePicker"
        >
          <el-icon class="btn-icon"><Paperclip /></el-icon>
          {{ translate("composer.attachments") }}
        </el-button>
        <div class="attachment-tags" v-if="attachmentCount">
          <div
            class="attachment-pill noobot-flat-chip"
            v-for="uploadFile in uploadFiles"
            :key="uploadFile.clientAttachmentId"
          >
            <span class="attachment-name" :title="uploadFile.name">{{ uploadFile.name }}</span>
            <button
              type="button"
              class="attachment-remove-btn noobot-icon-button noobot-flat-icon-btn"
              :title="translate('composer.removeAttachment', { name: uploadFile.name || '' })"
              :aria-label="translate('composer.removeAttachment', { name: uploadFile.name || '' })"
              @click.stop="onRemoveUpload(uploadFile.clientAttachmentId)"
            >
              <el-icon><Close /></el-icon>
            </button>
          </div>
          <el-button
            size="small"
            text
            class="clear-files-btn noobot-action-btn"
            @click="onClearUploads"
          >
            {{ translate("composer.clear") }}
          </el-button>
        </div>
      </div>
    </el-popover>
  </div>
</template>

<style scoped>
.toolbar {
  display: flex;
  align-items: center;
  gap: var(--noobot-space-xs);
  flex-wrap: wrap;
}

.attachment-trigger {
  width: var(--composer-icon-size);
  height: var(--composer-icon-size);
  min-width: var(--composer-icon-size);
  padding: 0;
  margin: 0;
  border: 1px solid transparent;
  background: transparent;
  color: var(--noobot-text-secondary);
}

.attachment-trigger:hover {
  background: var(--noobot-surface-soft);
  color: var(--noobot-text-main);
}

.attachment-menu {
  display: flex;
  flex-direction: column;
  gap: var(--noobot-space-md);
  min-width: 0;
}

.native-file-input {
  display: none;
}

.poe-upload-btn {
  border-radius: var(--noobot-radius-pill);
  padding: 0 var(--noobot-space-md);
  flex-shrink: 0;
  transition:
    color var(--noobot-duration-normal) var(--noobot-ease-standard),
    border-color var(--noobot-duration-normal) var(--noobot-ease-standard),
    background-color var(--noobot-duration-normal) var(--noobot-ease-standard);
}

.poe-upload-btn:hover {
  border-color: var(--noobot-panel-border);
}

.btn-icon {
  margin-right: var(--noobot-space-2xs);
}

.attachment-tags {
  display: flex;
  flex-wrap: wrap;
  gap: var(--noobot-space-xs);
  align-items: center;
  flex: 1;
  min-width: 0;
}

.attachment-pill {
  max-width: 200px;
  padding: var(--noobot-space-2xs) var(--noobot-space-xs) var(--noobot-space-2xs)
    var(--noobot-space-sm);
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  gap: var(--noobot-space-2xs);
  min-width: 0;
}

.attachment-name {
  font-size: var(--noobot-font-size-sm);
  color: var(--noobot-text-main);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  display: block;
  min-width: 0;
}

.attachment-remove-btn {
  width: 20px;
  height: 20px;
  min-width: 20px;
  padding: 0;
  border: 0;
  border-radius: var(--noobot-radius-pill);
  color: var(--noobot-text-secondary);
  background: transparent;
  cursor: pointer;
  flex: 0 0 auto;
}

.attachment-remove-btn:hover,
.attachment-remove-btn:focus-visible {
  color: var(--noobot-status-error);
  background: color-mix(in srgb, var(--noobot-status-error) 10%, transparent);
  outline: none;
}

.clear-files-btn {
  color: var(--noobot-text-secondary);
  flex-shrink: 0;
}

@media (max-width: 768px) {
  .attachment-pill {
    max-width: 140px;
  }

  .attachment-remove-btn {
    width: 24px;
    height: 24px;
    min-width: 24px;
  }
}
</style>
