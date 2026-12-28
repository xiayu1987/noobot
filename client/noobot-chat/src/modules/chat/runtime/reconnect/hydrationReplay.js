/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  logResendDebug,
  summarizeDebugMessages,
} from "../../../debug/loggers/resendDebugLogger.js";

export async function renderActiveSessionBeforeReplay({
  activeSession,
  chatList,
  hydrationsBySession,
}) {
  const sessionId = activeSession.value?.sessionId;
  if (!sessionId) return false;
  const existing = hydrationsBySession.get(sessionId);
  if (existing) return existing;
  const hydrationPromise = (async () => {
    const detail = await chatList.fetchSessionDetail(sessionId);
    const currentActiveSessionId = activeSession.value?.sessionId;
    if (detail === null || currentActiveSessionId !== sessionId) {
      logResendDebug("hydration.detail.rejected", () => ({
        sessionId,
        currentActiveSessionId,
        reason: detail === null ? "request_superseded" : "active_session_changed",
      }));
      return false;
    }
    logResendDebug("hydration.detail.apply.after", () => ({
      sessionId,
      messages: summarizeDebugMessages(activeSession.value.messages),
    }));
    return true;
  })();
  hydrationsBySession.set(sessionId, hydrationPromise);
  try {
    return await hydrationPromise;
  } finally {
    hydrationsBySession.delete(sessionId);
  }
}
