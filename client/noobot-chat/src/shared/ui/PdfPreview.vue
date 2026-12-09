<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { onBeforeUnmount, onMounted, ref } from "vue";
import { ArrowLeft, ArrowRight } from "@element-plus/icons-vue";
import { ElButton } from "element-plus";
import { useLocale } from "../i18n/useLocale.js";
import {
  PDF_PREVIEW_ASSET_DIRECTORY,
  PDF_PREVIEW_ASSET_SUBDIRECTORIES,
} from "../utils/pdf-preview-assets.js";
import BaseLoadingState from "./BaseLoadingState.vue";

const props = defineProps({
  url: { type: String, required: true },
  name: { type: String, required: true },
});
const { translate } = useLocale();
const canvas = ref(null);
const busy = ref(false);
const error = ref("");
const pageNumber = ref(1);
const pageCount = ref(0);
let documentTask;
let renderTask;
let disposed = false;

const assetUrls = Object.fromEntries(
  Object.entries(PDF_PREVIEW_ASSET_SUBDIRECTORIES).map(([key, directory]) => [
    key,
    `${import.meta.env.BASE_URL}${PDF_PREVIEW_ASSET_DIRECTORY}/${directory}/`,
  ]),
);
const MAX_CANVAS_PIXELS = 4 * 1024 * 1024;
const MAX_CANVAS_SIDE = 4096;

async function loadDocument() {
  if (!props.url) throw new Error("FILE_PREVIEW_RESOURCE_UNAVAILABLE");
  const [{ getDocument, GlobalWorkerOptions }, { default: workerUrl }] = await Promise.all([
    import("pdfjs-dist"),
    import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
  ]);
  if (disposed) return;
  GlobalWorkerOptions.workerSrc = workerUrl;
  documentTask = getDocument({
    url: props.url,
    ...assetUrls,
    canvasMaxAreaInBytes: 4 * MAX_CANVAS_PIXELS,
    stopAtErrors: true,
  });
  const pdf = await documentTask.promise;
  if (!disposed) pageCount.value = pdf.numPages;
}

async function showPage(number) {
  if (busy.value || disposed) return;
  busy.value = true;
  error.value = "";
  pageNumber.value = number;
  try {
    if (!documentTask) await loadDocument();
    if (disposed) return;
    const pdf = await documentTask.promise;
    const page = await pdf.getPage(number);
    if (disposed) return;
    const { width, height } = page.getViewport({ scale: 1 });
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
      throw new Error("Invalid PDF page dimensions");
    const scale = Math.min(
      2,
      Math.sqrt(MAX_CANVAS_PIXELS / width / height),
      MAX_CANVAS_SIDE / Math.max(width, height),
    );
    const viewport = page.getViewport({ scale });
    const target = canvas.value;
    target.width = Math.ceil(viewport.width);
    target.height = Math.ceil(viewport.height);
    renderTask = page.render({ canvas: target, viewport });
    await renderTask.promise;
  } catch (cause) {
    if (!disposed) error.value = cause.message;
  } finally {
    renderTask = undefined;
    if (!disposed) busy.value = false;
  }
}

onMounted(() => showPage(1));
onBeforeUnmount(() => {
  disposed = true;
  renderTask?.cancel();
  return documentTask?.destroy();
});
</script>

<template>
  <div class="pdf-preview noobot-loading-host" :aria-busy="busy">
    <div v-if="error" class="noobot-error-surface is-preview" role="alert">
      {{ translate("message.previewFailed") }}: {{ error }}
    </div>
    <div v-if="pageCount > 1" class="pdf-preview__navigation noobot-button-row">
      <ElButton
        class="noobot-icon-button noobot-flat-icon-btn"
        size="small"
        :icon="ArrowLeft"
        :title="translate('common.previousPage')"
        :aria-label="translate('common.previousPage')"
        :disabled="busy || pageNumber === 1"
        @click="showPage(pageNumber - 1)"
      />
      <span class="pdf-preview__page-indicator" aria-live="polite">
        {{ pageNumber }} / {{ pageCount }}
      </span>
      <ElButton
        class="noobot-icon-button noobot-flat-icon-btn"
        size="small"
        :icon="ArrowRight"
        :title="translate('common.nextPage')"
        :aria-label="translate('common.nextPage')"
        :disabled="busy || pageNumber === pageCount"
        @click="showPage(pageNumber + 1)"
      />
    </div>
    <BaseLoadingState v-if="busy" overlay />
    <canvas
      v-show="!busy && !error"
      ref="canvas"
      class="pdf-preview__page"
      :data-page-number="busy || error ? undefined : pageNumber"
      :aria-label="name"
      role="img"
    />
  </div>
</template>

<style scoped>
.pdf-preview {
  display: flex;
  flex-direction: column;
  gap: var(--noobot-space-lg);
  min-height: 100%;
  padding: var(--noobot-space-md);
}
.pdf-preview__navigation {
  position: sticky;
  top: var(--noobot-space-xs);
  z-index: 1;
  align-self: center;
  gap: var(--noobot-space-sm);
  padding: var(--noobot-space-2xs) var(--noobot-space-xs);
  border: 1px solid var(--noobot-preview-border);
  border-radius: var(--noobot-radius-pill);
  background: var(--noobot-preview-bg);
  box-shadow: var(--noobot-shadow-raised);
}
.pdf-preview__page-indicator {
  min-inline-size: 6ch;
  color: var(--noobot-text-secondary);
  font-size: var(--noobot-font-size-sm);
  font-variant-numeric: tabular-nums;
  text-align: center;
  white-space: nowrap;
}
.pdf-preview__page {
  display: block;
  align-self: center;
  max-width: 100%;
  height: auto;
  border: 1px solid var(--noobot-preview-border);
  border-radius: var(--noobot-radius-sm);
  background: var(--noobot-base-white);
  box-shadow: var(--noobot-shadow-raised);
}
</style>
