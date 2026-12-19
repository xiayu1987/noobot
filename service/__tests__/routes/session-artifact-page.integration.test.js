/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { createPluginArtifactEnvelope } from "@noobot/event-protocol/plugin-artifact-event";
import { sessionFileArtifactKey } from "@noobot/event-protocol/session-file-artifact-event";
import { TRANSFER_REASON } from "@noobot/semantic-transfer-protocol";
import { publishToolFileOutputs } from "../../../agent/src/tools/core/session-file-publication.js";
import { createNativeScriptTool } from "../../../agent/src/tools/execution/native-script-tool.js";
import { nodeScriptCommand } from "../../../agent/__tests__/helpers/node-script-command.js";
import {
  buildAgentContext,
  createFileTool,
  createScriptTool,
  parseToolResult,
} from "../../../agent/__tests__/tools/helpers/file-script-length-guards-helper.js";
import { messageReadJsonBytes } from "@noobot/session-protocol/message-read-budget";
import { createSessionArtifactReader } from "../../../client/noobot-chat/src/modules/session/model/list/sessionArtifactReader.js";
import { repositoryMessage as performanceMessage } from "../../../agent/__tests__/helpers/session-repository-message.js";
import { partitionRepositoryPerformanceFixture } from "../../../agent/__tests__/helpers/partition-repository-performance-fixture.js";
import { recoverServiceRestartTurns } from "../../bootstrap/recover-service-restart-turns.js";
import { createAuthService, USER_SCOPE_POLICY } from "../../services/auth-service.js";
import {
  getSessionArtifactPageApi,
  releaseSessionArtifactPageApi,
} from "../../../client/noobot-chat/src/infrastructure/api/chat/chatApi.js";
import { createSessionApp, withTestServer } from "./session-routes.helpers.js";
import { createDisplayPageTestClient as client } from "./session-display-client.helpers.js";

async function seedSessionArtifacts(storage) {
  const committedAt = "2026-01-01T00:00:00.000Z";
  await storage.commit({
    messages: [performanceMessage("many-turns", 1)],
    turnTransition: {
      sessionId: "s1",
      dialogProcessId: "d1",
      turnScopeId: "t1",
      commandId: "accept-artifacts",
      causationId: "accept-artifacts",
      eventType: "turn.action_accepted",
      phase: "action",
      action: "send",
      presentationMessageId: "presentation-1",
      executionId: "agent:t1",
      executionKind: "agent",
      rootExecutionId: "agent:t1",
    },
  });
  const aggregateVersion = await storage.services.session.readSessionAggregateVersion({
    userId: "u1",
    sessionId: "s1",
  });
  const createArtifact = (artifactId) =>
    createPluginArtifactEnvelope({
      pluginId: "character",
      artifactType: "animation",
      artifactId,
      sessionId: "s1",
      turnScopeId: "t1",
      data: { value: "你好" },
      operation: "created",
      baseRevision: null,
      revision: 1,
      sequence: 1,
      occurredAt: committedAt,
    });
  const first = createArtifact("animation-1");
  const second = createArtifact("animation-2");
  await storage.commit({
    artifactEvents: [
      ...[first, second].map((envelope, index) => ({
        eventId: envelope.identity.eventId,
        envelope: {
          ...envelope,
          ordering: { ...envelope.ordering, aggregateVersion: aggregateVersion + index + 1 },
        },
        committedAt,
        deliveries: {},
      })),
    ],
  });
  return { first, second };
}

test("HTTP session artifact first page finds early artifacts after 1024 unrelated messages", async (t) => {
  const storage = await partitionRepositoryPerformanceFixture(t);
  const { first, second } = await seedSessionArtifacts(storage);
  const read = async () => {
    await storage.reopen();
    const app = createSessionApp({ json: true, bot: { session: storage.services.session } });
    let result;
    await withTestServer(app, async (baseUrl) => {
      result = await getSessionArtifactPageApi(
        {
          userId: "u1",
          request: { sessionId: "s1", cursor: null, limit: 2, maxBytes: 4096 },
          previous: null,
        },
        { fetcher: (path, init) => fetch(`${baseUrl}${path.slice("/api".length)}`, init) },
      );
    });
    return result.page;
  };
  const before = await read();
  for (let offset = 1; offset <= 1024; offset += 32) {
    await storage.commit({
      messages: Array.from({ length: 32 }, (_, index) =>
        performanceMessage("many-turns", offset + index + 1),
      ),
    });
  }
  const after = await read();
  assert.deepEqual(after.events, before.events);
  assert.deepEqual(
    after.events.map(({ envelope }) => envelope.identity.eventId),
    [first.identity.eventId, second.identity.eventId],
  );
  assert.equal(after.nextCursor, null);
});

test("HTTP session artifact pages enforce encoded budgets, release snapshots and revoke downloads", async (t) => {
  const storage = await partitionRepositoryPerformanceFixture(t);
  const { first, second } = await seedSessionArtifacts(storage);
  const scope = { userId: "u1", sessionId: "s1" };
  const identity = {
    sessionId: "s1",
    turnScopeId: "t1",
    presentationMessageId: "presentation-1",
    runId: "agent:t1",
    transferId: "publish-report",
    producer: { type: "tool", id: "write_file" },
  };
  const report = { name: "report.txt", mimeType: "text/plain", contentBase64: "cmVwb3J0" };
  let interruptedAttachment;
  const publish = (commitAuthorityEvent, artifact = report, outputKey = "report.txt") =>
    publishToolFileOutputs({
      runtime: {
        systemRuntime: { ...scope, turnScopeId: "t1", persistenceScope: null },
        attachmentService: storage.services.runtime.attachmentService,
        sessionManager: { commitAuthorityEvent },
      },
      identity,
      toolId: "write_file",
      reason: TRANSFER_REASON.TOOL_OUTPUT_ARTIFACT,
      outputKeys: [outputKey],
      artifacts: [artifact],
    });
  const interrupted = await publish(({ payload }) => {
    interruptedAttachment = payload.attachment;
    throw new Error("interrupted after attachment persistence");
  });
  assert.deepEqual(interrupted.artifactPublication, {
    status: "registration_unconfirmed",
    keys: [sessionFileArtifactKey(interruptedAttachment)],
  });
  await storage.reopen();
  const { session } = storage.services;
  const before = await session.readSessionAggregateVersion(scope);
  const commit = (request) => session.commitAuthorityEvent(request);
  const recover = () =>
    storage.services.session.recoverSessionFilePublications({ ...scope, persistenceScope: null });
  assert.deepEqual(await recover(), { published: 1, cancelled: 0 });
  assert.deepEqual(await recover(), { published: 0, cancelled: 0 });
  const attachment = interruptedAttachment;
  const version = await session.readSessionAggregateVersion(scope);
  assert.equal(version, before + 1);
  await publish(commit);
  const conflicting = await publish(commit, { ...report, contentBase64: "bmV3" });
  assert.deepEqual(conflicting.artifactPublication, { status: "snapshot_unconfirmed" });
  assert.equal(await session.readSessionAggregateVersion(scope), version);
  let uncommittedAttachment;
  const auth = createAuthService({ translateText: (key) => key });
  const owner = auth.issueApiKey({ userId: "u1", role: "user" });
  const outsider = auth.issueApiKey({ userId: "u2", role: "user" });
  const attachmentService = storage.services.runtime.attachmentService;
  const app = createSessionApp({
    json: true,
    bot: {
      session,
      openAttachmentStream: (input) => attachmentService.openAttachmentStream(input),
    },
  });
  const authorize = auth.createUserScopeParam(USER_SCOPE_POLICY.ADMINISTRABLE);
  app.param("userId", (req, res, next, value) =>
    auth.requireApiKey(req, res, () => authorize(req, res, next, value)),
  );
  await withTestServer(app, async (baseUrl) => {
    const forKey = (key) => ({
      fetcher: (path, init) =>
        fetch(`${baseUrl}${path.slice("/api".length)}`, {
          ...init,
          headers: { ...init.headers, "x-api-key": key },
        }),
    });
    const options = forKey(owner);
    const request = { sessionId: "s1", cursor: null, limit: 1, maxBytes: 4096 };
    const read = (selection = request, previous = null) =>
      getSessionArtifactPageApi({ userId: "u1", request: selection, previous }, options);
    const release = (cursor) =>
      releaseSessionArtifactPageApi(
        { userId: "u1", request: { sessionId: "s1", cursor } },
        options,
      );
    const { page: head } = await read();
    assert.equal(head.events.length, 1);
    assert.equal(head.events[0].envelope.identity.eventId, first.identity.eventId);
    assert.ok(head.nextCursor);
    const outsiderFetch = forKey(outsider).fetcher;
    const pagePath = "/api/internal/session/u1/s1/artifact-page";
    const headers = { "content-type": "application/json" };
    const { limit, maxBytes } = request;
    assert.equal(
      (
        await outsiderFetch(pagePath, {
          method: "POST",
          headers,
          body: JSON.stringify({ cursor: head.nextCursor, limit, maxBytes }),
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await outsiderFetch(pagePath, {
          method: "DELETE",
          headers,
          body: JSON.stringify({ cursor: head.nextCursor }),
        })
      ).status,
      403,
    );
    const { page: last } = await read({ ...request, cursor: head.nextCursor }, head);
    assert.equal(last.events.length, 1);
    assert.equal(last.events[0].envelope.identity.eventId, second.identity.eventId);
    const { page: files } = await read({ ...request, cursor: last.nextCursor }, last);
    assert.equal(files.events.length, 1);
    assert.deepEqual(files.events[0].envelope.payload.attachment, attachment);
    assert.deepEqual(files.events[0].file, {
      name: report.name,
      mimeType: report.mimeType,
      size: 6,
    });
    assert.equal(files.nextCursor, null);
    const { page: two } = await read({ ...request, limit: 2 });
    assert.ok(two.nextCursor);
    assert.deepEqual(await release(two.nextCursor), { released: true });
    const maxTwoBytes = messageReadJsonBytes(two);
    const selection = { ...request, limit: 3, maxBytes: maxTwoBytes };
    const { page: bounded } = await read(selection);
    assert.equal(messageReadJsonBytes(bounded), maxTwoBytes);
    assert.deepEqual(bounded.events, [...head.events, ...last.events]);
    const { page: remaining } = await read({ ...selection, cursor: bounded.nextCursor }, bounded);
    assert.deepEqual(remaining.events, files.events);
    assert.equal(remaining.nextCursor, null);
    const artifactKey = sessionFileArtifactKey(attachment);
    const { page: fileMatch } = await read({ ...request, artifactKey });
    assert.deepEqual(fileMatch.events, files.events);
    await assert.rejects(
      read({ ...request, artifactKey, maxBytes: messageReadJsonBytes(fileMatch) - 1 }),
      {
        serverErrorCode: "SESSION_MESSAGE_READ_BUDGET_EXCEEDED",
      },
    );
    const download = (key, apiKey = owner) =>
      fetch(`${baseUrl}/internal/session/u1/s1/artifact-file/${encodeURIComponent(key)}`, {
        headers: { "x-api-key": apiKey },
      });
    assert.equal((await download(artifactKey, outsider)).status, 403);
    const openAttachment = ({ attachmentId, attachmentSource }) =>
      fetch(
        `${baseUrl}/internal/attachment/u1/${encodeURIComponent(attachmentId)}?${new URLSearchParams({ sessionId: "s1", attachmentSource })}`,
        {
          headers: { "x-api-key": owner },
        },
      );
    assert.equal(await (await openAttachment(attachment)).text(), "report");
    const response = await download(artifactKey);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-disposition"), /^attachment;.*report\.txt/);
    assert.equal(await response.text(), "report");
    assert.equal(last.generation, head.generation);
    const lookup = { ...request, artifactKey: "character:animation:animation-2" };
    const { page: match } = await read(lookup);
    assert.deepEqual(match.events, last.events);
    assert.equal(match.nextCursor, null);
    assert.equal((await download(lookup.artifactKey)).status, 404);
    const { page: missing } = await read({ ...lookup, artifactKey: "character:animation:missing" });
    assert.deepEqual(missing.events, []);
    await assert.rejects(
      read({ ...lookup, cursor: head.nextCursor }, head),
      /Exact artifact lookup/,
    );
    await assert.rejects(read({ ...request, cursor: head.nextCursor }, head), { status: 410 });
    const { page: retained } = await read();
    assert.deepEqual(await release(retained.nextCursor), { released: true });
    await assert.rejects(read({ ...request, cursor: retained.nextCursor }, retained), {
      status: 410,
    });
    await assert.rejects(read({ ...request, maxBytes: messageReadJsonBytes(head) - 1 }), {
      serverErrorCode: "SESSION_MESSAGE_READ_BUDGET_EXCEEDED",
    });
    const uncommitted = await publish(
      ({ payload }) => {
        uncommittedAttachment = payload.attachment;
        throw new Error("interrupted before turn replacement");
      },
      report,
      "retired-report.txt",
    );
    assert.equal(uncommitted.artifactPublication.status, "registration_unconfirmed");
    assert.equal((await openAttachment(uncommittedAttachment)).status, 404);
    const { page: beforeRetirement } = await read();
    await storage.commit({
      turnReplacement: {
        command: {
          commandId: "retire-published-file",
          anchor: { turnScopeId: "t1" },
          turnScopeId: "replacement-turn",
          newContent: "replacement",
          attachments: [],
        },
        identity: {
          dialogProcessId: "replacement-dialog",
          messageUid: "replacement-message",
          userMessageId: "replacement-message",
        },
      },
    });
    await assert.rejects(
      read({ ...request, cursor: beforeRetirement.nextCursor }, beforeRetirement),
      { status: 409 },
    );
    assert.equal((await download(artifactKey)).status, 404);
    assert.equal((await openAttachment(attachment)).status, 404);
    assert.equal(
      (
        await openAttachment({
          ...attachment,
          attachmentSource: attachment.attachmentSource.toUpperCase(),
        })
      ).status,
      404,
    );
    assert.equal((await openAttachment(uncommittedAttachment)).status, 404);
    await storage.commit({
      messages: [
        {
          ...performanceMessage("many-turns", 101),
          attachments: [{ ...attachment, name: report.name, mimeType: report.mimeType }],
        },
      ],
    });
    const independentlyReferenced = await openAttachment(attachment);
    assert.equal(independentlyReferenced.status, 200);
    assert.equal(await independentlyReferenced.text(), "report");
    assert.equal((await download(artifactKey)).status, 404);
    await storage.commit({
      messageDeletion: {
        commandId: "retire-independent-file-reference",
        anchor: { turnScopeId: "t101" },
      },
    });
    assert.equal((await openAttachment(attachment)).status, 404);
    const { page: retired } = await read({ ...request, artifactKey });
    assert.deepEqual(retired.events, []);
    const { page: directory } = await read();
    assert.deepEqual(directory.events, []);
    assert.equal(directory.nextCursor, null, "retired artifacts must not create empty extra pages");
    const committedAt = "2026-01-01T00:00:00.000Z";
    const live = createPluginArtifactEnvelope({
      pluginId: "character",
      artifactType: "animation",
      artifactId: "animation-3",
      sessionId: "s1",
      turnScopeId: "replacement-turn",
      data: { value: "visible" },
      operation: "created",
      baseRevision: null,
      revision: 1,
      sequence: 1,
      occurredAt: committedAt,
    });
    const aggregateVersion = await session.readSessionAggregateVersion(scope);
    await storage.commit({
      artifactEvents: [
        {
          eventId: live.identity.eventId,
          envelope: {
            ...live,
            ordering: { ...live.ordering, aggregateVersion: aggregateVersion + 1 },
          },
          committedAt,
          deliveries: {},
        },
      ],
    });
    const { page: visible } = await read();
    assert.deepEqual(
      visible.events.map(({ envelope }) => envelope.identity.eventId),
      [live.identity.eventId],
    );
    assert.equal(visible.nextCursor, null);
    assert.equal((await publish(commit)).artifactPublication.status, "registration_unconfirmed");
    const [metadata] = await storage.services.runtime.attachmentService.readAttachmentMetadata({
      userId: "u1",
      identities: [attachment],
    });
    assert.equal(metadata.name, report.name);
  });
  await storage.reopen();
  assert.deepEqual(await recover(), { published: 0, cancelled: 1 });
  assert.deepEqual(await recover(), { published: 0, cancelled: 0 });
  const reopened = createSessionApp({ json: true, bot: { session: storage.services.session } });
  await withTestServer(reopened, async (baseUrl) => {
    const key = encodeURIComponent(sessionFileArtifactKey(uncommittedAttachment));
    const response = await fetch(`${baseUrl}/internal/session/u1/s1/artifact-file/${key}`);
    assert.equal(response.status, 404);
  });
});

async function assertArtifactAdmissionRecovery(baseUrl, { userId, sessionId }) {
  let failedRelease = false;
  let recoveredRelease;
  const rateLimited = () =>
    Response.json(
      { ok: false, error: "rate_limit_exceeded", retryAfterSeconds: 1 },
      { status: 429, headers: { "Retry-After": "1" } },
    );
  const fetcher = async (path, options) => {
    assert.equal(options.retryAdmission, false);
    const { cursor } = JSON.parse(options.body);
    if (options.method === "POST" && cursor !== null) {
      return rateLimited();
    }
    if (options.method === "DELETE" && !failedRelease) {
      failedRelease = true;
      return rateLimited();
    }
    const response = await fetch(`${baseUrl}${path.slice("/api".length)}`, options);
    if (options.method === "DELETE") recoveredRelease = (await response.clone().json()).page;
    return response;
  };
  const reader = createSessionArtifactReader({
    sessionId,
    readPage: (request, previous) =>
      getSessionArtifactPageApi(
        { userId, request: { ...request, limit: 1 }, previous },
        { fetcher },
      ),
    release: (request) => releaseSessionArtifactPageApi({ userId, request }, { fetcher }),
  });
  const head = await reader.next();
  assert.ok(head.nextCursor);
  await assert.rejects(reader.next(), (error) => {
    assert.deepEqual(
      error.errors.map(({ status }) => status),
      [429, 429],
    );
    return true;
  });
  const display = client(baseUrl, { userId, sessionId });
  const { page } = await display.start();
  assert.equal(page.messages[0].messageUid, "m1");
  await display.release(page.snapshotCursor);
  await reader.dispose();
  assert.deepEqual(recoveredRelease, { released: true });
}

test("startup acknowledges a committed output and publishes a pending output without duplicates", async (t) => {
  const storage = await partitionRepositoryPerformanceFixture(t);
  await storage.commit({ messages: [performanceMessage("many-turns", 1)] });
  const scope = { userId: "u1", sessionId: "s1" };
  const artifacts = ["first", "second"].map((name) => ({
    name: `${name}.txt`,
    mimeType: "text/plain",
    contentBase64: Buffer.from(name).toString("base64"),
  }));
  const attachments = [];
  const { session, runtime, persistenceContext } = storage.services;
  const initial = await session.readSessionAggregateVersion(scope);
  const interrupted = await publishToolFileOutputs({
    runtime: {
      systemRuntime: { ...scope, turnScopeId: "t1", persistenceScope: null },
      attachmentService: runtime.attachmentService,
      sessionManager: {
        async commitAuthorityEvent(request) {
          attachments.push(request.payload.attachment);
          if (attachments.length === 2) throw new Error("interrupted second output");
          const unacknowledgedReceipt = await runtime.sessionMessageService.commitAuthorityEvent({
            ...request,
            persistenceContext,
          });
          assert.equal(unacknowledgedReceipt.committed, true);
          return unacknowledgedReceipt;
        },
      },
    },
    identity: {
      sessionId: "s1",
      turnScopeId: "t1",
      presentationMessageId: "p1",
      runId: "r1",
      transferId: "multi-output",
      producer: { type: "tool", id: "execute_script" },
    },
    toolId: "execute_script",
    reason: TRANSFER_REASON.TOOL_OUTPUT_ARTIFACT,
    outputKeys: artifacts.map(({ name }) => name),
    artifacts,
  });
  assert.deepEqual(interrupted.artifactPublication, {
    status: "registration_unconfirmed",
    keys: attachments.map(sessionFileArtifactKey),
  });
  assert.deepEqual(interrupted.transferEnvelopes, []);
  assert.equal(await session.readSessionAggregateVersion(scope), initial + 1);
  await storage.reopen();
  const recover = () =>
    recoverServiceRestartTurns({
      bot: { session: storage.services.session },
      userId: scope.userId,
      onProgress: () => assert.fail("seeded session must not have an active turn"),
    });
  for (let attempt = 0; attempt < 2; attempt++) {
    assert.deepEqual(await recover(), { recoveredSessionIds: [], failures: [] });
    assert.equal(await storage.services.session.readSessionAggregateVersion(scope), initial + 2);
  }
  assert.deepEqual(
    await storage.services.session.recoverSessionFilePublications({
      ...scope,
      persistenceScope: null,
    }),
    { published: 0, cancelled: 0 },
  );
  const app = createSessionApp({ json: true, bot: { session: storage.services.session } });
  await withTestServer(app, async (baseUrl) => {
    for (const [index, attachment] of attachments.entries()) {
      const key = encodeURIComponent(sessionFileArtifactKey(attachment));
      const response = await fetch(`${baseUrl}/internal/session/u1/s1/artifact-file/${key}`);
      assert.equal(response.status, 200);
      assert.equal(
        await response.text(),
        Buffer.from(artifacts[index].contentBase64, "base64").toString(),
      );
    }
  });
});

test("file and script tools publish immutable downloads from a real session", async (t) => {
  const storage = await partitionRepositoryPerformanceFixture(t);
  const { runtime, repository, session } = storage.services;
  const scope = { userId: "u1", sessionId: "s1" };
  await storage.commit({ messages: [performanceMessage("many-turns", 1)] });
  const basePath = repository.pathResolver.resolveBasePath(scope.userId);
  let interruptRegistration = true;
  const notifiedKeys = [];
  const agentContext = buildAgentContext(basePath, scope.userId, {
    identity: { sessionId: "s1", turnScopeId: "t1", dialogProcessId: "d1" },
    runtime: {
      globalConfig: {
        security: { executionIsolation: { mode: "host" } },
        tools: { execute_native_script: { enabled: true } },
      },
      systemRuntime: { isSuperUser: true, config: { safeConfirm: false } },
      attachmentService: runtime.attachmentService,
      eventListener: {
        onEvent({ data: { envelope } }) {
          notifiedKeys.push(sessionFileArtifactKey(envelope.payload.attachment));
          throw new Error("live delivery unavailable after commit");
        },
      },
      sessionManager: {
        commitAuthorityEvent(request) {
          if (interruptRegistration) throw new Error("write succeeded but registration failed");
          return session.commitAuthorityEvent(request);
        },
      },
    },
  });
  const tools = new Map(
    [createFileTool, createScriptTool, createNativeScriptTool]
      .flatMap((factory) =>
        factory({ agentContext, executionCapabilities: { provider: "local", shell: true } }),
      )
      .map((tool) => [tool.name, tool]),
  );
  async function invoke(name, args, transferId) {
    return parseToolResult(
      await tools.get(name).invoke(
        { riskLevel: "low", ...args },
        {
          configurable: {
            transferIdentity: {
              sessionId: "s1",
              turnScopeId: "t1",
              presentationMessageId: "p-1",
              runId: "r-1",
              transferId,
              producer: { type: "tool", id: name },
            },
          },
        },
      ),
    );
  }
  const filePath = "report.txt";
  const write = await invoke(
    "write_file",
    { filePath, content: "first\n", publish: true },
    "write-report",
  );
  assert.equal(write.ok, true, JSON.stringify(write));
  assert.equal(write.artifactPublication.status, "registration_unconfirmed");
  assert.equal(write.artifactPublication.keys.length, 1);
  assert.equal(Object.hasOwn(write, "transferEnvelopes"), false);
  interruptRegistration = false;
  const source = await invoke("read_file", { filePath }, "read-report");
  const patch = await invoke(
    "patch_file",
    {
      patch: "*** Begin Patch\n*** Update File: report.txt\n@@\n-first\n+second\n*** End Patch",
      baseVersions: [{ filePath, sha256: source.baseSha256 }],
      publishPaths: [filePath],
    },
    "patch-report",
  );
  assert.equal(patch.ok, true, JSON.stringify(patch));
  assert.equal(patch.artifactPublication.status, "published");
  assert.equal(patch.artifactPublication.keys.length, 1);
  const plain = await invoke("write_file", { filePath, content: "third\n" }, "private-edit");
  assert.equal(plain.ok, true);
  assert.equal(Object.hasOwn(plain, "artifactPublication"), false);
  assert.deepEqual(
    await session.recoverSessionFilePublications({ ...scope, persistenceScope: null }),
    {
      published: 1,
      cancelled: 0,
    },
  );
  const script = await invoke(
    "execute_script",
    {
      command: await nodeScriptCommand(
        basePath,
        `import { writeFile } from "node:fs/promises";
await writeFile("shell.txt", "shell output");
await writeFile("scratch.txt", "not a declared output");`,
      ),
      outputFiles: [path.join(basePath, "shell.txt")],
    },
    "shell-report",
  );
  assert.equal(script.ok, true, JSON.stringify(script));
  assert.equal(script.artifactPublication.status, "published");
  const native = await invoke(
    "execute_native_script",
    { script_body: `await files.writeText(await output.file("native.txt"), "native output");` },
    "native-report",
  );
  assert.equal(native.ok, true, JSON.stringify(native));
  assert.equal(native.artifactPublication.status, "published");
  assert.deepEqual(
    notifiedKeys,
    [patch, script, native].flatMap(({ artifactPublication }) => artifactPublication.keys),
  );
  const app = createSessionApp({
    json: true,
    bot: {
      session,
      deleteScopedAttachmentsBySessionIds: (request) =>
        runtime.attachmentService.deleteScopedAttachmentsBySessionIds(request),
      deleteSessionMemoryBySessionIds: async () => {},
    },
  });
  await withTestServer(app, async (baseUrl) => {
    const path = `${baseUrl}/internal/session/u1/s1`;
    const read = (cursor) =>
      fetch(`${path}/artifact-page`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ cursor, limit: 1, maxBytes: 8192 }),
      });
    const expected = new Map([
      [write.artifactPublication.keys[0], "first\n"],
      [patch.artifactPublication.keys[0], "second\n"],
      [script.artifactPublication.keys[0], "shell output"],
      [native.artifactPublication.keys[0], "native output"],
    ]);
    let cursor = null;
    for (let index = 0; index < 4; index++) {
      const response = await read(cursor);
      assert.equal(response.status, 200);
      const { page } = await response.json();
      assert.equal(page.events.length, 1);
      const key = sessionFileArtifactKey(page.events[0].envelope.payload.attachment);
      assert.ok(expected.has(key), `unexpected or repeated artifact: ${key}`);
      const download = await fetch(`${path}/artifact-file/${encodeURIComponent(key)}`);
      assert.equal(download.status, 200);
      assert.equal(await download.text(), expected.get(key));
      expected.delete(key);
      cursor = page.nextCursor;
    }
    assert.equal(expected.size, 0);
    assert.equal(cursor, null);
    await assertArtifactAdmissionRecovery(baseUrl, scope);
    const head = await read(null);
    assert.equal(head.status, 200);
    const { page } = await head.json();
    assert.ok(page.nextCursor);
    const deletion = await fetch(path, { method: "DELETE" });
    assert.equal(deletion.status, 200);
    assert.deepEqual(await deletion.json(), { ok: true, deletedSessionIds: ["s1"] });
    const fresh = await read(null);
    assert.equal(fresh.status, 410);
    assert.equal((await fresh.json()).errorCode, "SESSION_DELETED");
    const retained = await read(page.nextCursor);
    assert.equal(retained.status, 410);
    assert.equal((await retained.json()).errorCode, "SESSION_PAGE_SNAPSHOT_EXPIRED");
    const download = await fetch(
      `${path}/artifact-file/${encodeURIComponent(write.artifactPublication.keys[0])}`,
    );
    assert.equal(download.status, 410);
    assert.equal((await download.json()).errorCode, "SESSION_DELETED");
  });
});
