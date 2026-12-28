/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { computed, reactive, ref } from "vue";
import { defineStore } from "pinia";
import { createTurnRuntimeRegistryState } from "../runtime/run-state-machine/turnRuntimeRegistry.js";
import { createTurnRuntimeStoreActions } from "./chatStoreTurnRuntime.js";
import { createChatExecutionSelectors } from "./chatStoreExecutionSelectors.js";
import { createSubSessionStore } from "./chatStoreSubSessions.js";
import { createSubSessionMessageRegistry } from "./subSessionRegistry.js";
import { createWorkflowStore } from "./chatStoreWorkflows.js";
import { createWorkflowNodeStateRegistry } from "./workflowEventOperations.js";
import { createTurnRuntimeStoreCallbacks } from "./turnRuntimeStoreCallbacks.js";
import { isFinalTurnState } from "../runtime/run-state-machine/turnReducer.js";
import { text } from "@noobot/shared/value";

export const useChatStore = defineStore("chat", () => {
  const input = ref("");
  const uploadFiles = ref([]);
  const turnRuntimeRegistry = ref(createTurnRuntimeRegistryState());

  const workflowNodeStateRegistry = ref(createWorkflowNodeStateRegistry());
  const subSessionMessageRegistry = ref(createSubSessionMessageRegistry());
  const subSessionMessageRegistryVersion = ref(0);
  const sessions = ref([]);
  const activeSessionId = ref("");
  const loadingSessions = ref(false);
  const pendingInteractionRequests = ref([]);
  const interactionSubmissions = reactive(new Set());
  function replacePendingInteractions(channelSessionId, requests) {
    pendingInteractionRequests.value = [
      ...pendingInteractionRequests.value.filter(
        (request) => request.channelSessionId !== channelSessionId,
      ),
      ...requests,
    ];
  }
  function settleInteractions(matches) {
    const queue = pendingInteractionRequests.value;
    const first = queue.findIndex(matches);
    if (first < 0) return 0;
    const remaining = queue.slice(0, first);
    for (let index = first + 1; index < queue.length; index++) {
      if (!matches(queue[index])) remaining.push(queue[index]);
    }
    pendingInteractionRequests.value = remaining;
    return queue.length - remaining.length;
  }
  const pendingInteractionRequest = computed(() => {
    const channel = text(activeSessionId.value);
    if (!channel) return null;
    return (
      pendingInteractionRequests.value.find((item) => item.channelSessionId === channel) ?? null
    );
  });
  const interactionSubmitting = computed(() =>
    interactionSubmissions.has(pendingInteractionRequest.value?.requestId),
  );
  async function runInteractionSubmission(requestId, submit) {
    interactionSubmissions.add(requestId);
    try {
      return await submit();
    } finally {
      interactionSubmissions.delete(requestId);
    }
  }
  const activeSession = computed(
    () => sessions.value.find((item) => item.sessionId === activeSessionId.value) ?? null,
  );
  let subSessions = null;
  function closePendingInteractionsForTerminalTurn(turn = {}) {
    if (!isFinalTurnState(turn?.state, turn)) return 0;
    const sessionId = text(turn?.sessionId);
    const dialogProcessId = text(turn?.dialogProcessId);
    const turnScopeId = text(turn?.turnScopeId);
    if (!sessionId || !turnScopeId) return 0;
    return settleInteractions(
      (request) =>
        request.sessionId === sessionId &&
        (!dialogProcessId || request.dialogProcessId === dialogProcessId) &&
        request.turnScopeId === turnScopeId,
    );
  }
  const turnActions = createTurnRuntimeStoreActions(
    turnRuntimeRegistry,
    createTurnRuntimeStoreCallbacks({
      sessions,
      turnRuntimeRegistry,
      getSubSessions: () => subSessions,
      closePendingInteractionsForTerminalTurn,
    }),
  );
  subSessions = createSubSessionStore({
    subSessionMessageRegistry,
    subSessionMessageRegistryVersion,
    turnRuntimeRegistry,

    selectWorkflowNodeState: (...args) => workflows.selectWorkflowNodeState(...args),
    applyTurnLifecycleSnapshot: turnActions.applyTurnLifecycleSnapshot,
    applyTurnTimingSnapshot: turnActions.applyTurnTimingSnapshot,
  });
  const workflows = createWorkflowStore({
    workflowNodeStateRegistry,
    ensureSubSessionMessageContainer: subSessions.ensureSubSessionMessageContainer,
    reduceSubSessionSnapshot: subSessions.reduceSubSessionSnapshot,
    removeSubSessionsByWorkflowRunIds: subSessions.removeSubSessionsByWorkflowRunIds,
  });
  const executionSelectors = createChatExecutionSelectors({
    turnRuntimeRegistry,
    sessions,
    selectSubSessionMessages: subSessions.selectSubSessionMessages,
  });
  function resetChatStore() {
    input.value = "";
    uploadFiles.value = [];
    turnRuntimeRegistry.value = createTurnRuntimeRegistryState();
    workflowNodeStateRegistry.value = createWorkflowNodeStateRegistry();
    subSessionMessageRegistry.value = createSubSessionMessageRegistry();
    subSessionMessageRegistryVersion.value += 1;
    sessions.value = [];
    activeSessionId.value = "";
    loadingSessions.value = false;
    pendingInteractionRequests.value = [];
    interactionSubmissions.clear();
  }
  return {
    input,
    uploadFiles,
    turnRuntimeRegistry,
    workflowNodeStateRegistry,
    subSessionMessageRegistry,
    subSessionMessageRegistryVersion,
    sessions,
    activeSessionId,
    activeSession,
    loadingSessions,
    pendingInteractionRequest,
    pendingInteractionRequests,
    runInteractionSubmission,
    replacePendingInteractions,
    settleInteractions,
    interactionSubmitting,
    ...turnActions,
    ...workflows,
    reduceSubSessionMessageEvent: subSessions.reduceSubSessionMessageEvent,
    selectSubSessionMessages: subSessions.selectSubSessionMessages,
    ...executionSelectors,
    resetChatStore,
  };
});
