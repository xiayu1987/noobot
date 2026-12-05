/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { dirname, relative, sep } from "node:path";
import { TURN_EVENT, TURN_PHASE } from "@noobot/session-protocol";
import { SESSION_CALLER } from "@noobot/shared/session-caller";
import { createAcceptedAgentExecution } from "../helpers/accepted-run-identity.js";
import { observeStorageIo } from "../helpers/storage-io-observation.js";
import { partitionRepositoryPerformanceFixture } from "../helpers/partition-repository-performance-fixture.js";

test("cold execution point lookup never opens unrelated sessions", async (t) => {
  const fixture = await partitionRepositoryPerformanceFixture(t);
  const userId = "u1";
  const turnScopeId = "execution-io-turn";
  const identity = createAcceptedAgentExecution(turnScopeId, "s1");
  const commandId = "accept-execution-io-turn";
  const accepted = await fixture.services.session.applyTurnLifecycleEvent({
    ...identity,
    userId,
    persistenceScope: null,
    turnScopeId,
    presentationMessageId: "execution-io-presentation",
    commandId,
    causationId: commandId,
    eventType: TURN_EVENT.ACTION_ACCEPTED,
    phase: TURN_PHASE.ACTION,
    action: "send",
    expectedRevision: 0,
    sessionCaller: SESSION_CALLER.USER,
    userMessage: { content: "execution IO", userMessageId: "um_io", messageOrigin: "natural" },
  });
  assert.equal(accepted.applied, true);

  let sessionCount = 1;
  for (const total of [1, 8, 32]) {
    while (sessionCount < total) {
      await fixture.services.session.createSession({
        userId,
        sessionId: `unrelated-${sessionCount}`,
        parentSessionId: "",
        caller: SESSION_CALLER.USER,
        persistenceScope: null,
      });
      sessionCount += 1;
    }
    await fixture.reopen();
    const { repository, session } = fixture.services;
    const base = repository.pathResolver.resolveBasePath(userId);
    const sessionRoot = relative(base, dirname(fixture.scope.sessionDir));
    const { result, work } = await observeStorageIo(base, () =>
      session.getExecution({ userId, executionId: identity.executionId }),
    );
    assert.equal(result.found, true);
    assert.equal(result.execution.executionId, identity.executionId);
    assert.equal(result.execution.sessionId, identity.sessionId);
    assert.equal(result.execution.revision, accepted.turn.revision);
    const { openCalls, readBytes, syncCalls, writeBytes } = work;
    const unrelatedSessionsOpened = new Set();
    const prefix = `${sessionRoot}${sep}unrelated-`;
    for (const file of work.openAttemptsByPath.keys()) {
      if (file.startsWith(prefix))
        unrelatedSessionsOpened.add(file.slice(prefix.length).split(sep)[0]);
    }
    assert.equal(unrelatedSessionsOpened.size, 0);
    t.diagnostic(
      JSON.stringify({
        sessionCount,
        unrelatedSessionsOpened: unrelatedSessionsOpened.size,
        openCalls,
        readBytes,
        syncCalls,
        writeBytes,
      }),
    );
  }
});
