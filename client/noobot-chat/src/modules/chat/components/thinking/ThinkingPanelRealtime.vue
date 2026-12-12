<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed, ref, watch } from "vue";
import {
  BaseEmptyHint,
  BaseMetaLabel,
  BaseNoteBlock,
  BasePillButton,
  BaseTabPanelBody,
  BaseThinkingLogLine,
  BaseThinkingPanelShell,
} from "../../../../shared/public-api/ui.js";
import {
  isToolLogWindowDebugEnabled,
  logToolLogWindowDebug,
  summarizeToolLogWindow,
} from "../../../debug/loggers/toolLogWindowDebugLogger.js";
import {
  isStateMachineDebugEnabled,
  logStateMachineDebug,
} from "../../../debug/loggers/stateMachineLogger.js";
import { isThinkingReplayDebugEnabled } from "../../../debug/loggers/thinkingReplayDebugLogger.js";
import { projectExecutionLogDisplay } from "../../runtime/engine/utils.js";
import { useThinkingContentItemRenderers } from "../../composables/thinkingContentItemRenderers.js";
import ExecutionReportDrawer from "./ExecutionReportDrawer.vue";
import { text } from "@noobot/shared/value";
const props = defineProps({
  messageItem: { type: Object, required: true },
  userId: { type: String, default: "" },
  translate: { type: Function, required: true },
  fetchExecutionReport: { type: Function, required: true },
  thinkingDurationLabel: { type: String, default: "0s" },
  thinkingModelLoopRound: { type: Number, default: 0 },
  isRunning: Boolean,
  activityTimeline: { type: Array, default: () => [] },
  latestModelAnalysisLog: { type: Object, default: null },
  toolEvents: { type: Array, required: true },
  taskCheckReceipt: { type: Object, default: null },
  userInterjection: { type: Object, default: null },
  thinkingDetailLabel: { type: String, default: "" },
  openNames: { type: Array, default: () => [] },
  isExpanded: { type: Function, required: true },
  toggleExpanded: { type: Function, required: true },
});
const emit = defineEmits(["open-thinking-details", "collapse", "update:openNames"]);
const executionReportVisible = ref(false);
const { rendererFor } = useThinkingContentItemRenderers();
const latestPluginActivity = computed(() => {
  const activities = Array.isArray(props.activityTimeline) ? props.activityTimeline : [];
  for (let index = activities.length - 1; index >= 0; index -= 1) {
    const activity = activities[index] || {};
    const renderer = rendererFor(activity);
    if (!renderer) continue;
    if (text(activity.text)) {
      return {
        activityKind: renderer.activityKind,
        label: String(renderer.label(props.translate) || ""),
        activity,
      };
    }
  }
  return null;
});
function isStreaming(activity) {
  return props.isRunning && activity.authorityPosition === null;
}
const runningEmptyHintKey = computed(() =>
  latestPluginActivity.value || props.latestModelAnalysisLog
    ? "message.analyzingRealtimeLog"
    : "message.waitingRealtimeLog",
);
const executionLogSignature = computed(() => {
  if (
    !isToolLogWindowDebugEnabled() &&
    !isStateMachineDebugEnabled() &&
    !isThinkingReplayDebugEnabled()
  )
    return "disabled";
  const last = props.toolEvents.at(-1);
  return [props.toolEvents.length, last?.eventId, last?.detailValue !== undefined].join("|");
});
watch(
  executionLogSignature,
  () => {
    logToolLogWindowDebug("frontend.toolLogWindow.rendererReceived", () => ({
      sessionId: String(props.messageItem?.sessionId || ""),
      dialogProcessId: String(props.messageItem?.dialogProcessId || ""),
      turnScopeId: String(props.messageItem?.turnScopeId || ""),
      running: props.isRunning,
      receivedCount: props.toolEvents.length,
      received: summarizeToolLogWindow(props.toolEvents),
    }));
    logStateMachineDebug("frontend.thinkingReplay.realtimeRendererProjected", () => ({
      sessionId: String(props.messageItem?.sessionId || ""),
      presentationMessageId: String(props.messageItem?.presentationMessageId || ""),
      dialogProcessId: String(props.messageItem?.dialogProcessId || ""),
      turnScopeId: String(props.messageItem?.turnScopeId || ""),
      running: props.isRunning,
      receivedCount: props.toolEvents.length,
      items: props.toolEvents.map(({ eventId, toolCallId, detailValue }) => ({
        eventId,
        toolCallId,
        expanded: detailValue !== undefined && props.isExpanded(props.messageItem, eventId),
      })),
    }));
  },
  { immediate: true, flush: "post" },
);
</script>
<template>
  <BaseThinkingPanelShell
    :model-value="openNames"
    @update:model-value="emit('update:openNames', $event)"
    item-name="thinking-panel"
    class="thinking-realtime-shell"
    :class="{ 'is-running': isRunning, 'noobot-thinking-sweep': isRunning }"
  >
    <template #title>
      <div class="thinking-title-row">
        <span class="thinking-elapsed noobot-flat-chip">
          <span class="noobot-thinking-sweep-text">{{
            translate("message.thinkingElapsed", { duration: thinkingDurationLabel })
          }}</span>
        </span>
        <span v-if="thinkingModelLoopRound > 0" class="thinking-loop-round noobot-flat-chip">{{
          translate("message.thinkingModelLoopRound", { round: thinkingModelLoopRound })
        }}</span>
      </div>
    </template>
    <BaseTabPanelBody class="thinking-realtime-body">
      <div
        v-if="latestPluginActivity"
        class="thinking-analysis-block"
        data-thinking-block="plugin-activity"
        :data-thinking-content-kind="latestPluginActivity.activityKind"
      >
        <BaseMetaLabel class="thinking-analysis-title" :text="latestPluginActivity.label" />
        <BaseNoteBlock
          :key="latestPluginActivity.activity.activityId"
          :content="latestPluginActivity.activity.text"
          :streaming="isStreaming(latestPluginActivity.activity)"
        />
      </div>
      <div v-if="latestModelAnalysisLog" class="thinking-analysis-block">
        <BaseMetaLabel class="thinking-analysis-title" :text="translate('message.modelAnalysis')" />
        <BaseNoteBlock
          :key="latestModelAnalysisLog.activityId"
          :content="latestModelAnalysisLog.text"
          :streaming="isStreaming(latestModelAnalysisLog)"
        />
      </div>
      <div
        v-if="taskCheckReceipt"
        class="thinking-analysis-block thinking-task-check-block"
        data-thinking-block="task-check"
      >
        <BaseMetaLabel
          class="thinking-analysis-title"
          :text="translate('message.taskCheck')"
        /><BaseNoteBlock :content="taskCheckReceipt.abstract" />
      </div>
      <div
        v-if="userInterjection"
        class="thinking-analysis-block thinking-user-interjection-block"
        data-thinking-block="user-interjection"
      >
        <BaseMetaLabel
          class="thinking-analysis-title"
          :text="translate('message.userInterjection')"
        /><BaseNoteBlock :content="userInterjection.content" />
      </div>
      <div class="thinking-realtime-log-stream">
        <div v-for="item in toolEvents" :key="item.eventId" :data-tool-log-key="item.eventId">
          <BaseThinkingLogLine
            :event-text="item.event"
            :content-text="item.text || item.tool"
            :detail-value="item.detailValue"
            :tool="true"
            :tone="item.presentation.tone"
            :tool-name="item.tool"
            :risk-level="item.riskLevel"
            :status-key="projectExecutionLogDisplay(item).statusKey"
            :expandable="item.detailValue !== undefined"
            :expanded="isExpanded(messageItem, item.eventId)"
            @toggle="toggleExpanded(messageItem, item.eventId)"
          />
        </div>
        <BaseEmptyHint
          v-if="!toolEvents.length && isRunning"
          :text="translate(runningEmptyHintKey)"
        /><BaseEmptyHint
          v-if="!toolEvents.length && !isRunning"
          :text="translate('message.noExecutionLogs')"
        />
      </div>
      <div class="thinking-execution-actions">
        <BasePillButton
          class="thinking-execution-action-button thinking-detail-action-button noobot-primary-pill-action"
          :label="thinkingDetailLabel"
          @click="emit('open-thinking-details')"
        />
        <BasePillButton
          class="thinking-execution-action-button execution-report-action-button"
          :label="translate('message.executionReport')"
          :disabled="isRunning"
          @click="executionReportVisible = true"
        />
      </div>
      <ExecutionReportDrawer
        v-if="executionReportVisible"
        v-model:visible="executionReportVisible"
        :message-item="messageItem"
        :user-id="userId"
        :translate="translate"
        :fetch-execution-report="fetchExecutionReport"
      />
    </BaseTabPanelBody>
    <template #footer
      ><BasePillButton :label="translate('message.collapse')" @click="emit('collapse')"
    /></template>
  </BaseThinkingPanelShell>
</template>

<style scoped>
.thinking-title-row {
  display: flex;
  align-items: center;
  gap: var(--noobot-space-xs);
  width: 100%;
}

.thinking-elapsed,
.thinking-loop-round {
  font-size: var(--noobot-font-size-xs);
  color: var(--noobot-thinking-muted);
  gap: var(--noobot-space-2xs);
  padding: 0 var(--noobot-space-xs);
  min-height: 20px;
  line-height: var(--noobot-line-height-compact);
  border-radius: var(--noobot-radius-pill);
}
.thinking-analysis-block {
  flex: 0 0 auto;
  margin-top: 0;
  margin-bottom: var(--noobot-space-md);
  padding-bottom: var(--noobot-space-md);
  border-bottom: 1px solid var(--noobot-divider);
}
.thinking-analysis-title {
  margin-bottom: var(--noobot-space-xs);
}
.thinking-analysis-block :deep(.base-note-block__content) {
  font-size: var(--noobot-msg-caption-font-size);
  max-height: none;
  overflow: visible;
  white-space: pre-wrap;
}
.thinking-realtime-body {
  display: flex;
  flex-direction: column;
  min-height: 0;
  height: auto;
  max-height: none;
  overflow: visible;
}
.thinking-realtime-log-stream {
  flex: 0 1 auto;
  min-height: 0;
  overflow: visible;
  overflow-x: hidden;
  padding-right: 0;
  -webkit-overflow-scrolling: touch;
}
.thinking-execution-actions {
  flex: 0 0 auto;
  display: flex;
  justify-content: stretch;
  gap: var(--noobot-space-sm);
  margin-top: var(--noobot-space-md);
  padding-top: var(--noobot-space-sm);
  border-top: 1px solid var(--noobot-divider);
}
.thinking-execution-action-button {
  flex: 1 1 0;
  min-width: 0;
  min-height: 42px;
  padding: 0 var(--noobot-space-lg);
  justify-content: center;
}
</style>
