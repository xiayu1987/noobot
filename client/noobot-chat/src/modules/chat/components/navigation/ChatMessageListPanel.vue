<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";
import {
  isSessionPageSnapshotExpired,
  isStaleMessageContentReference,
} from "@noobot/session-protocol/message-read-budget";
import { useVirtualizer } from "@tanstack/vue-virtual";
import {
  computed,
  inject,
  nextTick,
  onScopeDispose,
  onWatcherCleanup,
  ref,
  shallowRef,
  watch,
} from "vue";
import { SESSION_DISPLAY_CONTROLLER } from "../../../session/model/list/sessionDisplayController.js";
import ChatMessageItem from "../message/ChatMessageItem.vue";
import { useChatStore } from "../../stores/useChatStore.js";
import {
  isWorkflowDiagnosticsEnabled,
  logWorkflowDiagnostics,
} from "../../../debug/loggers/workflowDiagnosticsLogger.js";
import {
  isStateMachineDebugEnabled,
  logStateMachineDebug,
  summarizeStateMachineMessage,
} from "../../../debug/loggers/stateMachineLogger.js";
import { useLocale } from "../../../../shared/i18n/useLocale.js";
import BaseEmptyHint from "../../../../shared/ui/BaseEmptyHint.vue";
import BaseLoadingState from "../../../../shared/ui/BaseLoadingState.vue";
import BaseMessageErrorAlert from "../../../../shared/ui/BaseMessageErrorAlert.vue";
import { getMessageRole, getMessageTurnScopeKey } from "../../model/messageIdentity.js";
import { getMessageAnchorId, getMessageRenderKey } from "../../model/messageAnchor.js";
import { sharedMessageRenderProps } from "../../model/messageItemProps.js";
import SessionArtifactPanel from "../artifacts/SessionArtifactPanel.vue";
import { isCanonicalText } from "@noobot/shared/value";
import { EMPTY_TURN_PRESENTATIONS } from "../../runtime/engine/turnPresentation.js";
import { selectSharedTurnPresentations } from "../../runtime/engine/sharedTurnPresentations.js";

defineEmits(["open-thinking-details"]);

const props = defineProps({
  loadingSessionDetail: { type: Boolean, default: false },
  activeSession: { type: [Object, null], required: true },
  shouldRenderMessageInChat: { type: Function, required: true },
  ...sharedMessageRenderProps,
  emptyLogoSrc: { type: String, default: "" },
});

const listRef = ref(null);
const displayController = inject(SESSION_DISPLAY_CONTROLLER, null);
const historyAction = shallowRef(null);
const loadingHistory = computed(() => historyAction.value?.state === "pending");
const windowFailure = computed(
  () => displayController?.getSnapshotFailure(props.activeSession?.sessionId) ?? null,
);
const startFailure = computed(
  () => displayController?.getStartFailure(props.activeSession?.sessionId) ?? null,
);
const historyFailure = computed(() => {
  if (startFailure.value !== null) return startFailure.value;
  const action = historyAction.value;
  return action?.state === "failed" ? action.error : windowFailure.value;
});
const mustRefreshHistory = computed(() => historyFailure.value !== null);
const historyErrorLabel = computed(() => {
  const error = historyFailure.value;
  if (isSessionPageSnapshotExpired(error)) return translate("common.historySnapshotExpired");
  if (isStaleMessageContentReference(error)) return translate("common.historyContentChanged");
  return error?.message;
});
function retireHistoryAction() {
  historyAction.value = null;
}
watch(
  [
    () => props.userId,
    () => props.activeSession?.sessionId,
    () => props.activeSession?.displaySnapshot,
  ],
  retireHistoryAction,
  { flush: "sync" },
);
onScopeDispose(retireHistoryAction);
async function loadHistory(direction) {
  if (loadingHistory.value || props.loadingSessionDetail) return;
  const restart = mustRefreshHistory.value;
  const anchor = resolveCurrentMessageAnchorId();
  const action = { state: "pending" };
  historyAction.value = action;
  try {
    if (displayController === null) throw new Error("Display history reader is not available");
    const applied = restart
      ? await displayController.restart()
      : await (direction === "backward"
          ? displayController.loadOlder()
          : displayController.loadNewer());
    if (!applied || historyAction.value !== action) return;
    await nextTick();
    if (historyAction.value === action && renderedAnchorIds.value.includes(anchor))
      scrollToMessageAnchor(anchor);
  } catch (error) {
    if (historyAction.value === action && historyFailure.value !== error)
      historyAction.value = { state: "failed", error };
  } finally {
    if (historyAction.value === action) retireHistoryAction();
  }
}
const { translate } = useLocale();
const chatStore = useChatStore();
const presentedMessages = computed(() =>
  props.activeSession === null
    ? EMPTY_TURN_PRESENTATIONS
    : selectSharedTurnPresentations({
        activeSession: props.activeSession,
        workflowRegistry: chatStore.workflowNodeStateRegistry,
        turnRuntimeRegistry: chatStore.turnRuntimeRegistry,
      }),
);
function summarizeActiveSessionSource() {
  return props.activeSession === null
    ? { sessionId: "", sourceMessageCount: 0 }
    : {
        sessionId: props.activeSession.sessionId,
        sourceMessageCount: props.activeSession.messages.length,
      };
}
const presentationDiagnosticsSignature = computed(() =>
  !isWorkflowDiagnosticsEnabled()
    ? "disabled"
    : [
        ...Object.values(summarizeActiveSessionSource()),
        presentedMessages.value.length,
        Number(chatStore.workflowNodeStateRegistry?.version || 0),
        Number(chatStore.subSessionMessageRegistryVersion || 0),
      ].join("|"),
);
watch(
  presentationDiagnosticsSignature,
  () => {
    logWorkflowDiagnostics("frontend.workflowRender.turnPresentationsSelected", () => ({
      ...summarizeActiveSessionSource(),
      presentationMessageCount: presentedMessages.value.length,
    }));
  },
  { flush: "post" },
);
const messageItemSharedProps = computed(() => ({
  allMessages: presentedMessages.value,
  sessionDocs: props.activeSession === null ? [] : props.activeSession.sessionDocs,
  userId: props.userId,
  renderMarkdown: props.renderMarkdown,
  formatTime: props.formatTime,
  formatFileSize: props.formatFileSize,
  isImageMime: props.isImageMime,
  sending: props.sending,
  deleteMonotonicMessage: props.deleteMonotonicMessage,
  resendMonotonicMessage: props.resendMonotonicMessage,
  stopExecution: props.stopExecution,
  fetchExecutionReport: props.fetchExecutionReport,
}));
const currentAssistantMessage = computed(() => {
  for (let index = presentedMessages.value.length - 1; index >= 0; index -= 1) {
    const messageItem = presentedMessages.value[index];
    if (getMessageRole(messageItem) === "assistant") return messageItem;
  }
  return null;
});

function isCurrentTurnMessage(messageItem = {}) {
  const current = currentAssistantMessage.value;
  if (!current || getMessageRole(messageItem) !== "assistant") return false;
  const currentTurnKey = getMessageTurnScopeKey(current);
  const candidateTurnKey = getMessageTurnScopeKey(messageItem);
  return currentTurnKey && candidateTurnKey
    ? currentTurnKey === candidateTurnKey
    : current === messageItem;
}

function getWrapRef() {
  return listRef.value.wrapRef;
}

const renderedMessages = computed(() =>
  presentedMessages.value
    .map((messageItem, sourceIndex) => ({
      messageItem,
      sourceIndex,
      renderKey: getMessageRenderKey(messageItem, sourceIndex),
    }))
    .filter(({ messageItem }) => props.shouldRenderMessageInChat(messageItem)),
);
const renderDiagnosticsSignature = computed(() =>
  !isStateMachineDebugEnabled()
    ? "disabled"
    : JSON.stringify(
        renderedMessages.value.map((entry) => ({
          ...summarizeStateMachineMessage(entry.messageItem),
          sourceIndex: entry.sourceIndex,
          renderKey: entry.renderKey,
        })),
      ),
);
watch(
  renderDiagnosticsSignature,
  (signature) => {
    logStateMachineDebug("stateMachine.presentation.renderList.committed", () => ({
      ...summarizeActiveSessionSource(),
      presentationMessageCount: presentedMessages.value.length,
      renderedMessageCount: renderedMessages.value.length,
      messages: JSON.parse(signature),
    }));
  },
  { immediate: true, flush: "post" },
);

const {
  messageAnchorScrollOffsetPx,
  messageAnchorCurrentThresholdPx,
  messageListEstimatedRowHeightPx,
  messageListInitialViewportHeightPx,
  messageListVirtualOverscan,
} = QUANTITY_THRESHOLDS.client;
const historyControlsRef = ref(null);
const historyControlsHeight = ref(0);
watch(
  historyControlsRef,
  (element) => {
    if (element === null) {
      historyControlsHeight.value = 0;
      return;
    }
    const measure = () => {
      historyControlsHeight.value = element.getBoundingClientRect().height;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element, { box: "border-box" });
    onWatcherCleanup(() => observer.disconnect());
  },
  { flush: "post" },
);
const renderedAnchorIds = computed(() =>
  renderedMessages.value.map(({ messageItem, sourceIndex }) =>
    getMessageAnchorId(messageItem, sourceIndex),
  ),
);
const messageVirtualizer = useVirtualizer(
  computed(() => ({
    count: renderedMessages.value.length,
    estimateSize: () => messageListEstimatedRowHeightPx,
    getItemKey: (index) => renderedMessages.value[index].renderKey,
    getScrollElement: () => (listRef.value === null ? null : listRef.value.wrapRef),
    initialRect: { height: messageListInitialViewportHeightPx, width: 0 },
    overscan: messageListVirtualOverscan,
    scrollMargin: historyControlsHeight.value,
    paddingStart: messageAnchorScrollOffsetPx,
    scrollPaddingStart: messageAnchorScrollOffsetPx,
  })),
);
messageVirtualizer.value.shouldAdjustScrollPositionOnItemSizeChange = (item) =>
  item.end <= messageVirtualizer.value.getScrollOffset() + messageAnchorScrollOffsetPx;
const virtualRows = computed(() => messageVirtualizer.value.getVirtualItems());
const virtualListHeight = computed(() => messageVirtualizer.value.getTotalSize());
function measureMessageRow(element) {
  if (element) messageVirtualizer.value.measureElement(element);
}

function scrollToMessageAnchor(anchorId) {
  if (!isCanonicalText(anchorId)) throw new TypeError("scrollToMessageAnchor requires anchorId");
  const index = renderedAnchorIds.value.indexOf(anchorId);
  if (index < 0) throw new Error(`message anchor is not rendered: ${anchorId}`);
  messageVirtualizer.value.scrollToIndex(index, { align: "start", behavior: "auto" });
}

function resolveCurrentMessageAnchorId() {
  const virtualizer = messageVirtualizer.value;
  const item = virtualizer.getVirtualItemForOffset(
    virtualizer.getScrollOffset() + messageAnchorCurrentThresholdPx,
  );
  return item === undefined ? "" : renderedAnchorIds.value[item.index];
}

defineExpose({
  getWrapRef,
  scrollToMessageAnchor,
  resolveCurrentMessageAnchorId,
});
</script>

<template>
  <div class="message-container">
    <el-scrollbar ref="listRef" class="msg-list">
      <div class="msg-list-inner">
        <div
          v-if="activeSession?.hasOlderMessages || mustRefreshHistory"
          ref="historyControlsRef"
          class="history-controls"
        >
          <BaseMessageErrorAlert :error="historyErrorLabel" />
          <el-button
            class="noobot-action-btn noobot-flat-soft-btn noobot-wrap-button"
            :loading="loadingHistory || loadingSessionDetail"
            @click="loadHistory('backward')"
          >
            {{
              translate(mustRefreshHistory ? "common.restartHistory" : "common.loadOlderMessages")
            }}
          </el-button>
        </div>
        <div
          v-else-if="activeSession?.loaded && !activeSession.isLocal && presentedMessages.length"
          ref="historyControlsRef"
          class="history-controls"
        >
          <BaseEmptyHint :text="translate('common.historyStart')" />
        </div>
        <BaseLoadingState v-if="loadingSessionDetail && !presentedMessages.length" />
        <div v-else-if="!presentedMessages.length" class="empty-state">
          <template v-if="!mustRefreshHistory">
            <div class="empty-icon">
              <img :src="emptyLogoSrc" alt="Noobot Logo" class="empty-logo" />
            </div>
            <p>{{ translate("common.emptyChatHint") }}</p>
          </template>
        </div>

        <div
          v-if="renderedMessages.length"
          class="msg-virtual-space"
          :style="{ height: `${virtualListHeight}px` }"
        >
          <div
            v-for="virtualRow in virtualRows"
            :key="virtualRow.key"
            :ref="measureMessageRow"
            :data-index="virtualRow.index"
            class="msg-virtual-row"
            :class="{
              'is-last': virtualRow.index === renderedMessages.length - 1,
            }"
            :style="{ transform: `translateY(${virtualRow.start - historyControlsHeight}px)` }"
          >
            <div
              :id="renderedAnchorIds[virtualRow.index]"
              class="chat-message-anchor"
              :data-chat-message-anchor="renderedAnchorIds[virtualRow.index]"
            >
              <ChatMessageItem
                v-bind="messageItemSharedProps"
                :message-item="renderedMessages[virtualRow.index].messageItem"
                :current-turn="isCurrentTurnMessage(renderedMessages[virtualRow.index].messageItem)"
                @open-thinking-details="$emit('open-thinking-details', $event)"
              />
            </div>
          </div>
        </div>
        <div v-if="activeSession?.hasNewerMessages && !mustRefreshHistory" class="history-controls">
          <el-button
            class="noobot-action-btn noobot-flat-soft-btn noobot-wrap-button"
            :loading="loadingHistory || loadingSessionDetail"
            @click="loadHistory('forward')"
          >
            {{ translate("common.loadNewerMessages") }}
          </el-button>
        </div>
      </div>
    </el-scrollbar>
    <SessionArtifactPanel v-if="activeSession?.sessionId" :session-id="activeSession.sessionId" />
  </div>
</template>

<style scoped>
.message-container {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  position: relative;
}

.msg-list {
  height: 100%;
  container-type: size;
}

.history-controls {
  display: grid;
  justify-items: center;
  min-width: 0;
  text-align: center;
  padding: var(--noobot-space-md);
  color: var(--noobot-text-secondary);
}

.msg-list-inner {
  padding: 0 var(--noobot-content-inset-right) 0 var(--noobot-content-inset-left);
  display: flex;
  flex-direction: column;
}

.msg-virtual-space {
  position: relative;
  width: 100%;
}

.msg-virtual-row {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  padding-bottom: var(--noobot-msg-list-row-gap);
}

.msg-virtual-row.is-last {
  min-height: 100cqh;
  padding-bottom: var(--noobot-msg-list-edge-gap);
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 40vh;
  color: var(--noobot-text-secondary);
  font-size: var(--noobot-font-size-lg);
}

.empty-icon {
  margin-bottom: var(--noobot-space-xl);
  opacity: 0.8;
}

.empty-logo {
  width: 52px;
  height: 52px;
  display: block;
}
</style>
