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
  getReplayHydrationPromise,
  setReplayHydrationPromise,
}) {
  const existingPromise = getReplayHydrationPromise();
  if (existingPromise) return existingPromise;
  const sessionId = activeSession.value?.sessionId;
  if (!sessionId) return false;
  const hydrationPromise = (async () => {
    try {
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
    } finally {
      setReplayHydrationPromise(null);
    }
  })();
  setReplayHydrationPromise(hydrationPromise);
  return hydrationPromise;
}
