/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isCanonicalText, isPlainObject } from "@noobot/shared/value";
import { SESSION_ERROR_CODE } from "../errors.js";

function invalidBranchDialog(message) {
  return Object.assign(new TypeError(message), {
    code: SESSION_ERROR_CODE.SESSION_DETAIL_PAYLOAD_INVALID,
  });
}

function captureBranchDialogs(entries, roots, sessionId) {
  const graph = { parentByDialog: new Map(), sessionByDialog: new Map(), roots };
  for (const entry of entries) {
    if (!isPlainObject(entry) || !isCanonicalText(entry.sessionId))
      throw invalidBranchDialog("Branch detail requires canonical session identities");
    if (entry.sessionId === sessionId) continue;
    if (!Array.isArray(entry.messages))
      throw invalidBranchDialog("Branch detail requires committed messages");
    for (const message of entry.messages) recordBranchDialog(graph, entry.sessionId, message);
  }
  return graph.parentByDialog;
}

function recordBranchDialog(
  { parentByDialog, sessionByDialog, roots },
  sessionId,
  { dialogProcessId, parentDialogProcessId },
) {
  if (isCanonicalText(dialogProcessId)) {
    const owner = sessionByDialog.get(dialogProcessId);
    if (roots.has(dialogProcessId) || (owner !== undefined && owner !== sessionId))
      throw invalidBranchDialog(`Conflicting session for dialog ${dialogProcessId}`);
    sessionByDialog.set(dialogProcessId, sessionId);
  }
  if (parentDialogProcessId === undefined || parentDialogProcessId === "") return;
  if (!isCanonicalText(dialogProcessId) || !isCanonicalText(parentDialogProcessId))
    throw invalidBranchDialog("Branch detail requires canonical parent dialog identities");
  const previous = parentByDialog.get(dialogProcessId);
  if (previous !== undefined && previous !== parentDialogProcessId)
    throw invalidBranchDialog(`Conflicting parent dialog for ${dialogProcessId}`);
  parentByDialog.set(dialogProcessId, parentDialogProcessId);
}

function resolveBranchDialog(start, parentByDialog, resolved) {
  if (resolved.has(start)) return resolved.get(start);
  let current = start;
  const path = new Set();
  while (current !== undefined && !resolved.has(current)) {
    if (path.has(current)) throw invalidBranchDialog(`Parent dialog cycle at ${current}`);
    path.add(current);
    current = parentByDialog.get(current);
  }
  const root = resolved.get(current);
  for (const dialog of path) resolved.set(dialog, root);
  return root;
}

export function selectBranchDialogMessages({ sessionId, rootDialogProcessIds, sessions }) {
  const roots = new Set(rootDialogProcessIds);
  const parentByDialog = captureBranchDialogs(sessions, roots, sessionId);
  const resolved = new Map();
  for (const root of roots) resolved.set(root, root);
  for (const dialog of parentByDialog.keys()) resolveBranchDialog(dialog, parentByDialog, resolved);
  const result = new Map();
  for (const entry of sessions) {
    if (entry.sessionId === sessionId) continue;
    appendBranchMessages(entry, resolved, result);
  }
  return result;
}

function appendBranchMessages({ sessionId, messages }, resolved, result) {
  for (const message of messages) {
    const root = resolved.get(message.parentDialogProcessId);
    if (root === undefined) continue;
    const match = { sessionId, message };
    const group = result.get(root);
    if (group === undefined) result.set(root, [match]);
    else group.push(match);
  }
}
