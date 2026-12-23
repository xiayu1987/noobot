/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import {
  AGENT_TRANSPORT_EVENT,
  SESSION_EVENT,
  SESSION_SUBSCRIPTION,
} from "@noobot/agent-transport-protocol";
import { TASK_HANDOFF } from "@noobot/session-protocol";

export function createSessionEventRouter({ connect, current, owner, fail, timeoutMs }) {
  let scope, readySocket, timer, recoveryTimer;
  let serial = 0;
  let failedSubscription = null;
  let failures = 0;
  let denied = false;
  function send(ws, sessionId) {
    try {
      ws.send(
        JSON.stringify({ action: SESSION_SUBSCRIPTION, sessionId, subscriptionId: ++serial }),
      );
    } catch {
      fail(ws);
    }
  }
  function restore() {
    clearTimeout(recoveryTimer);
    clearTimeout(timer);
    if (!scope || scope.owner !== owner()) return;
    const ws = connect();
    if (!ws) return;
    timer = setTimeout(() => {
      if (ws === current()) fail(ws);
    }, timeoutMs);
    if (ws !== readySocket) return;
    scope.sequence = null;
    scope.begin();
    send(ws, scope.sessionId);
  }
  function recover() {
    if (globalThis.document?.visibilityState === "hidden") return;
    clearTimeout(recoveryTimer);
    recoveryTimer = setTimeout(restore, TIME_THRESHOLDS.client.sessionEventResumeDebounceMs);
  }
  function retry() {
    const { sessionEventRetryMaxMs, sessionEventRetryBaseMs } = TIME_THRESHOLDS.client;
    timer = setTimeout(
      restore,
      Math.min(sessionEventRetryMaxMs, sessionEventRetryBaseMs * 2 ** failures++),
    );
  }
  function rejectSubscription(status) {
    failedSubscription = serial;
    clearTimeout(recoveryTimer);
    clearTimeout(timer);
    if ([401, 403, 404, 410].includes(status)) {
      denied = true;
      scope.begin();
      scope.apply(SESSION_EVENT.SNAPSHOT, { tasks: [] });
    }
    if (!failures) scope.error(status);
    if (status >= 500 || [408, 429].includes(status)) retry();
  }
  function closed(ws) {
    if (readySocket && ws !== readySocket) return;
    readySocket = null;
    clearTimeout(recoveryTimer);
    clearTimeout(timer);
    if (scope) retry();
  }
  function ready(ws) {
    if (ws !== current() || ws === readySocket) return;
    readySocket = ws;
    restore();
  }
  function release() {
    clearTimeout(recoveryTimer);
    clearTimeout(timer);
    const subscribed = scope && readySocket && readySocket === current();
    scope = null;
    if (subscribed) send(readySocket, "");
    globalThis.window?.removeEventListener("online", recover);
    globalThis.window?.removeEventListener("noobot:resume", recover);
    globalThis.document?.removeEventListener("visibilitychange", recover);
  }
  function subscribeSessionEvents(next) {
    release();
    scope = next;
    denied = false;
    failures = 0;
    globalThis.window?.addEventListener("online", recover);
    globalThis.window?.addEventListener("noobot:resume", recover);
    globalThis.document?.addEventListener("visibilitychange", recover);
    restore();
    return () => {
      if (scope === next) release();
    };
  }
  function route(ws, { event, data, channelSessionId }) {
    if (event !== AGENT_TRANSPORT_EVENT.SESSION && event !== TASK_HANDOFF) return false;
    if (!scope || ws !== current() || scope.owner !== owner() || data.sessionId !== scope.sessionId)
      return true;
    if (event === TASK_HANDOFF) {
      if (!denied && channelSessionId === scope.sessionId && data.task.userId === scope.owner)
        scope.apply(TASK_HANDOFF, data.task);
      return true;
    }
    if (ws !== readySocket || data.subscriptionId !== serial || serial === failedSubscription)
      return true;
    applySessionEvent(data);
    return true;
  }
  function applySessionEvent({ type, payload, sequence }) {
    if (type === SESSION_EVENT.ERROR) {
      rejectSubscription(payload.status);
      return;
    }
    if (type === SESSION_EVENT.SNAPSHOT) {
      if (scope.sequence !== null) return;
      denied = false;
      clearTimeout(recoveryTimer);
      clearTimeout(timer);
      failures = 0;
    } else {
      if (scope.sequence !== null && sequence <= scope.sequence) return;
      if (scope.sequence === null || sequence !== scope.sequence + 1) {
        restore();
        return;
      }
    }
    scope.sequence = sequence;
    scope.apply(type, payload);
  }
  return { subscribeSessionEvents, ready, closed, release, route };
}
