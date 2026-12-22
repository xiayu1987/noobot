<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from "vue";
import { SESSION_DISPLAY_CONTROLLER } from "../../../session/model/list/sessionDisplayController.js";
import { ArrowRight, Box, Timer } from "@element-plus/icons-vue";
import BackgroundTaskList from "./BackgroundTaskList.vue";
import { ElButton, ElMessage } from "element-plus";
import { createSessionArtifactPanelContext } from "@noobot/plugin-protocol/frontend";
import { sessionFileArtifactKey } from "@noobot/event-protocol/session-file-artifact-event";
import { useSessionArtifactDirectory } from "../../composables/useSessionArtifactDirectory.js";
import { useSessionArtifactPanels } from "../../composables/useSessionArtifactPanels.js";
import { useMessagePreview } from "../../composables/message/useMessagePreview.js";
import { formatAttachmentSize, isImageMime } from "../../model/message-actions/attachmentFormat.js";
import { useLocale } from "../../../../shared/i18n/useLocale.js";
import BaseAttachmentFileCard from "../../../../shared/ui/BaseAttachmentFileCard.vue";
import BaseMessageErrorAlert from "../../../../shared/ui/BaseMessageErrorAlert.vue";
import BaseFilePreviewDrawer from "../../../../shared/ui/BaseFilePreviewDrawer.vue";
import BasePreviewContent from "../../../../shared/ui/BasePreviewContent.vue";
import { renderFileMarkdown } from "../../../../shared/utils/markdown-renderer.js";

const props = defineProps({
  sessionId: { type: String, required: true },
});
const { translate } = useLocale();
const displayController = inject(SESSION_DISPLAY_CONTROLLER);
const expanded = ref(true);
const panelRef = ref(null);
const committedSize = ref({ width: 0, height: 0 });
const isResizing = ref(false);
const resizeRevision = ref(0);
let resizeSession = null;
const { scope, artifactPages, loading, error, hasMore, loadPage, restart } =
  useSessionArtifactDirectory({
    readSessionId: () => props.sessionId,
    displayController,
  });
const context = computed(() =>
  createSessionArtifactPanelContext({
    sessionId: props.sessionId,
    panelResizing: isResizing.value,
    panelResizeRevision: resizeRevision.value,
    artifactPages: artifactPages.value,
  }),
);
const panels = useSessionArtifactPanels(context);
const files = computed(() =>
  artifactPages.value.flatMap((page) =>
    page.flatMap(({ envelope, file }) =>
      file === undefined
        ? []
        : [
            {
              turnScopeId: envelope.identity.turnScopeId,
              key: sessionFileArtifactKey(envelope.payload.attachment),
              item: { ...file, ...envelope.payload.attachment },
            },
          ],
    ),
  ),
);
const fileIndex = computed(() => {
  const byTurn = new Map();
  for (const { turnScopeId, item } of files.value) {
    if (!byTurn.has(turnScopeId)) byTurn.set(turnScopeId, []);
    byTurn.get(turnScopeId).push(item);
  }
  return { scope: scope.value, byTurn };
});
onBeforeUnmount(displayController.bindArtifactFiles(fileIndex));
const tasks = computed(() => displayController.backgroundTasks.list(props.sessionId));
const taskGroup = ref(null);
watch(tasks, async (next, previous) => {
  const ids = new Set(previous.map((task) => task.taskId));
  if (!next.some((task) => task.settledAt === null && !ids.has(task.taskId))) return;
  expanded.value = true;
  await nextTick();
  if (taskGroup.value && tasks.value === next) taskGroup.value.open = true;
});
const visible = computed(
  () =>
    tasks.value.length > 0 ||
    files.value.length > 0 ||
    panels.value.length > 0 ||
    hasMore.value ||
    error.value !== null,
);
const fileError = ref(null);
const downloading = ref(null);
const {
  attachmentPreviewVisible,
  attachmentPreviewDescriptor,
  attachmentPreviewUrl,
  attachmentPreviewName,
  attachmentPreviewLoading,
  attachmentPreviewError,
  attachmentPreviewTextContent,
  canPreviewAttachment,
  openAttachmentPreview,
  closeAttachmentPreview,
  onCopyAttachmentMarkdownRich,
  onCopyAttachmentMarkdownText,
} = useMessagePreview({
  userId: () => scope.value.ownerId,
  renderMarkdown: renderFileMarkdown,
  notify: ElMessage,
});
watch(scope, closeAttachmentPreview, { flush: "sync" });

async function downloadFile({ key, item }) {
  if (downloading.value !== null) return;
  const sessionId = props.sessionId;
  const operation = { sessionId, key };
  downloading.value = operation;
  fileError.value = null;
  try {
    await displayController.downloadArtifactFile({ sessionId, artifactKey: key, name: item.name });
  } catch (cause) {
    if (props.sessionId === sessionId) fileError.value = cause.message;
  } finally {
    downloading.value = null;
  }
}

const panelStyle = computed(() => {
  if (!expanded.value) return {};
  const style = {};
  if (committedSize.value.width > 0) style.width = `${committedSize.value.width}px`;
  if (committedSize.value.height > 0) {
    style.height = `${committedSize.value.height}px`;
    style.maxHeight = "none";
  }
  return style;
});

function getResizeBounds() {
  const viewportWidth = globalThis?.innerWidth || 1280;
  const viewportHeight = globalThis?.innerHeight || 720;
  const isMobile = viewportWidth <= 960;
  const horizontalInset = isMobile ? 16 : 48;
  const topInset = isMobile ? 160 : 48;
  return {
    minWidth: isMobile ? 280 : 360,
    maxWidth: Math.max(isMobile ? 280 : 360, viewportWidth - horizontalInset),
    minHeight: 240,
    maxHeight: Math.max(240, viewportHeight - topInset - 24),
  };
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function applyPreviewSize(width, height) {
  const panel = panelRef.value;
  if (!panel) return;
  panel.style.width = `${width}px`;
  panel.style.height = `${height}px`;
  panel.style.maxHeight = "none";
}

function finishResize(event) {
  if (!resizeSession) return;
  if (event && event.pointerId !== resizeSession.pointerId) return;
  if (event?.type === "pointerup") handleResizeMove(event);
  const panel = panelRef.value;
  const { width, height } = resizeSession;
  resizeSession = null;
  isResizing.value = false;
  panel?.classList.remove("is-resizing");
  if (panel) {
    const rect = panel.getBoundingClientRect();
    committedSize.value = {
      width: Math.round(rect.width),
      height: Math.round(rect.height),
    };
  } else {
    committedSize.value = { width, height };
  }
  globalThis.removeEventListener("pointermove", handleResizeMove);
  globalThis.removeEventListener("pointerup", finishResize);
  globalThis.removeEventListener("pointercancel", finishResize);
  resizeRevision.value += 1;
}

function handleResizeMove(event) {
  if (!resizeSession || event.pointerId !== resizeSession.pointerId) return;
  const bounds = getResizeBounds();
  const width =
    resizeSession.edge === "left" || resizeSession.edge === "corner-left"
      ? clamp(
          resizeSession.startWidth + resizeSession.startX - event.clientX,
          bounds.minWidth,
          bounds.maxWidth,
        )
      : resizeSession.startWidth;
  let height =
    resizeSession.edge === "bottom"
      ? clamp(
          resizeSession.startHeight + event.clientY - resizeSession.startY,
          bounds.minHeight,
          bounds.maxHeight,
        )
      : resizeSession.startHeight;
  if (resizeSession.edge === "corner-left") {
    const ratio = resizeSession.startWidth / Math.max(1, resizeSession.startHeight);
    height = clamp(width / ratio, bounds.minHeight, bounds.maxHeight);
  }
  resizeSession = { ...resizeSession, width, height };
  applyPreviewSize(width, height);
}

function startResize(edge, event) {
  if (resizeSession || event.button !== 0) return;
  const panel = panelRef.value;
  if (!panel) return;
  event.preventDefault();
  const rect = panel.getBoundingClientRect();
  resizeSession = {
    pointerId: event.pointerId,
    edge,
    startX: event.clientX,
    startY: event.clientY,
    startWidth: rect.width,
    startHeight: rect.height,
    width: rect.width,
    height: rect.height,
  };
  isResizing.value = true;
  panel.classList.add("is-resizing");
  panel.setPointerCapture?.(event.pointerId);
  globalThis.addEventListener("pointermove", handleResizeMove);
  globalThis.addEventListener("pointerup", finishResize);
  globalThis.addEventListener("pointercancel", finishResize);
}

function resetPanelSize() {
  if (resizeSession) finishResize();
  const panel = panelRef.value;
  panel?.style.removeProperty("width");
  panel?.style.removeProperty("height");
  panel?.style.removeProperty("max-height");
  committedSize.value = { width: 0, height: 0 };
  resizeRevision.value += 1;
}

watch([() => props.sessionId, visible], () => {
  finishResize();
  expanded.value = true;
});
watch(() => props.sessionId, resetPanelSize);
watch(
  () => props.sessionId,
  () => {
    fileError.value = null;
  },
);

onBeforeUnmount(() => {
  finishResize();
});
</script>

<template>
  <aside
    v-if="visible"
    ref="panelRef"
    class="session-artifact-panel noobot-panel-card"
    :class="{ 'is-collapsed': !expanded }"
    :style="panelStyle"
    data-testid="session-artifact-panel"
  >
    <header class="session-artifact-panel__header">
      <button
        type="button"
        class="session-artifact-panel__toggle noobot-icon-button"
        data-testid="session-artifact-panel-toggle"
        :aria-expanded="expanded"
        :aria-label="translate('common.sessionArtifacts')"
        @click="expanded = !expanded"
      >
        <el-icon><Box /></el-icon>
      </button>
      <strong v-if="expanded">{{ translate("common.sessionArtifacts") }}</strong>
      <button
        v-if="expanded"
        type="button"
        class="session-artifact-panel__reset"
        data-testid="session-artifact-panel-reset"
        :aria-label="translate('common.resetPanelSize')"
        @click="resetPanelSize"
      >
        {{ translate("common.resetPanelSize") }}
      </button>
      <button
        v-if="expanded"
        type="button"
        class="session-artifact-panel__collapse"
        @click="expanded = false"
      >
        {{ translate("common.collapse") }}
      </button>
    </header>
    <div v-if="expanded" class="session-artifact-panel__content">
      <details v-if="tasks.length" :key="sessionId" ref="taskGroup" class="task-group">
        <summary>
          <el-icon><Timer /></el-icon><strong>{{ translate("message.backgroundTasks") }}</strong
          ><span>{{ tasks.length }}</span
          ><el-icon class="task-chevron"><ArrowRight /></el-icon>
        </summary>
        <BackgroundTaskList :tasks="tasks" :directory="displayController.backgroundTasks" manage />
      </details>
      <BaseMessageErrorAlert v-if="error !== null" :error="error" />
      <BaseMessageErrorAlert v-if="fileError !== null" :error="fileError" />
      <BaseAttachmentFileCard
        v-for="file in files"
        :key="file.key"
        :attachment-item="file.item"
        :is-image-mime="isImageMime"
        :can-preview-attachment="canPreviewAttachment"
        :format-file-size="formatAttachmentSize"
        :translate="translate"
        :show-download="downloading === null"
        @preview="openAttachmentPreview"
        @download="downloadFile(file)"
      />
      <ElButton
        v-if="error !== null || hasMore"
        class="noobot-action-btn noobot-flat-soft-btn noobot-wrap-button"
        :loading="loading"
        @click="error !== null ? restart() : loadPage()"
      >
        {{ translate(error !== null ? "common.retry" : "common.loadMoreSessionArtifacts") }}
      </ElButton>
      <component
        :is="panel.contribution.component"
        v-for="panel in panels"
        :key="panel.contribution.id"
        v-bind="panel.resolveProps()"
        :panel-resizing="context.panelResizing"
        :panel-resize-revision="context.panelResizeRevision"
      />
    </div>
    <span
      v-if="expanded"
      class="session-artifact-panel__resize-handle session-artifact-panel__resize-handle--left"
      role="separator"
      aria-orientation="vertical"
      :aria-label="translate('common.resizePanelWidth')"
      data-testid="session-artifact-panel-resize-left"
      @pointerdown="startResize('left', $event)"
    />
    <span
      v-if="expanded"
      class="session-artifact-panel__resize-handle session-artifact-panel__resize-handle--bottom"
      role="separator"
      aria-orientation="horizontal"
      :aria-label="translate('common.resizePanelHeight')"
      data-testid="session-artifact-panel-resize-bottom"
      @pointerdown="startResize('bottom', $event)"
    />
    <span
      v-if="expanded"
      class="session-artifact-panel__resize-handle session-artifact-panel__resize-handle--corner-left"
      aria-hidden="true"
      data-testid="session-artifact-panel-resize-corner-left"
      @pointerdown="startResize('corner-left', $event)"
    />
  </aside>
  <BaseFilePreviewDrawer
    v-model="attachmentPreviewVisible"
    :title="translate('message.attachmentPreviewTitle', { name: attachmentPreviewName })"
  >
    <BasePreviewContent
      :active="attachmentPreviewVisible"
      :descriptor="attachmentPreviewDescriptor"
      :url="attachmentPreviewUrl"
      :loading="attachmentPreviewLoading"
      :error="attachmentPreviewError"
      :text-content="attachmentPreviewTextContent"
      @copy-markdown-rich="onCopyAttachmentMarkdownRich"
      @copy-markdown-text="onCopyAttachmentMarkdownText"
    />
  </BaseFilePreviewDrawer>
</template>

<style scoped>
.task-group {
  min-width: 0;
}
.task-group summary {
  display: flex;
  align-items: center;
  gap: var(--noobot-space-sm);
  cursor: pointer;
  list-style: none;
  padding: var(--noobot-space-sm);
  font-size: var(--noobot-font-size-md);
}
.task-group summary::-webkit-details-marker {
  display: none;
}
.task-group summary:hover,
.task-group summary span {
  color: var(--noobot-text-accent);
}
.task-group summary span {
  background: var(--noobot-panel-bg);
  padding-inline: var(--noobot-space-sm);
  border-radius: var(--noobot-radius-sm);
  font-variant-numeric: tabular-nums;
}
.task-chevron {
  margin-inline-start: auto;
}
.task-group[open] .task-chevron {
  transform: rotate(90deg);
}
.session-artifact-panel {
  position: absolute;
  top: var(--noobot-space-xl);
  right: var(--noobot-space-xl);
  z-index: 7;
  box-sizing: border-box;
  width: min(600px, 58vw);
  max-height: calc(100% - 2 * var(--noobot-space-xl));
  min-height: 0;
  padding: var(--noobot-space-md);
  overflow: auto;
  background: var(--noobot-panel-bg);
  display: flex;
  flex-direction: column;
}

.session-artifact-panel.is-resizing {
  user-select: none;
}

.session-artifact-panel__resize-handle {
  position: absolute;
  z-index: 2;
  display: block;
  touch-action: none;
}

.session-artifact-panel__resize-handle--left {
  top: 0;
  bottom: 0;
  left: 0;
  width: 10px;
  cursor: ew-resize;
}

.session-artifact-panel__resize-handle--bottom {
  right: 0;
  bottom: 0;
  left: 0;
  height: 10px;
  cursor: ns-resize;
}

.session-artifact-panel__resize-handle--corner-left {
  left: 0;
  bottom: 0;
  width: 14px;
  height: 14px;
  cursor: nesw-resize;
}

.session-artifact-panel.is-collapsed {
  width: var(--noobot-side-panel-collapsed-width);
  height: var(--noobot-side-panel-collapsed-width);
  padding: 0;
  overflow: hidden;
}

.session-artifact-panel__header {
  display: flex;
  align-items: center;
  gap: var(--noobot-space-xs);
}

.session-artifact-panel__header strong {
  flex: 1;
  font-size: var(--noobot-font-size-md);
}

.session-artifact-panel__toggle,
.session-artifact-panel__collapse {
  display: inline-grid;
  min-width: var(--noobot-control-icon-size-sm);
  height: var(--noobot-control-icon-size-sm);
  padding: 0;
  place-items: center;
  border: 0;
  color: var(--noobot-text-accent);
  background: transparent;
  cursor: pointer;
}

.session-artifact-panel__toggle {
  border-radius: var(--noobot-radius-circle);
}

.session-artifact-panel.is-collapsed .session-artifact-panel__header,
.session-artifact-panel.is-collapsed .session-artifact-panel__toggle {
  width: 100%;
  height: 100%;
}

.session-artifact-panel__content {
  display: flex;
  flex-direction: column;
  margin-top: var(--noobot-space-sm);
  min-height: 0;
  flex: 1 1 auto;
  overflow: auto;
}

@media (--noobot-panel-narrow) {
  .session-artifact-panel {
    --noobot-mobile-artifact-top: calc(
      var(--noobot-space-xl) + var(--noobot-control-height-xl) + var(--noobot-space-xs) +
        var(--noobot-control-height-xl) + var(--noobot-space-xs) + var(--noobot-control-height-xl) +
        var(--noobot-space-md) + var(--noobot-space-xs)
    );

    top: var(--noobot-mobile-artifact-top);
    width: min(480px, calc(100% - 2 * var(--noobot-space-sm)));
    max-height: calc(100% - var(--noobot-mobile-artifact-top) - var(--noobot-space-xl));
  }

  .session-artifact-panel.is-collapsed {
    min-width: var(--noobot-side-panel-collapsed-width);
    max-width: var(--noobot-side-panel-collapsed-width);
    min-height: var(--noobot-side-panel-collapsed-width);
    max-height: var(--noobot-side-panel-collapsed-width);
  }
}
</style>
