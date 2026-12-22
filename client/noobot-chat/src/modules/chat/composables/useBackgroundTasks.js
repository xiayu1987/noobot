/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { computed, onScopeDispose, shallowRef, watch } from "vue";
import { notifySessionArtifactChange } from "../../session/model/list/sessionArtifactChanges.js";

async function consume(response, apply) {
  if (!response.ok)
    throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
  let pending = "";
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    const lines = (pending + chunk).split("\n");
    pending = lines.pop();
    for (const line of lines) apply(JSON.parse(line));
  }
  throw new Error("Background task stream closed");
}

export function useBackgroundTasks({
  activeSessionId,
  userId,
  sessions,
  connected,
  authFetch,
  notify,
}) {
  const rows = shallowRef([]);
  const byTurn = computed(() => Map.groupBy(rows.value, (row) => row.turnScopeId));
  const current = computed(() => {
    const session = sessions.value.find((item) => item.sessionId === activeSessionId.value);
    if (!connected.value || !userId.value || session?.isLocal !== false || session.isUnavailable)
      return null;
    return session.sessionId;
  });
  let request;
  let stopRequest = () => {};
  watch(
    [current, userId],
    ([sessionId, owner], ...watchArgs) => {
      const cleanup = watchArgs[1];
      stopRequest();
      rows.value = [];
      request = undefined;
      if (!sessionId) return;
      const controller = new AbortController();
      const { signal } = controller;
      stopRequest = () => controller.abort();
      cleanup(stopRequest);
      const url = `/api/internal/session/${encodeURIComponent(owner)}/${encodeURIComponent(sessionId)}/background-tasks`;
      request = (path, method = "GET") =>
        authFetch(url + path, { signal, method, retryAdmission: false }, owner);
      let retryTimer;
      let retryMs = 1000;
      signal.addEventListener("abort", () => clearTimeout(retryTimer), { once: true });
      const connect = () =>
        request("/stream")
          .then((response) =>
            consume(response, ({ tasks, task }) => {
              if (signal.aborted) return;
              if (tasks) {
                const prior = new Map(rows.value.map((row) => [row.taskId, row.revision]));
                rows.value = tasks;
                if (
                  tasks.some(
                    (row) =>
                      row.settledAt !== null &&
                      (!prior.has(row.taskId) || prior.get(row.taskId) < row.revision),
                  )
                )
                  notifySessionArtifactChange(sessionId);
                retryMs = 1000;
                return;
              }
              const prior = rows.value.find((item) => item.taskId === task.taskId);
              if (prior && prior.revision >= task.revision) return;
              rows.value = [task, ...rows.value.filter((item) => item.taskId !== task.taskId)];
              if (task.settledAt !== null) notifySessionArtifactChange(sessionId);
            }),
          )
          .catch((error) => {
            if (signal.aborted) return;
            if (retryMs === 1000) notify({ type: "error", message: error.message });
            if (error instanceof SyntaxError || (error.status >= 400 && error.status < 500)) return;
            retryTimer = setTimeout(connect, retryMs);
            retryMs = Math.min(30000, retryMs * 2);
          });
      void connect();
    },
    { immediate: true, flush: "sync" },
  );
  onScopeDispose(() => stopRequest());
  return {
    list(sessionId, turnScopeId) {
      if (!sessionId || sessionId !== current.value) return [];
      return turnScopeId === undefined ? rows.value : (byTurn.value.get(turnScopeId) ?? []);
    },
    async detail(task, terminate = false) {
      if (!rows.value.includes(task)) throw new Error("Task selection expired");
      const response = await request(
        `/${encodeURIComponent(task.taskId)}${terminate ? "/terminate" : ""}`,
        terminate ? "POST" : "GET",
      );
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return (await response.json()).task;
    },
  };
}
