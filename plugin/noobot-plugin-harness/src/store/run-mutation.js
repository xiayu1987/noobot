/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { withDescriptorLock } from "@noobot/platform-compatibility/descriptor-lock";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { readWorkspaceSessionDeletionState } from "@noobot/workspace-protocol/session-store";
import { WORKSPACE_LAYOUT, isWorkspacePathSegment } from "@noobot/workspace-protocol";
import { isPlainObject } from "@noobot/shared/value";
import { resolveHarnessRunsRelativePath } from "../core/constants.js";

const mutationQueues = new Map();

export function harnessRunsDirectory(basePath) {
  return path.resolve(basePath, resolveHarnessRunsRelativePath());
}

export function manifestSessionIds(manifest) {
  const parentSessionId = manifest?.parentSessionId ?? "";
  if (
    !isPlainObject(manifest) ||
    !isWorkspacePathSegment(manifest.sessionId) ||
    (parentSessionId !== "" && !isWorkspacePathSegment(parentSessionId))
  ) {
    throw new TypeError("harness run requires valid session ownership");
  }
  return parentSessionId === "" ? [manifest.sessionId] : [manifest.sessionId, parentSessionId];
}

export async function withHarnessRunsMutation(basePath, operation, { signal } = {}) {
  const directory = path.dirname(harnessRunsDirectory(basePath));
  const { lockTimeoutMs, lockPollIntervalMs } = TIME_THRESHOLDS.fileMutation;
  const deadline = performance.now() + lockTimeoutMs;
  const timeoutError = () =>
    Object.assign(new Error("Harness runs mutation lock timed out"), {
      code: "HARNESS_RUNS_BUSY",
    });
  const previous = mutationQueues.get(directory) ?? Promise.resolve();
  let release;
  const reservation = new Promise((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => reservation);
  mutationQueues.set(directory, tail);
  const waiting = new AbortController();
  try {
    signal?.throwIfAborted();
    await Promise.race([
      previous,
      delay(lockTimeoutMs, undefined, {
        signal: signal ? AbortSignal.any([signal, waiting.signal]) : waiting.signal,
      }).then(() => {
        throw timeoutError();
      }),
    ]);
    waiting.abort();
    signal?.throwIfAborted();
    await fs.mkdir(directory, { recursive: true });
    const handle = await fs.open(path.join(directory, ".runs-mutation.lock"), "a+", 0o600);
    return await withDescriptorLock(
      handle,
      { deadline, pollMs: lockPollIntervalMs, signal, timeoutError },
      operation,
    );
  } finally {
    waiting.abort();
    release();
    void tail.then(() => {
      if (mutationQueues.get(directory) === tail) mutationQueues.delete(directory);
    });
  }
}

export async function findDeletedRunSession(run) {
  const { sessions } = await readWorkspaceSessionDeletionState({
    file: path.join(run.basePath, WORKSPACE_LAYOUT.SESSION_TOMBSTONE_FILE),
    readFile: fs.readFile,
  });
  return manifestSessionIds(run).find((id) => Object.hasOwn(sessions, id));
}
