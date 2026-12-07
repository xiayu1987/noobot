/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { rm } from "@noobot/shared/file-system";
import path from "node:path";
import { WORKFLOW_DATA_SCOPE, resolveWorkflowDataRelativePath } from "../core/constants.js";
import { isCanonicalText } from "@noobot/shared/value";

export async function cleanupWorkflowBySessionIds(basePath, sessionIds, signal) {
  if (!(signal instanceof AbortSignal)) throw new TypeError("workflow cleanup requires a signal");
  signal.throwIfAborted();
  if (!isCanonicalText(basePath) || !Array.isArray(sessionIds)) {
    throw new TypeError("workflow cleanup requires basePath and sessionIds");
  }
  const targets = sessionIds.map((sessionId) =>
    path.resolve(basePath, resolveWorkflowDataRelativePath(WORKFLOW_DATA_SCOPE.SESSION, sessionId)),
  );
  for (const target of targets) {
    signal.throwIfAborted();
    await rm(target, { recursive: true, force: true });
    signal.throwIfAborted();
  }
}
