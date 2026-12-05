/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { resolveMessageViewKey } from "@noobot/event-protocol/message-event";
import { isSessionDisplaySnapshotCurrent } from "@noobot/session-protocol/session-detail";
import { sessionDisplayNextCursor } from "@noobot/session-protocol/session-reader";
import { continueMessageEventStates } from "../../../chat/model/messageEventState.js";
import { mergeCanonicalSessionDetail } from "../../../chat/model/sessionDetailMerge.js";
import { findVisibleLastMessage } from "../../../chat/model/messageModel.js";
import { confirmSessionIdentity } from "../../../chat/model/sessionIdentity.js";
import { revokeMessagePreviewUrls } from "./sessionRecords.js";
import { applyLatestSessionAggregateVersion } from "../../../chat/runtime/engine/sessionAggregateVersionManager.js";

export function createSessionDisplayApplicator({ chatStore, makeViewMessage }) {
  function applySessionDetail(sessionItem, window) {
    const snapshot = window.start;
    if (sessionItem.isUnavailable || !isSessionDisplaySnapshotCurrent(snapshot, sessionItem))
      return false;
    const rows = [...window.messages];
    const keys = new Set(rows.map(resolveMessageViewKey));
    for (const row of snapshot.replayPresentations) {
      if (!keys.has(resolveMessageViewKey(row))) rows.push(row);
    }
    const previous = new Map(sessionItem.messages.map((row) => [resolveMessageViewKey(row), row]));
    const incoming = rows.map((row) => {
      const view = makeViewMessage(row, { sessionId: snapshot.sessionId });
      const observed = previous.get(resolveMessageViewKey(row));
      if (
        observed?.contentState === "loaded" &&
        observed.contentReference === row.contentReference &&
        Object.hasOwn(row, "contentReference")
      ) {
        view.content = observed.content;
        view.contentState = "loaded";
      }
      return view;
    });
    const { messages } = mergeCanonicalSessionDetail(
      { sessionId: snapshot.sessionId, messages: sessionItem.messages },
      { sessionId: snapshot.sessionId, messages: incoming },
      { replaceFields: ["messages"] },
    );
    continueMessageEventStates(sessionItem.messages, messages);
    revokeMessagePreviewUrls(sessionItem.messages);
    confirmSessionIdentity({ sessionItem, sessionId: snapshot.sessionId });
    applyLatestSessionAggregateVersion(sessionItem, snapshot);
    chatStore.applyTurnTimingSnapshot({
      sessionId: snapshot.sessionId,
      turnTimings: snapshot.turnTimings,
    });
    Object.assign(sessionItem, {
      knownGeneration: snapshot.generation,
      turnLifecycleSnapshot: snapshot.turnLifecycleSnapshot,
      createdAt: snapshot.createdAt,
      updatedAt: snapshot.updatedAt,
      title: snapshot.title,
      displaySnapshot: snapshot,
      messages,
      messageCount: snapshot.stats.messageCount,
      lastMessage: findVisibleLastMessage(messages),
      hasOlderMessages: sessionDisplayNextCursor(window.page, "backward") !== null,
      hasNewerMessages: window.newerPage !== null && window.newerPage.nextCursor !== null,
      loaded: true,
    });
    return true;
  }
  return { applySessionDetail };
}
