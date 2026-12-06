/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { requireFunctionDependencies } from "@noobot/shared/value";
import { frontendConfig } from "../../../../infrastructure/config/frontendConfig.js";
import { nowMs } from "../../model/timeFields.js";

export function useReconnect({ connected, activeSession, hasActiveSession, handleReconnect }) {
  requireFunctionDependencies("useReconnect", { hasActiveSession, handleReconnect });
  const reconnectPromise = ref(null);
  const failedSessions = ref(new WeakSet());
  const lastReconnectAttemptAt = ref(0);
  const cooldownMs = frontendConfig.reconnect.signalCooldownMs;
  let retryTimer = null;
  let disposed = false;

  function scheduleRetry(session) {
    if (disposed || activeSession.value !== session) return;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      if (activeSession.value !== session) return;
      void reconnectActiveSession({ force: true }, false).catch(() => false);
    }, cooldownMs);
  }

  async function reconnectActiveSession({ force = false } = {}, allowRetry = true) {
    if (disposed || !connected.value) return false;
    if (!hasActiveSession()) return false;
    if (reconnectPromise.value) return reconnectPromise.value;
    const now = nowMs();
    if (!force && now - lastReconnectAttemptAt.value < cooldownMs) return;
    lastReconnectAttemptAt.value = now;
    clearTimeout(retryTimer);
    retryTimer = null;
    const session = activeSession.value;
    try {
      reconnectPromise.value = handleReconnect();
      const result = await reconnectPromise.value;
      if (result === false) failedSessions.value.add(session);
      else failedSessions.value.delete(session);
      return result;
    } catch (error) {
      failedSessions.value.add(session);
      throw error;
    } finally {
      reconnectPromise.value = null;
      if (allowRetry && failedSessions.value.has(session)) scheduleRetry(session);
    }
  }

  function handleBrowserReconnectSignal() {
    if (document.visibilityState && document.visibilityState !== "visible") return;
    reconnectActiveSession();
  }

  function setupListeners() {
    if (frontendConfig.reconnect.listenOnline) {
      window.addEventListener("online", handleBrowserReconnectSignal);
    }
    if (frontendConfig.reconnect.listenWindowFocus) {
      window.addEventListener("focus", handleBrowserReconnectSignal);
    }
    if (frontendConfig.reconnect.listenVisibilityChange) {
      document.addEventListener("visibilitychange", handleBrowserReconnectSignal);
    }
  }

  function removeListeners() {
    if (frontendConfig.reconnect.listenOnline) {
      window.removeEventListener("online", handleBrowserReconnectSignal);
    }
    if (frontendConfig.reconnect.listenWindowFocus) {
      window.removeEventListener("focus", handleBrowserReconnectSignal);
    }
    if (frontendConfig.reconnect.listenVisibilityChange) {
      document.removeEventListener("visibilitychange", handleBrowserReconnectSignal);
    }
  }

  onMounted(() => {
    setupListeners();
  });

  onBeforeUnmount(() => {
    disposed = true;
    clearTimeout(retryTimer);
    removeListeners();
  });
  return {
    reconnecting: computed(() => reconnectPromise.value !== null),
    reconnectFailed: computed(() => failedSessions.value.has(activeSession.value)),
    reconnectActiveSession,
    handleBrowserReconnectSignal,
  };
}
