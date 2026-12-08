<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { onBeforeUnmount, onMounted, ref } from "vue";
import { ArrowLeft, ArrowRight } from "@element-plus/icons-vue";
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
      <button
        type="button"
        class="noobot-icon-button"
        :aria-label="translate('common.previousPage')"
        :disabled="busy || pageNumber === 1"
        @click="showPage(pageNumber - 1)"
      >
        <el-icon><ArrowLeft /></el-icon>
      </button>
      <span aria-live="polite">{{ pageNumber }} / {{ pageCount }}</span>
      <button
        type="button"
        class="noobot-icon-button"
        :aria-label="translate('common.nextPage')"
        :disabled="busy || pageNumber === pageCount"
        @click="showPage(pageNumber + 1)"
      >
        <el-icon><ArrowRight /></el-icon>
      </button>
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
  min-height: 100%;
}
.pdf-preview__navigation {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: var(--noobot-space-sm);
  padding: var(--noobot-space-sm);
}
.pdf-preview__page {
  display: block;
  max-width: 100%;
  height: auto;
  margin-inline: auto;
}
</style>
