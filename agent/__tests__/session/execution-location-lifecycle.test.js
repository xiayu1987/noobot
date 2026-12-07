/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { access, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative, sep } from "node:path";
import { TURN_EVENT, TURN_PHASE } from "@noobot/session-protocol";
import {
  EXECUTION_LOCATION_COLLECTIONS,
  executionLocationClaimKey,
} from "@noobot/session-protocol/execution-location-index";
import { WORKSPACE_LAYOUT } from "@noobot/workspace-protocol";
import { getFsAdapter, setFsAdapter } from "@noobot/storage-engine/fs-adapter";
import { STORAGE_RECORD_STORE } from "@noobot/storage-protocol";
import {
  executionLocationStoreRoot,
  withWorkspaceExecutionLocations,
} from "../../src/session/partition-storage/workspace-execution-location-store.js";
import {
  assertWorkspaceStorageReady,
  upgradeWorkspaceLayout,
} from "../../src/workspace-lifecycle/sections.js";
import { createAcceptedAgentExecution } from "../helpers/accepted-run-identity.js";
import { executeEmptySessionCleanup } from "../helpers/session-services.js";
import { partitionRepositoryPerformanceFixture } from "../helpers/partition-repository-performance-fixture.js";
import { observeStorageIo } from "../helpers/storage-io-observation.js";
import { startExecutionLocationProcess } from "../helpers/execution-location-process.js";

async function executionFixture(t) {
  const fixture = await partitionRepositoryPerformanceFixture(t);
  const identity = await acceptExecution(fixture, "s1", "location-turn");
  const base = fixture.services.repository.pathResolver.resolveBasePath("u1");
  return { fixture, base, request: { userId: "u1", executionId: identity.executionId } };
}

test("independent branch deletion keeps retired executions invisible to queries and later writes", async (t) => {
  const { fixture, base, request } = await executionFixture(t);
  await fixture.services.runtime.close();
  const worker = await startExecutionLocationProcess(t, {
    mode: "delete",
    workspaceRoot: dirname(base),
    root: fixture.scope.sessionDir,
  });
  assert.equal(await worker.message(), "paused");
  await fixture.reopen();
  for (const method of ["getExecution", "getExecutionChildren", "getExecutionTree"])
    assert.equal((await fixture.services.session[method](request)).found, false);
  const rejected = await fixture.services.session.applyTurnLifecycleEvent({
    ...createAcceptedAgentExecution("after-deletion", "s1"),
    userId: "u1",
    persistenceScope: null,
    turnScopeId: "after-deletion",
    presentationMessageId: "after-deletion-presentation",
    commandId: "after-deletion-command",
    causationId: "after-deletion-command",
    eventType: TURN_EVENT.ACTION_ACCEPTED,
    phase: TURN_PHASE.ACTION,
    action: "send",
    expectedRevision: 0,
    sessionCaller: "user",
    userMessage: { content: "deleted", userMessageId: "um_deleted", messageOrigin: "natural" },
  });
  assert.equal(rejected.applied, false);
  assert.equal(rejected.reason, "session_deleted");
  const result = worker.message();
  worker.child.send("resume");
  assert.equal(await result, true);
  assert.equal((await worker.exited)[0], 0);
  await fixture.reopen();
  assert.equal((await fixture.services.session.getExecution(request)).found, false);
});

async function acceptExecution(fixture, sessionId, turnScopeId, lineage = {}) {
  const identity = { ...createAcceptedAgentExecution(turnScopeId, sessionId), ...lineage };
  const commandId = `accept-${sessionId}-${turnScopeId}`;
  const accepted = await fixture.services.session.applyTurnLifecycleEvent({
    ...identity,
    userId: "u1",
    persistenceScope: null,
    turnScopeId,
    presentationMessageId: `presentation-${turnScopeId}`,
    commandId,
    causationId: commandId,
    eventType: TURN_EVENT.ACTION_ACCEPTED,
    phase: TURN_PHASE.ACTION,
    action: "send",
    expectedRevision: 0,
    sessionCaller: "user",
    userMessage: { content: "location", userMessageId: "um_location", messageOrigin: "natural" },
  });
  assert.equal(accepted.applied, true);
  return identity;
}

for (const boundary of ["index", "layout-state"])
  test(`v58 migration retries after interrupted ${boundary} publication`, async (t) => {
    const { fixture, base, request } = await executionFixture(t);
    await fixture.services.runtime.close();
    const stateFile = join(base, WORKSPACE_LAYOUT.LAYOUT_STATE_FILE);
    await writeFile(stateFile, JSON.stringify({ version: 57 }));
    const target = boundary === "index" ? executionLocationStoreRoot(base) : stateFile;
    const failure = Object.assign(new Error("injected publication interruption"), { code: "EIO" });
    const adapter = getFsAdapter();
    let interrupted = false;
    setFsAdapter({
      ...adapter,
      async rename(source, destination) {
        if (destination === target) {
          interrupted = true;
          throw failure;
        }
        return adapter.rename(source, destination);
      },
    });
    const options = {
      base,
      scopedSessionRoots: [],
      backupBase: join(base, "backups"),
      targetStorageBudget: fixture.storageBudget,
    };
    try {
      const [upgrade] = await upgradeWorkspaceLayout(options);
      assert.equal(upgrade.failed.code, failure.code);
      assert.equal(interrupted, true);
    } finally {
      setFsAdapter(adapter);
    }
    assert.equal(JSON.parse(await readFile(stateFile, "utf8")).version, 57);
    await assert.rejects(assertWorkspaceStorageReady(base, "u1"));
    const [completed, counting] = await upgradeWorkspaceLayout(options);
    assert.equal(completed.id, "execution-locations-v58");
    assert.equal(Object.hasOwn(completed, "failed"), false);
    assert.equal(counting.id, "session-thinking-detail-count-v59");
    assert.equal(counting.failed, undefined);
    assert.equal(JSON.parse(await readFile(stateFile, "utf8")).version, 59);
    await assertWorkspaceStorageReady(base, "u1");
    assert.deepEqual(await upgradeWorkspaceLayout(options), []);
    await fixture.reopen();
    assert.equal((await fixture.services.session.getExecution(request)).found, true);
  });

test("branch deletion resumes after retiring execution claims and staging the journal", async (t) => {
  const { fixture, base, request } = await executionFixture(t);
  const adapter = getFsAdapter();
  let staged;
  const failure = Object.assign(new Error("injected deletion interruption"), { code: "EIO" });
  setFsAdapter({
    ...adapter,
    async rename(source, target) {
      const result = await adapter.rename(source, target);
      if (source === fixture.scope.sessionDir) {
        staged = target;
        throw failure;
      }
      return result;
    },
  });
  const removeBranch = () =>
    fixture.services.runtime.sessionTreeService.deleteSessionBranch(
      { userId: "u1", sessionIds: ["s1"] },
      executeEmptySessionCleanup,
    );
  try {
    await assert.rejects(removeBranch(), (error) => error === failure);
  } finally {
    setFsAdapter(adapter);
  }
  assert.ok(staged);
  await access(staged);
  const { execution } = EXECUTION_LOCATION_COLLECTIONS;
  await withWorkspaceExecutionLocations(base, async (store) => {
    assert.equal(await store.get(execution, request.executionId), null);
  });
  await fixture.reopen();
  assert.equal((await fixture.services.session.getExecution(request)).found, false);
  assert.equal((await removeBranch()).ok, true);
  await assert.rejects(access(staged), { code: "ENOENT" });
  assert.equal((await fixture.services.session.getExecution(request)).found, false);
});

for (const field of ["parentExecutionId", "rootExecutionId"])
  test(`query rejects locator ${field} that disagrees with the journal`, async (t) => {
    const { fixture, base, request } = await executionFixture(t);
    const directory = relative(base, fixture.scope.sessionDir).split(sep).join("/");
    const key = executionLocationClaimKey(directory, "location-turn");
    await withWorkspaceExecutionLocations(base, async (store) => {
      const { claims } = EXECUTION_LOCATION_COLLECTIONS;
      const claim = await store.get(claims, key);
      await store.commit([
        {
          collection: claims,
          key,
          type: "replace",
          value: {
            ...claim,
            [field]: "agent:incorrect",
          },
        },
      ]);
    });
    const result = await fixture.services.session.getExecution(request);
    assert.equal(result.reason, "execution_query_incomplete");
    assert.equal(result.unreadableSessions[0].code, "SESSION_STORAGE_IDENTITY");
  });

for (const damage of ["missing", "json", "schema"])
  test(`execution queries report ${damage} locator without rebuilding or opening sessions`, async (t) => {
    const { fixture, base, request } = await executionFixture(t);
    await fixture.services.runtime.close();
    const root = executionLocationStoreRoot(base);
    const headFile = join(root, STORAGE_RECORD_STORE.head);
    const bytes = damage === "json" ? "broken" : "null";
    if (damage === "missing") await rm(root, { recursive: true });
    else await writeFile(headFile, bytes);
    await fixture.reopen();
    const sessionDirectory = relative(base, fixture.scope.sessionDir);
    for (const method of ["getExecution", "getExecutionChildren", "getExecutionTree"]) {
      const { result, work } = await observeStorageIo(base, () =>
        fixture.services.session[method](request),
      );
      assert.equal(result.found, false);
      assert.equal(result.reason, "execution_query_incomplete");
      assert.equal(
        result.scopeDiscoveryFailure.code,
        damage === "missing" ? "SESSION_STORAGE_MISSING" : "SESSION_STORAGE_CORRUPT",
      );
      assert.equal(work.writeBytes, 0);
      for (const file of work.openAttemptsByPath.keys())
        assert.equal(file.startsWith(sessionDirectory), false, file);
    }
    if (damage === "missing") await assert.rejects(access(root), { code: "ENOENT" });
    else assert.equal(await readFile(headFile, "utf8"), bytes);
  });

test("children and tree queries detect duplicate identities outside their relation bucket", async (t) => {
  const { fixture, request } = await executionFixture(t);
  for (const sessionId of ["child", "conflicting-child"]) {
    await fixture.services.session.createSession({
      userId: "u1",
      sessionId,
      parentSessionId: "",
      caller: "user",
      persistenceScope: null,
    });
  }
  await acceptExecution(fixture, "child", "duplicate-child", {
    parentExecutionId: request.executionId,
    rootExecutionId: request.executionId,
  });
  await acceptExecution(fixture, "conflicting-child", "duplicate-child", {
    parentExecutionId: "agent:other-parent",
    rootExecutionId: "agent:other-root",
  });
  await fixture.reopen();
  for (const method of ["getExecutionChildren", "getExecutionTree"]) {
    const result = await fixture.services.session[method](request);
    assert.equal(result.reason, "execution_identity_conflict");
    assert.deepEqual(
      new Set(result.conflict.identities.map(({ sessionId }) => sessionId)),
      new Set(["child", "conflicting-child"]),
    );
  }
});
