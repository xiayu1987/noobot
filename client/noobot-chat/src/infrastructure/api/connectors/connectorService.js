/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { watch, onScopeDispose } from "vue";
import {
  normalizeSelectedConnectorIds,
  requireConnectorList,
  requireConnectorSelection,
} from "@noobot/connector-protocol";
import { createConnectorPanelState } from "../../../modules/session/model/sessionModel.js";
import { isFunction, requireFunctionDependencies, text } from "@noobot/shared/value";
import { readApiResponseEnvelope } from "@noobot/shared/request-error";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";

const polls = new WeakMap();

export async function readConnectors(list, userId, fetcher) {
  const payload = await readApiResponseEnvelope(await list({ userId, fetcher }));
  return requireConnectorList(payload.connectors);
}

export function subscribeConnectorStatus({ fetcher, userId, list, receive, failed }) {
  if (!polls.has(fetcher)) polls.set(fetcher, new Map());
  const owners = polls.get(fetcher);
  let group = owners.get(userId);
  if (!group) {
    group = {
      listeners: new Set(),
      timer: setTimeout(poll, TIME_THRESHOLDS.desktop.connectorStatusPollIntervalMs),
    };
    owners.set(userId, group);
  }
  const listener = { receive, failed };
  group.listeners.add(listener);
  return () => {
    if (!group.listeners.delete(listener) || group.listeners.size) return;
    clearTimeout(group.timer);
    owners.delete(userId);
  };

  function notify(targets, event, value) {
    for (const item of targets) if (group.listeners.has(item)) item[event](value);
  }
  async function poll() {
    try {
      if (document.hidden) return;

      const targets = [...group.listeners];
      let connectors;
      try {
        connectors = await readConnectors(list, userId, fetcher);
      } catch (error) {
        notify(targets, "failed", error);
        return;
      }
      notify(targets, "receive", connectors);
    } finally {
      if (group.listeners.size)
        group.timer = setTimeout(poll, TIME_THRESHOLDS.desktop.connectorStatusPollIntervalMs);
    }
  }
}

export function createConnectorService({
  ensureConnected,
  listUserConnectorsApi,
  getSessionConnectorsApi,
  putSessionConnectorSelectionApi,
  userId,
  authFetch,
}) {
  requireFunctionDependencies("createConnectorService", {
    ensureConnected,
    listUserConnectorsApi,
    getSessionConnectorsApi,
    putSessionConnectorSelectionApi,
    authFetch,
  });
  const sessionTasks = new Map();
  let lifetime = new AbortController();
  watch(
    userId,
    () => {
      lifetime.abort();
      lifetime = new AbortController();
      sessionTasks.clear();
    },
    { flush: "sync" },
  );
  onScopeDispose(() => lifetime.abort(), true);

  function enqueueSessionTask(sessionId = "", operation, onFailure) {
    const normalizedSessionId = text(sessionId);
    if (!normalizedSessionId || !isFunction(operation)) return Promise.resolve();
    const previous = sessionTasks.get(normalizedSessionId) || Promise.resolve();
    const { signal } = lifetime;
    const owner = userId.value;
    const run = () => runSessionTask(operation, owner, signal, onFailure);
    const task = previous.then(run, run).finally(() => {
      if (sessionTasks.get(normalizedSessionId) === task) {
        sessionTasks.delete(normalizedSessionId);
      }
    });
    sessionTasks.set(normalizedSessionId, task);
    return task;
  }

  async function runSessionTask(operation, owner, signal, onFailure) {
    signal.throwIfAborted();
    try {
      return await operation(owner, signal);
    } catch (error) {
      if (!signal.aborted && onFailure) onFailure(error);
      throw error;
    }
  }

  async function refreshSessionConnectors({ sessionId = "", sessions = [] } = {}, onFailure) {
    if (!ensureConnected()) return false;
    const normalizedSessionId = text(sessionId);
    const sessionItem = sessions.find((item) => item?.sessionId === normalizedSessionId);
    if (!normalizedSessionId || !sessionItem) return false;
    return enqueueSessionTask(
      normalizedSessionId,
      async (owner, signal) => {
        if (sessionItem.isLocal === true) {
          const connectors = await readConnectors(listUserConnectorsApi, owner, authFetch);
          signal.throwIfAborted();
          sessionItem.connectorPanelState = createConnectorPanelState({
            ...sessionItem.connectorPanelState,
            connectors,
          });
          return true;
        }
        const response = await getSessionConnectorsApi(
          { userId: owner, sessionId: normalizedSessionId },
          { fetcher: authFetch },
        );
        const payload = await readApiResponseEnvelope(response);
        signal.throwIfAborted();
        sessionItem.connectorPanelState = createConnectorPanelState({
          connectors: requireConnectorList(payload.connectors),
          selectedConnectorIds: requireConnectorSelection(payload.selectedConnectorIds),
        });
        return true;
      },
      onFailure,
    );
  }

  async function refreshSessionConnectorsAsync(options = {}) {
    const sessionId = text(options.sessionId);
    const session = options.sessions?.find((item) => item?.sessionId === sessionId);
    if (!session) return false;
    const { signal } = lifetime;
    try {
      const refreshed = await refreshSessionConnectors(options, (error) => {
        session.connectorPanelState = {
          ...createConnectorPanelState(session.connectorPanelState),
          connectors: [],
          catalogError: error.message,
        };
      });
      return refreshed && !signal.aborted;
    } catch {
      return false;
    }
  }

  function applySelection(session, selectedConnectorIds) {
    const panel = session.connectorPanelState ?? createConnectorPanelState();
    session.connectorPanelState = { ...panel, selectedConnectorIds };
    return true;
  }

  async function updateSessionSelectedConnectors({ activeSession, selectedConnectorIds }) {
    const normalizedIds = normalizeSelectedConnectorIds(
      requireConnectorSelection(selectedConnectorIds),
    );
    if (activeSession.isLocal === true) return applySelection(activeSession, normalizedIds);
    const sessionId = String(activeSession.sessionId).trim();
    return enqueueSessionTask(sessionId, async (owner, signal) => {
      const response = await putSessionConnectorSelectionApi(
        {
          userId: owner,
          sessionId,
          selectedConnectorIds: normalizedIds,
        },
        { fetcher: authFetch },
      );
      const payload = await readApiResponseEnvelope(response);
      signal.throwIfAborted();
      return applySelection(
        activeSession,
        normalizeSelectedConnectorIds(requireConnectorSelection(payload.selectedConnectorIds)),
      );
    });
  }

  function waitForSessionConnectorState(sessionId = "") {
    const normalizedSessionId = text(sessionId);
    return normalizedSessionId ? sessionTasks.get(normalizedSessionId) : undefined;
  }

  return {
    refreshSessionConnectors,
    refreshSessionConnectorsAsync,
    updateSessionSelectedConnectors,
    waitForSessionConnectorState,
  };
}
