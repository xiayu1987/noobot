/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { ref, watch } from "vue";
import { scrollToChatMessageNavigatorItem } from "../state/chatMessageNavigatorState.js";
import { resolveChatMessageNavTarget } from "../state/chatMessageNavItemsState.js";
import { isCanonicalText } from "@noobot/shared/value";
import { resolveMessageViewKey } from "@noobot/event-protocol/message-event";
import { matchesSessionDetailNavigation } from "@noobot/session-protocol/session-detail";

export const EMPTY_ROUTED_TURN = Object.freeze({ sessionId: "", turnScopeId: "" });

export function createPendingMessageNavigation({
  activeSession,
  activeSessionId,
  messageListPanelRef,
  chatMessageNavItems,
  routedTurnScopeId,
  currentMessageAnchorId,
}) {
  const pendingNavigation = ref(null);

  function requestMessageNavigation({ sessionId, turnScopeId }) {
    if (!isCanonicalText(sessionId)) {
      throw new TypeError("requestMessageNavigation requires sessionId");
    }
    if (typeof turnScopeId !== "string") {
      throw new TypeError("requestMessageNavigation requires turnScopeId string");
    }
    pendingNavigation.value = { sessionId, turnScopeId };
  }

  function requestSessionNavigation(sessionId) {
    requestMessageNavigation({ sessionId, turnScopeId: "" });
  }

  function requestTurnNavigation({ sessionId, turnScopeId }) {
    if (!isCanonicalText(turnScopeId)) {
      throw new TypeError("requestTurnNavigation requires turnScopeId");
    }
    requestMessageNavigation({ sessionId, turnScopeId });
  }

  function settlePendingNavigation() {
    const request = pendingNavigation.value;
    if (request === null) return;
    if (request.sessionId !== activeSessionId.value) {
      pendingNavigation.value = null;
      return;
    }
    const messageListPanel = messageListPanelRef.value;
    if (messageListPanel === null || activeSession.value === null) return;
    if (activeSession.value.loaded !== true) return;

    let turnScopeId = request.turnScopeId;
    let anchor;
    if (turnScopeId === "") {
      const snapshot = activeSession.value.displaySnapshot;
      if (!matchesSessionDetailNavigation(snapshot, routedTurnScopeId.value || undefined)) return;
      if (snapshot?.navigation !== undefined) {
        turnScopeId = snapshot.messages[0].turnScopeId;
        anchor = resolveMessageViewKey(snapshot.messages[0]);
      }
    }
    const item = resolveChatMessageNavTarget(chatMessageNavItems.value, turnScopeId, anchor);
    if (turnScopeId && item === null) return;
    pendingNavigation.value = null;
    if (item === null) return;
    scrollToChatMessageNavigatorItem({ item, currentMessageAnchorId, messageListPanel });
  }

  watch(
    [
      pendingNavigation,
      activeSessionId,
      () => activeSession.value?.loaded,
      () => activeSession.value?.displaySnapshot,
      routedTurnScopeId,
      messageListPanelRef,
      chatMessageNavItems,
    ],
    settlePendingNavigation,
    { flush: "post" },
  );

  return { requestSessionNavigation, requestTurnNavigation };
}
