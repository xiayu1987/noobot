/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { computed, onWatcherCleanup, shallowRef, watch } from "vue";
import { createBackgroundTaskStore } from "./backgroundTaskStore.js";
import { notifySessionArtifactChange } from "../../session/model/list/sessionArtifactChanges.js";

export function useBackgroundTasks({
  subscribeSessionEvents,
  activeSessionId,
  userId,
  sessions,
  connected,
  authFetch,
  notify,
}) {
  const rows = shallowRef([]);
  const byTurn = computed(() => Map.groupBy(rows.value, (row) => row.turnScopeId));
  const activeSession = computed(() =>
    sessions.value.find((item) => item.sessionId === activeSessionId.value),
  );
  const current = computed(() => {
    const session = activeSession.value;
    if (!connected.value || !userId.value || session?.isLocal !== false || session.isUnavailable)
      return null;
    return session.sessionId;
  });
  let request;
  watch(
    [current, userId],
    ([sessionId, owner]) => {
      rows.value = [];
      request = undefined;
      if (!sessionId) return;
      const controller = new AbortController();
      const { signal } = controller;
      const url = `/api/internal/session/${encodeURIComponent(owner)}/${encodeURIComponent(sessionId)}/background-tasks`;
      request = (path, method) =>
        authFetch(url + path, { signal, method, retryAdmission: false }, owner);
      const store = createBackgroundTaskStore(owner, sessionId, rows, notifySessionArtifactChange);
      const unsubscribe = subscribeSessionEvents({
        owner,
        sessionId,
        begin: store.begin,
        apply(type, payload) {
          if (!signal.aborted) store.apply(type, payload);
        },
        error(status) {
          if (!signal.aborted) notify({ type: "error", message: `HTTP ${status}` });
        },
      });
      onWatcherCleanup(() => {
        controller.abort();
        unsubscribe();
      });
    },
    { immediate: true, flush: "sync" },
  );
  return {
    describe(task) {
      if (!current.value || task.sessionId !== current.value || task.userId !== userId.value)
        return "";
      return task.title;
    },
    list(sessionId, turnScopeId) {
      if (!sessionId || sessionId !== current.value) return [];
      return turnScopeId === undefined ? rows.value : (byTurn.value.get(turnScopeId) ?? []);
    },
    async detail(task, action = false) {
      const terminate = action === true ? "terminate" : action;
      if (!rows.value.includes(task)) throw new Error("Task selection expired");
      const response = await request(
        `/${encodeURIComponent(task.taskId)}${terminate ? "/" + encodeURIComponent(terminate) : ""}`,
        terminate ? "POST" : "GET",
      );
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return (await response.json()).task;
    },
  };
}
