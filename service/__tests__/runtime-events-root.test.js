/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { access } from "node:fs/promises";
import path from "node:path";
import { SESSION_CALLER } from "@noobot/shared/session-caller";
import { partitionReaderAccess } from "../../agent/__tests__/helpers/partition-reader-fixture.js";
import { getFsAdapter, setFsAdapter } from "../../agent/src/shared/storage/fs-adapter.js";
import { openRestartProjectionSession } from "./restart-execution-log-projection.test-helpers.js";
import {
  initializeUserRuntimeDirectories,
  sessionDirPath,
  withRuntimeEventsRoot,
} from "./runtime-events-root.test-helpers.js";

test("temporary workspace retires pending snapshot releases before removing storage", async () => {
  const previous = getFsAdapter();
  let workspace;
  let releaseAttempts = 0;
  const failure = new Error("interrupted snapshot release");
  try {
    await withRuntimeEventsRoot("noobot-root-release-", async (workspaceRoot) => {
      workspace = workspaceRoot;
      const userId = "release-user";
      const sessionId = "release-session";
      await initializeUserRuntimeDirectories(workspaceRoot, userId);
      await openRestartProjectionSession(workspaceRoot).createSession({
        userId,
        sessionId,
        parentSessionId: "",
        caller: SESSION_CALLER.USER,
        persistenceScope: null,
      });
      const sessionDir = await sessionDirPath(workspaceRoot, userId, sessionId);
      const reader = await partitionReaderAccess.open({
        sessionDir,
        sessionId,
        parentSessionId: "",
      });
      setFsAdapter({
        ...previous,
        async rm(file, ...args) {
          if (path.dirname(file) === path.join(sessionDir, "retentions")) {
            releaseAttempts += 1;
            if (releaseAttempts === 1) throw failure;
          }
          return previous.rm(file, ...args);
        },
      });
      await assert.rejects(reader[Symbol.asyncDispose](), (error) => {
        assert.equal(error.code, "SESSION_SNAPSHOT_RELEASE_UNCERTAIN");
        return error.cause === failure;
      });
    });
    assert.equal(releaseAttempts, 2);
    await assert.rejects(access(workspace), { code: "ENOENT" });
  } finally {
    setFsAdapter(previous);
  }
});
