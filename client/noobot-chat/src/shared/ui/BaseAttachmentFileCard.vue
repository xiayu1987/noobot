<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed } from "vue";
import { Document, Download } from "@element-plus/icons-vue";
import { resolveParsedResultRelation } from "../../infrastructure/api/attachments/attachmentAccess.js";
import { text } from "@noobot/shared/value";
import "./file-card-common.css";

const props = defineProps({
  attachmentItem: { type: Object, required: true },
  thumbnailUrl: { type: String, default: "" },
  isImageMime: { type: Function, required: true },
  canPreviewAttachment: { type: Function, required: true },
  canPreviewParsedResult: { type: Function, default: null },
  formatFileSize: { type: Function, required: true },
  translate: { type: Function, default: (key = "") => key },
  badgeMode: { type: String, default: "auto" },
  customBadgeText: { type: String, default: "" },
  customBadgeClass: { type: String, default: "" },
  nameText: { type: String, default: "" },
  titleText: { type: String, default: "" },
  sizeValue: { type: [Number, String], default: null },
  showSize: { type: Boolean, default: true },
  showPreview: { type: Boolean, default: null },
  showDownload: { type: Boolean, default: true },
  previewIcon: { type: [Object, Function], default: () => Document },
  showParsedResult: { type: Boolean, default: false },
});

const emit = defineEmits([
  "preview",
  "download",
  "preview-parsed-result",
  "download-parsed-result",
]);

const mimeType = computed(() => text(props.attachmentItem?.mimeType));
const hasThumbnail = computed(() => Boolean(text(props.thumbnailUrl)));
const isImage = computed(() => props.isImageMime(mimeType.value));
const isVideo = computed(() => mimeType.value.startsWith("video/"));
const ownerType = computed(() => text(props.attachmentItem?.owner?.type));
const resolvedName = computed(() => text(props.nameText || props.attachmentItem?.name));
const resolvedTitle = computed(() => text(props.titleText || resolvedName.value));
const resolvedSize = computed(() =>
  props.sizeValue === null ? Number(props.attachmentItem?.size || 0) : Number(props.sizeValue || 0),
);
const previewEnabled = computed(() =>
  props.showPreview === null
    ? props.canPreviewAttachment(props.attachmentItem)
    : Boolean(props.showPreview),
);
const showPluginBadge = computed(
  () =>
    props.badgeMode === "plugin" || (props.badgeMode === "auto" && ownerType.value === "plugin"),
);
const showAgentBadge = computed(() => props.badgeMode === "auto" && ownerType.value === "agent");
const showCustomBadge = computed(() => Boolean(text(props.customBadgeText)));
const parsedResultRelation = computed(() => resolveParsedResultRelation(props.attachmentItem));
const hasParsedResult = computed(
  () => props.showParsedResult && Boolean(parsedResultRelation.value),
);
const parsedResultPreviewEnabled = computed(
  () =>
    hasParsedResult.value &&
    (typeof props.canPreviewParsedResult === "function"
      ? props.canPreviewParsedResult(props.attachmentItem)
      : previewEnabled.value),
);

function emitPreview() {
  if (!previewEnabled.value) return;
  emit("preview", props.attachmentItem);
}
</script>

<template>
  <div
    class="base-file-card noobot-flat-card"
    :data-attachment-id="
      attachmentItem?.attachmentId || attachmentItem?.identity?.attachmentId || undefined
    "
    :data-attachment-source="
      attachmentItem?.attachmentSource || attachmentItem?.identity?.attachmentSource || undefined
    "
    :class="{ 'is-previewable': previewEnabled }"
    :role="previewEnabled ? 'button' : undefined"
    :tabindex="previewEnabled ? 0 : undefined"
    :title="
      previewEnabled ? translate('message.previewFile', { name: resolvedName || '' }) : undefined
    "
    @click="emitPreview"
    @keydown.enter.prevent="emitPreview"
    @keydown.space.prevent="emitPreview"
  >
    <button
      v-if="isImage && hasThumbnail"
      type="button"
      class="attachment-preview-btn"
      :title="translate('message.previewFile', { name: resolvedName || '' })"
      @click.stop="emitPreview"
    >
      <img :src="thumbnailUrl" :alt="resolvedName" class="file-thumb" />
    </button>
    <button
      v-else-if="isVideo && hasThumbnail"
      type="button"
      class="attachment-preview-btn"
      :title="translate('message.previewFile', { name: resolvedName || '' })"
      @click.stop="emitPreview"
    >
      <video class="file-thumb" :src="thumbnailUrl" muted preload="metadata" />
    </button>
    <div v-else class="file-icon">
      <button
        v-if="previewEnabled"
        type="button"
        class="attachment-preview-btn file-icon-button noobot-icon-button"
        :title="translate('message.previewFile', { name: resolvedName || '' })"
        @click.stop="emitPreview"
      >
        <el-icon class="file-type-icon"><component :is="previewIcon" /></el-icon>
      </button>
      <el-icon v-else class="file-type-icon"><Document /></el-icon>
    </div>

    <div class="file-meta">
      <div class="file-name-row">
        <div class="file-name" :title="resolvedTitle">{{ resolvedName }}</div>
        <span
          v-if="showCustomBadge"
          class="attachment-owner-badge noobot-soft-badge"
          :class="customBadgeClass"
        >
          {{ customBadgeText }}
        </span>
        <span
          v-else-if="showPluginBadge"
          class="attachment-owner-badge noobot-soft-badge is-warning"
        >
          {{ translate("message.pluginAttachment") }}
        </span>
        <span
          v-else-if="showAgentBadge"
          class="attachment-owner-badge noobot-soft-badge is-primary"
        >
          {{ translate("message.agentAttachment") }}
        </span>
      </div>
      <div v-if="showSize" class="file-size">{{ formatFileSize(resolvedSize) }}</div>

      <div v-if="hasParsedResult" class="parsed-result-row noobot-inline-pill">
        <span class="parsed-result-label">{{ translate("message.parsedResultLabel") }}</span>
        <button
          v-if="parsedResultPreviewEnabled"
          type="button"
          class="parsed-result-action noobot-flat-soft-btn"
          :title="
            translate('message.previewParsedResult', {
              name: parsedResultRelation?.name || translate('message.parsedResultDefaultName'),
            })
          "
          @click.stop="emit('preview-parsed-result', attachmentItem)"
        >
          {{ translate("message.previewParsedResultShort") }}
        </button>
        <button
          type="button"
          class="parsed-result-action noobot-flat-soft-btn"
          :title="
            translate('message.downloadParsedResult', {
              name: parsedResultRelation?.name || translate('message.parsedResultDefaultName'),
            })
          "
          @click.stop="emit('download-parsed-result', attachmentItem)"
        >
          {{ translate("message.downloadParsedResultShort") }}
        </button>
      </div>
    </div>

    <button
      v-if="showDownload"
      type="button"
      class="attachment-download-btn noobot-icon-button noobot-flat-icon-btn"
      :title="translate('message.downloadFile', { name: resolvedName || '' })"
      @click.stop="emit('download', attachmentItem)"
    >
      <el-icon><Download /></el-icon>
    </button>
  </div>
</template>

<style scoped>
.attachment-owner-badge {
  min-width: 0;
  max-width: 100%;
  min-height: 18px;
  padding: 0 var(--noobot-space-xs);
  font-size: var(--noobot-font-size-xs);
  line-height: var(--noobot-line-height-none);
  overflow-wrap: anywhere;
}
.parsed-result-row {
  box-sizing: border-box;
  flex-wrap: wrap;
  width: fit-content;
  max-width: 100%;
  margin-top: var(--noobot-space-xs);
  padding: var(--noobot-space-2xs) var(--noobot-space-xs);
}
.parsed-result-label {
  min-width: 0;
  font-size: var(--noobot-msg-meta-font-size);
  color: var(--noobot-msg-file-size);
  line-height: var(--noobot-line-height-none);
  white-space: normal;
  overflow-wrap: anywhere;
}
.parsed-result-label::after {
  content: "";
  display: inline-block;
  width: 1px;
  height: 12px;
  margin-left: var(--noobot-space-xs);
  vertical-align: -2px;
  background: color-mix(in srgb, var(--noobot-panel-border) 62%, transparent);
}
.parsed-result-action {
  flex: 0 1 auto;
  max-width: 100%;
  width: auto;
  min-width: 34px;
  min-height: 22px;
  line-height: var(--noobot-line-height-none);
  font-size: var(--noobot-msg-meta-font-size);
  padding: 0 var(--noobot-space-xs);
  border-color: transparent;
  border-radius: var(--noobot-radius-pill);
  color: var(--noobot-msg-file-name);
  white-space: normal;
  overflow-wrap: anywhere;
}
.parsed-result-action:hover {
  color: var(--noobot-text-strong);
  border-color: color-mix(in srgb, var(--noobot-panel-border) 44%, transparent);
  background: color-mix(in srgb, var(--noobot-text-accent) 10%, transparent);
}
</style>
