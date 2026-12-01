/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import path from "node:path";
import { createStorageFileLock } from "@noobot/storage-engine/file-lock";
import { withStorageCleanup } from "@noobot/storage-engine/durable-file";
import { createSessionMutationBusyError } from "@noobot/session-protocol/errors";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { WORKSPACE_LAYOUT } from "@noobot/workspace-protocol/layout";
import { createWorkspaceNotInitializedError } from "@noobot/workspace-protocol/session-store";
import { text } from "@noobot/shared/value";

export function resolveSessionEventWorkspace({ workspaceRoot, userId }) {
  const root = text(workspaceRoot);
  const id = text(userId);
  if (!root || !id)
    throw new TypeError("workspace session location requires workspaceRoot and userId");
  return path.join(path.resolve(root), id);
}

async function withPublication(workspacePath, shared, run) {
  const { lockTimeoutMs, lockPollIntervalMs } = TIME_THRESHOLDS.fileMutation;
  const lock = createStorageFileLock({
    timeoutMs: lockTimeoutMs,
    pollMs: lockPollIntervalMs,
    missingError: () =>
      createWorkspaceNotInitializedError(
        path.join(workspacePath, WORKSPACE_LAYOUT.SESSION_TREE_FILE),
      ),
    busyError: () => createSessionMutationBusyError("Session runtime events are in use"),
    identityError: () => new Error("Session event publication lock identity changed"),
  });
  const handle = await lock.acquire(
    path.join(workspacePath, WORKSPACE_LAYOUT.SESSION_EVENT_PUBLICATION_LOCK_FILE),
    { create: true, shared },
  );
  return withStorageCleanup(run, () => handle.close());
}

export function withSessionEventRetirement(workspacePath, run) {
  return withPublication(workspacePath, false, run);
}

export function withSessionEventPublications(workspaceRoot, records, run) {
  const workspaces = [
    ...new Set(
      records.map(({ userId }) => resolveSessionEventWorkspace({ workspaceRoot, userId })),
    ),
  ].sort();
  const lockAt = (index) =>
    index === workspaces.length
      ? run()
      : withPublication(workspaces[index], true, () => lockAt(index + 1));
  return lockAt(0);
}
