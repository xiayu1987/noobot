/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  createEmptyTurnLifecycle,
  isDialogAnchorMessageRecord,
  resolveSessionAutoTitle,
  resolveSessionMessageRecordDialogProcessId,
} from "@noobot/session-protocol";
import { SESSION_CALLER } from "@noobot/shared/session-caller";
import { text } from "@noobot/shared/value";

export function registerDialogOrderMessage(dialogOrder, message) {
  const dialogProcessId = resolveSessionMessageRecordDialogProcessId(message);
  if (!dialogProcessId) return dialogOrder;
  const anchorUid = isDialogAnchorMessageRecord(message) ? text(message.messageUid) : "";
  const index = dialogOrder.findIndex((entry) => entry.dialogProcessId === dialogProcessId);
  if (index >= 0) {
    if (!anchorUid || dialogOrder[index].userMessageUid) return dialogOrder;
    return dialogOrder.map((entry, entryIndex) =>
      entryIndex === index ? { ...entry, userMessageUid: anchorUid } : entry,
    );
  }
  const dialogOrdinal =
    dialogOrder.reduce((max, entry) => Math.max(max, entry.dialogOrdinal), 0) + 1;
  return [
    ...dialogOrder,
    {
      dialogProcessId,
      turnScopeId: text(message.turnScopeId),
      userMessageUid: anchorUid,
      dialogOrdinal,
    },
  ];
}

function registerSessionMessageFacts(session, message) {
  session.dialogOrder = registerDialogOrderMessage(session.dialogOrder, message);
  if (session.autoTitle) return;
  const autoTitle = resolveSessionAutoTitle(message);
  if (autoTitle) session.autoTitle = autoTitle;
}

export function createTestSessionRequiredFields() {
  return {
    parentSessionId: "",
    caller: SESSION_CALLER.USER,
    modelAlias: "",
    selectedConnectorIds: [],
    messages: [],
    sessionArtifactEvents: [],
    backgroundTasks: [],
    dialogOrder: [],
    turnTimings: [],
    turnLifecycle: createEmptyTurnLifecycle(),
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

export function applySessionMessageFacts(session) {
  for (const message of session.messages) registerSessionMessageFacts(session, message);
  return session;
}
