/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { request } from "node:http";
import { test } from "node:test";
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { attachmentIdentityKey, projectAttachmentIdentity } from "@noobot/attachment-protocol";
import { SESSION_ERROR_CODE } from "@noobot/session-protocol/errors";
import { sessionDisplayNextCursor } from "@noobot/session-protocol/session-reader";
import {
  getSessionDetailStartApi,
  getSessionDisplayPageApi,
  getSessionDisplayResourcesApi,
  getSessionMessageContentPageApi,
} from "../../../client/noobot-chat/src/infrastructure/api/chat/chatApi.js";
import { repositoryMessage as performanceMessage } from "../../../agent/__tests__/helpers/session-repository-message.js";
import { partitionRepositoryPerformanceFixture } from "../../../agent/__tests__/helpers/partition-repository-performance-fixture.js";
import { observeStorageIo } from "../../../agent/__tests__/helpers/storage-io-observation.js";
import {
  createPartitionBotFixture,
  firstSend,
  identity,
} from "../partition-bot-assembly.test-helpers.js";
import { createSessionApp, express, withTestServer } from "./session-routes.helpers.js";
import { createAuthService, USER_SCOPE_POLICY } from "../../services/auth-service.js";
import { SessionPageSnapshots } from "../../../agent/src/session/session-page-snapshots.js";
import {
  createDisplayPageTestClient as client,
  displayPageSelection as selection,
  displayStartSelection as start,
} from "./session-display-client.helpers.js";

test("HTTP detail seeks the requested turn and continues both ways in one snapshot", async (t) => {
  const storage = await partitionRepositoryPerformanceFixture(t);
  const scope = { userId: "u1", sessionId: "s1" };
  await storage.commit({
    messages: [1, 2, 3, 4, 5].map((i) => performanceMessage("many-turns", i)),
  });
  const app = createSessionApp({ json: true, bot: { session: storage.services.session } });
  await withTestServer(app, async (baseUrl) => {
    const options = {
      fetcher: (path, requestOptions) =>
        fetch(`${baseUrl}${path.slice("/api".length)}`, requestOptions),
    };
    const open = (turn) =>
      getSessionDetailStartApi(
        {
          userId: scope.userId,
          request: {
            ...start,
            sessionId: scope.sessionId,
            direction: "forward",
            navigationTurnScopeId: turn,
          },
        },
        options,
      );
    const ordered = (page) => page.messages.map(({ messageUid }) => messageUid);
    const { page: target } = await open("t3");
    assert.deepEqual(ordered(target), ["m3"]);
    assert.equal(target.navigation.rank, 2);
    const walk = async (direction) => {
      const result = [];
      let previous = target;
      for (let cursor; (cursor = sessionDisplayNextCursor(previous, direction)) !== null;) {
        const { page } = await getSessionDisplayPageApi(
          {
            userId: scope.userId,
            request: { ...selection, cursor, sessionId: scope.sessionId, direction },
            previous,
          },
          options,
        );
        assert.deepEqual(page.snapshotCursor, target.snapshotCursor);
        result.push(...ordered(page));
        previous = page;
      }
      return result;
    };
    assert.deepEqual(await walk("backward"), ["m2", "m1"]);
    assert.deepEqual(await walk("forward"), ["m4", "m5"]);
    await assert.rejects(open("missing-turn"), {
      status: 404,
      serverErrorCode: SESSION_ERROR_CODE.SESSION_DETAIL_TURN_NOT_FOUND,
    });
    assert.deepEqual(await client(baseUrl, scope).release(target.snapshotCursor), {
      released: true,
    });
  });
});

async function ingest(storage, scope, attachmentSource, name) {
  const [record] = await storage.services.runtime.attachmentService.ingest({
    ...scope,
    attachmentSource,
    attachments: [{ name, mimeType: "text/plain", contentBase64: "YQ==" }],
  });
  return record;
}

test("HTTP resources remain readable through the last display page and expire with their owner", async (t) => {
  const storage = await partitionRepositoryPerformanceFixture(t);
  const scope = { userId: "u1", sessionId: "s1" };
  const attachment = await ingest(storage, scope, "user", "original.txt");
  const messages = [1, 2, 3].map((i) => performanceMessage("many-turns", i));
  messages[0].attachments = [attachment];
  await storage.commit({ messages });
  await withTestServer(
    createSessionApp({ json: true, bot: { session: storage.services.session } }),
    async (baseUrl) => {
      const api = client(baseUrl, scope);
      const { page: head } = await api.start();
      const row = head.messages[0];
      const request = {
        sessionId: scope.sessionId,
        snapshotCursor: head.snapshotCursor,
        message: { role: row.role, id: row.messageUid, turnScopeId: row.turnScopeId },
        resource: {
          kind: "key",
          key: `attachment:${attachmentIdentityKey(projectAttachmentIdentity(attachment))}`,
        },
        limit: 2,
        maxBytes: 4096,
      };
      const read = () =>
        getSessionDisplayResourcesApi(
          { userId: scope.userId, request },
          {
            fetcher: (path, options) => fetch(`${baseUrl}${path.slice("/api".length)}`, options),
          },
        );
      const before = await read();
      assert.equal(before.generation, head.generation);
      assert.equal(before.records.length, 1);
      assert.equal(before.records[0].messageUid, "m1");
      assert.equal(before.boundMessageUid, "m1");
      assert.equal(before.records[0].attachments[0].attachmentId, attachment.attachmentId);
      assert.equal(Object.hasOwn(before.records[0], "content"), false);
      assert.equal(
        head.messages.some((message) => message.messageUid === "m1"),
        false,
      );
      let current = head;
      while (current.nextCursor !== null) current = (await api.next(current)).page;
      assert.deepEqual(await read(), before);
      assert.deepEqual(await api.release(head.snapshotCursor), { released: true });
      await assert.rejects(read(), { status: 410 });
    },
  );
});

test("HTTP display start and continuation budget current attachment relations before sending rows", async (t) => {
  const storage = await partitionRepositoryPerformanceFixture(t);
  const scope = { userId: "u1", sessionId: "s1" };
  const service = storage.services.runtime.attachmentService;
  const source = await ingest(storage, scope, "user", "source.txt");
  const target = await ingest(storage, scope, "model", "parsed.txt");
  const messages = [1, 2, 3].map((i) => performanceMessage("many-turns", i));
  for (const index of [0, 2]) messages[index].attachments = [source];
  await storage.commit({ messages });
  const app = createSessionApp({ json: true, bot: { session: storage.services.session } });
  await withTestServer(app, async (baseUrl) => {
    const api = client(baseUrl, scope);
    const post = (path, selection) =>
      fetch(`${baseUrl}/internal/session/${scope.userId}/${scope.sessionId}/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(selection),
      });
    const before = (await api.start()).page;
    assert.deepEqual(before.messages[0].attachments[0].relations, []);
    await api.release(before.snapshotCursor);
    const { relations } = await service.linkParsedResultToAttachment({
      userId: scope.userId,
      sourceIdentity: projectAttachmentIdentity(source),
      targetIdentity: projectAttachmentIdentity(target),
      producerId: "parser".repeat(750),
    });
    const overBudget = async (response) => {
      assert.equal(response.ok, false);
      assert.equal((await response.json()).errorCode, "SESSION_MESSAGE_READ_BUDGET_EXCEEDED");
    };
    await overBudget(await post("detail-start", start));
    const head = await page(await post("detail-start", { ...start, maxBytes: 16384 }));
    assert.deepEqual(head.messages[0].attachments[0].relations, relations);
    assert.equal(Object.hasOwn(head.messages[0].attachments[0], "path"), false);
    const middle = await page(
      await post("display-page", { ...selection, cursor: head.nextCursor }),
    );
    const tail = { ...selection, cursor: middle.nextCursor };
    await overBudget(await post("display-page", tail));
    const last = await page(await post("display-page", { ...tail, maxBytes: 16384 }));
    assert.deepEqual(last.messages[0].attachments[0].relations, relations);
    assert.equal(last.generation, head.generation);
    assert.deepEqual(await api.release(head.snapshotCursor), { released: true });
  });
});

async function fixture(t, retentionRecords, routeOptions) {
  const { service, budget, setBudget } = await createPartitionBotFixture(t);
  if (retentionRecords !== undefined) {
    setBudget({ ...budget, journalLimits: { ...budget.journalLimits, retentionRecords } });
  }
  const { bot } = await service.rebuildRuntimeConfig();
  await bot.session.applyTurnLifecycleEvent(firstSend());
  const session = {
    ...bot.session,
    getSessionDisplayData: () => assert.fail("paged requests must not export the session"),
  };
  return createSessionApp({ json: true, bot: { session }, routeOptions });
}

function send(baseUrl, path, body, method = "POST", userId = identity.userId) {
  return fetch(`${baseUrl}/internal/session/${userId}/${identity.sessionId}/${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("invalid start responses release their reader; failed continuations leave it with the owner", async (t) => {
  const storage = await partitionRepositoryPerformanceFixture(t);
  await storage.commit({ messages: [1, 2, 3].map((i) => performanceMessage("many-turns", i)) });
  const scope = { userId: "u1", sessionId: "s1" };
  const app = createSessionApp({ json: true, bot: { session: storage.services.session } });
  await withTestServer(app, async (baseUrl) => {
    const api = client(baseUrl, scope);
    let issued;
    const releases = [];
    const invalid = client(baseUrl, scope, async (path, options) => {
      const response = await fetch(`${baseUrl}${path.slice("/api".length)}`, options);
      if (options.method === "DELETE") {
        releases.push(await response.clone().json());
        return response;
      }
      assert.equal(response.status, 200);
      const body = await response.json();
      issued = body.page.nextCursor;
      return Response.json({ ...body, serverNow: null });
    });
    const expired = (previous) => assert.rejects(api.next(previous), { status: 410 });
    await assert.rejects(invalid.start(), { code: "SERVER_CLOCK_INVALID" });
    await expired({ nextCursor: issued });
    const { page: head } = await api.start();
    await assert.rejects(invalid.next(head), { code: "SERVER_CLOCK_INVALID" });
    assert.ok(issued.after > head.nextCursor.after, "failed continuation was not terminal");
    assert.deepEqual(
      releases.map(({ page }) => page),
      [{ released: true }],
    );
    assert.ok((await api.next(head)).page);
    assert.deepEqual(await api.release(head.snapshotCursor), { released: true });
    await expired(head);
    await expired({ ...head, nextCursor: issued });
    const networkError = new TypeError("connection lost after response");
    for (const [damage, expected] of [
      [
        () => {
          throw networkError;
        },
        (error) => error === networkError,
      ],
      [() => new Response("{"), SyntaxError],
    ]) {
      const { page: current } = await api.start();
      const callsBefore = releases.length;
      const broken = client(baseUrl, scope, async (path, options) => {
        const response = await fetch(`${baseUrl}${path.slice("/api".length)}`, options);
        const { page } = await response.clone().json();
        if (options.method === "DELETE") {
          releases.push({ page });
          return response;
        }
        assert.ok(page.nextCursor.after > current.nextCursor.after);
        return damage();
      });
      await assert.rejects(broken.next(current), expected);
      assert.equal(releases.length, callsBefore);
      assert.ok((await api.next(current)).page);
      assert.deepEqual(await api.release(current.snapshotCursor), { released: true });
      await expired(current);
    }
    const { page: incomplete } = await api.start();
    await assert.rejects(api.next(undefined, incomplete.nextCursor), /requires its previous page/);
    assert.ok((await api.next(incomplete)).page);
    assert.deepEqual(await api.release(incomplete.snapshotCursor), { released: true });
    await expired(incomplete);
    const { page: recovered } = await api.start();
    assert.deepEqual(await api.release(recovered.snapshotCursor), { released: true });
  });
});

test(
  "disconnect before detail start is sent releases the real journal reader",
  { timeout: 5000 },
  async (t) => {
    const completed = Promise.withResolvers();
    const saved = Promise.withResolvers();
    let first = true;
    const app = await fixture(t, 1, {
      runBotOperation: async (run) => {
        if (!first) return run();
        first = false;
        const operation = run();
        operation.then(() => completed.resolve(null), completed.resolve);
        return operation;
      },
    });
    const originalJson = app.response.json;
    app.response.json = function (body) {
      if (body.ok && this.req.get("x-test-disconnect") === "1") {
        saved.resolve(body.page.nextCursor);
        return this;
      }
      return originalJson.call(this, body);
    };
    await withTestServer(app, async (baseUrl) => {
      const body = JSON.stringify(start);
      const socketRequest = request(
        `${baseUrl}/internal/session/${identity.userId}/${identity.sessionId}/detail-start`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "content-length": Buffer.byteLength(body),
            "x-test-disconnect": "1",
          },
        },
      );
      socketRequest.on("error", (error) => assert.equal(error.code, "ECONNRESET"));
      socketRequest.end(body);
      try {
        const cursor = await Promise.race([
          saved.promise,
          completed.promise.then((error) => {
            throw error || new Error("page was not intercepted");
          }),
        ]);
        assert.ok(cursor);
        const api = client(baseUrl, identity);
        await assert.rejects(api.start(), {
          status: 503,
          serverErrorCode: "SESSION_PAGE_SNAPSHOT_CAPACITY",
        });
        socketRequest.destroy();
        assert.equal(await completed.promise, null);
        const expired = await send(baseUrl, "display-page", { ...selection, cursor });
        assert.equal(expired.status, 410);
        assert.equal((await expired.json()).errorCode, "SESSION_PAGE_SNAPSHOT_EXPIRED");
        const { page: next } = await api.start();
        assert.deepEqual(await api.release(next.snapshotCursor), { released: true });
      } finally {
        socketRequest.destroy();
      }
    });
  },
);

test("thinking detail revokes its cursor when the HTTP response is interrupted", async (t) => {
  const storage = await partitionRepositoryPerformanceFixture(t);
  await storage.commit({ messages: [1, 2].map((i) => performanceMessage("long-turn", i)) });
  const completed = Promise.withResolvers();
  let disconnect = true;
  let cursor;
  const app = createSessionApp({
    bot: { session: storage.services.session },
    routeOptions: {
      runBotOperation(run) {
        const operation = run();
        if (disconnect) operation.then(() => completed.resolve(null), completed.resolve);
        return operation;
      },
    },
  });
  const json = app.response.json;
  app.response.json = function (body) {
    if (!disconnect || !body.ok) return json.call(this, body);
    cursor = body.nextCursor;
    return this.destroy();
  };
  await withTestServer(app, async (baseUrl) => {
    const path = `${baseUrl}/internal/session/u1/s1/thinking-detail`;
    const query = (cursor) =>
      new URLSearchParams({
        dialogProcessId: "d1",
        turnScopeId: "t1",
        cursor: JSON.stringify(cursor),
        limit: "1",
      });
    const read = (cursor) => fetch(`${path}?${query(cursor)}`);
    await assert.rejects(read(null), TypeError);
    assert.equal(await completed.promise, null);
    assert.ok(cursor);
    disconnect = false;
    const expired = await read(cursor);
    assert.equal(expired.status, 410);
    assert.equal((await expired.json()).errorCode, "SESSION_PAGE_SNAPSHOT_EXPIRED");
    const start = await read(null);
    assert.equal(start.status, 200);
    const { nextCursor } = await start.json();
    assert.ok(nextCursor);
    const last = await read(nextCursor);
    assert.equal(last.status, 200);
    assert.equal((await last.json()).nextCursor, null);
  });
});

test("retained page reports both response and release failures", async () => {
  const sendFailure = new Error("response failed");
  const releaseFailure = new Error("release failed");
  const completed = Promise.withResolvers();
  const cursor = { token: "retained", scope: "display-snapshot" };
  const app = createSessionApp({
    json: true,
    session: {
      getSessionDetailStart: async () => ({ nextCursor: null, snapshotCursor: cursor }),
      releaseSessionDisplayPage: async ({ userId, request }) => {
        assert.equal(userId, identity.userId);
        assert.deepEqual(request, { sessionId: identity.sessionId, cursor });
        throw releaseFailure;
      },
    },
    routeOptions: {
      runBotOperation(run) {
        const operation = run();
        operation.then(() => completed.resolve(null), completed.resolve);
        return operation;
      },
    },
  });
  const json = app.response.json;
  app.response.json = function (body) {
    if (body.ok) throw sendFailure;
    return json.call(this, body);
  };
  await withTestServer(app, async (baseUrl) => {
    const response = await send(baseUrl, "detail-start", start);
    assert.equal(response.status, 500);
    await response.json();
    const failure = await completed.promise;
    assert.ok(failure instanceof AggregateError);
    assert.equal(failure.cause, sendFailure);
    assert.deepEqual(failure.errors, [sendFailure, releaseFailure]);
  });
});

async function page(response) {
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  assert.equal(body.ok, true);
  return body.page;
}

test("HTTP default detail seeks the active turn outside the latest window and preserves replay and paging", async (t) => {
  const storage = await partitionRepositoryPerformanceFixture(t);
  const base = performanceMessage("many-turns", 1);
  const { userMessageId: _userMessageId, messageOrigin: _messageOrigin, ...assistant } = base;
  const answer = {
    ...assistant,
    messageUid: "answer",
    role: "assistant",
    modelMessageId: "model-answer",
    presentationMessageId: "presentation-1",
    content: "版本化正文你好",
  };
  await storage.commit({
    messages: [base, answer],
    turnTransition: {
      sessionId: "s1",
      dialogProcessId: "d1",
      turnScopeId: "t1",
      commandId: "accept-t1",
      causationId: "accept-t1",
      eventType: "turn.action_accepted",
      phase: "action",
      action: "send",
      presentationMessageId: "presentation-1",
      executionId: "agent:t1",
      executionKind: "agent",
      rootExecutionId: "agent:t1",
    },
  });
  await storage.commit({ messages: [2, 3, 4].map((i) => performanceMessage("many-turns", i)) });
  const scope = { userId: "u1", sessionId: "s1" };
  const session = {
    ...storage.services.session,
    getSessionDisplayData: () => assert.fail("no full export"),
  };
  await withTestServer(createSessionApp({ json: true, bot: { session } }), async (baseUrl) => {
    const api = client(baseUrl, scope);
    const { page: head } = await api.start();
    assert.deepEqual(
      head.messages.map((row) => row.messageUid),
      ["m1"],
    );
    assert.equal(head.turnLifecycleSnapshot.activeTurnScopeId, "t1");
    assert.deepEqual(head.navigation, { rank: 0, olderCursor: null });
    assert.equal(head.replayPresentations.length, 1);
    const row = head.replayPresentations[0];
    assert.equal(row.messageUid, "answer");
    const chunks = [];
    let byteOffset = 0;
    while (byteOffset < row.contentBytes) {
      const { bytes, nextByteOffset, hasMore } = await getSessionMessageContentPageApi(
        { ...scope, row, byteOffset, maxBytes: 4096 },
        {
          fetcher: (path, options) => fetch(`${baseUrl}${path.slice("/api".length)}`, options),
        },
      );
      chunks.push(Buffer.from(bytes));
      byteOffset = nextByteOffset;
      assert.equal(hasMore, byteOffset < row.contentBytes);
    }
    assert.equal(JSON.parse(Buffer.concat(chunks).toString("utf8")), answer.content);
    const history = [...head.messages];
    let previous = head;
    while (previous.nextCursor !== null) {
      const { page } = await api.next(previous, previous.nextCursor, "forward");
      assert.deepEqual(page.snapshotCursor, head.snapshotCursor);
      history.push(...page.messages);
      previous = page;
    }
    assert.deepEqual(
      history.map((row) => row.messageUid),
      ["m1", "answer", "m2", "m3", "m4"],
    );
    assert.equal(history.filter((item) => item.messageUid === row.messageUid).length, 1);
    assert.deepEqual(await api.release(head.snapshotCursor), { released: true });
    const { page: explicit } = await getSessionDetailStartApi(
      {
        userId: scope.userId,
        request: {
          ...start,
          sessionId: scope.sessionId,
          direction: "forward",
          navigationTurnScopeId: "t4",
        },
      },
      { fetcher: (path, options) => fetch(`${baseUrl}${path.slice("/api".length)}`, options) },
    );
    assert.equal(explicit.turnLifecycleSnapshot.activeTurnScopeId, "t1");
    assert.equal(explicit.messages[0].messageUid, "m4");
    assert.deepEqual(await api.release(explicit.snapshotCursor), { released: true });
  });
});

test("client rejects and releases an active detail response without its navigation window", async (t) => {
  const app = await fixture(t);
  await withTestServer(app, async (baseUrl) => {
    let snapshotCursor;
    const api = client(baseUrl, identity, async (path, options) => {
      const response = await fetch(`${baseUrl}${path.slice("/api".length)}`, options);
      if (!path.endsWith("/detail-start")) return response;
      assert.equal(response.status, 200);
      const body = await response.json();
      assert.equal(body.page.turnLifecycleSnapshot.activeTurnScopeId, firstSend().turnScopeId);
      assert.ok(body.page.navigation);
      ({ snapshotCursor } = body.page);
      delete body.page.navigation;
      return Response.json(body);
    });
    await assert.rejects(api.start(), { code: SESSION_ERROR_CODE.SESSION_DETAIL_PAYLOAD_INVALID });
    assert.deepEqual(await api.release(snapshotCursor), { released: false });
  });
});

test("partition HTTP detail start and continuation share the same snapshot without a full export", async (t) => {
  const app = await fixture(t);
  await withTestServer(app, async (baseUrl) => {
    const api = client(baseUrl, identity);
    const { page: head } = await api.start();
    assert.equal(head.messages.length, 1);
    assert.equal(head.stats.displayMessageCount, 2);
    assert.equal(head.title, firstSend().userMessage.content);
    assert.equal(head.turnLifecycleSnapshot.activeTurnScopeId, firstSend().turnScopeId);
    assert.ok(head.nextCursor);

    const continuation = { ...selection, cursor: head.nextCursor, direction: "forward" };
    assert.equal(
      (await send(baseUrl, "display-page", continuation, "POST", "other-user")).status,
      410,
    );
    const { page: tail } = await api.next(head, head.nextCursor, "forward");
    assert.equal(tail.messages.length, 1);
    assert.equal(tail.generation, head.generation);
    assert.equal(tail.aggregateVersion, head.aggregateVersion);
    assert.equal(tail.nextCursor, null);
  });
});

test("partition HTTP paging rejects invalid input without revoking a borrowed reader", async (t) => {
  const app = await fixture(t);
  await withTestServer(app, async (baseUrl) => {
    for (const body of [[], { ...start, sessionId: "other" }, { ...start, limit: "1" }])
      assert.equal((await send(baseUrl, "detail-start", body)).status, 400);
    assert.equal((await send(baseUrl, "detail-start?limit=2", start)).status, 400);

    const { nextCursor: cursor, snapshotCursor } = await page(
      await send(baseUrl, "detail-start", start),
    );
    assert.ok(cursor);
    const conflict = await send(baseUrl, "display-page", {
      ...selection,
      cursor,
    });
    assert.equal(conflict.status, 409, await conflict.text());
    const continuation = { ...selection, cursor, direction: "forward" };
    await page(await send(baseUrl, "display-page", continuation));
    assert.deepEqual(await client(baseUrl, identity).release(snapshotCursor), {
      released: true,
    });
    const expired = await send(baseUrl, "display-page", continuation);
    assert.equal(expired.status, 410);
    assert.equal((await expired.json()).errorCode, "SESSION_PAGE_SNAPSHOT_EXPIRED");
  });
});

async function verifyReaderCapacity(t, { retentionRecords, admittedReaders }) {
  const app = await fixture(t, retentionRecords);
  await withTestServer(app, async (baseUrl) => {
    const api = client(baseUrl, identity);
    const cursors = [];
    for (let index = 0; index < admittedReaders; index++) {
      const { page: head } = await api.start();
      assert.ok(head.nextCursor);
      cursors.push(head.snapshotCursor);
    }
    await assert.rejects(api.start(), {
      status: 503,
      serverErrorCode: "SESSION_PAGE_SNAPSHOT_CAPACITY",
    });
    assert.deepEqual(await api.release(cursors.shift()), { released: true });
    const { page: recovered } = await api.start();
    assert.ok(recovered.nextCursor);
    cursors.push(recovered.snapshotCursor);
    for (const cursor of cursors) {
      assert.deepEqual(await api.release(cursor), { released: true });
    }
  });
}

test("exhausted journal snapshot slots report capacity and recover after release", (t) =>
  verifyReaderCapacity(t, { retentionRecords: 1, admittedReaders: 1 }));

test("exhausted shared page readers report capacity and recover after release", (t) => {
  const admittedReaders = QUANTITY_THRESHOLDS.sessionPageSnapshots.readers;
  return verifyReaderCapacity(t, { retentionRecords: admittedReaders + 1, admittedReaders });
});

test(
  "an expired API key cannot release a display reader; idle expiry frees its slot",
  { timeout: 10000 },
  async (t) => {
    const storage = await partitionRepositoryPerformanceFixture(t);
    await storage.commit({ messages: [1, 2].map((i) => performanceMessage("many-turns", i)) });
    const { repository, session } = storage.services;
    await repository.pageSnapshots.close();
    let snapshotTime = 0;
    repository.pageSnapshots = new SessionPageSnapshots({
      limits: { readers: 1, idleMs: 50, maxAgeMs: 500 },
      now: () => snapshotTime,
    });
    const closed = Promise.withResolvers();
    const open = repository.requireSessionReader.bind(repository);
    let closeCount = 0;
    t.mock.method(repository, "requireSessionReader", async (...args) => {
      const reader = await open(...args);
      return Object.create(reader, {
        close: {
          async value() {
            await reader.close();
            closeCount += 1;
            closed.resolve();
          },
        },
      });
    });

    const realNow = Date.now.bind(Date);
    let authOffset = 0;
    t.mock.method(Date, "now", () => realNow() + authOffset);
    const auth = createAuthService({ translateText: (key) => key });
    const scope = { userId: "u1", sessionId: "s1" };
    const issueKey = () => auth.issueApiKey({ userId: scope.userId, role: "user" });
    const originalKey = issueKey();
    const app = express();
    app.use("/internal/session", auth.requireApiKey);
    app.use(
      "/internal/session/:userId",
      auth.createUserScopeParam(USER_SCOPE_POLICY.ADMINISTRABLE),
    );
    app.use(createSessionApp({ json: true, bot: { session } }));

    await withTestServer(app, async (baseUrl) => {
      const forKey = (key) =>
        client(baseUrl, scope, (path, options) =>
          fetch(`${baseUrl}${path.slice("/api".length)}`, {
            ...options,
            headers: { ...options.headers, "x-api-key": key },
          }),
        );
      const original = forKey(originalKey);
      const { page: head } = await original.start();
      assert.ok(head.nextCursor);
      authOffset = TIME_THRESHOLDS.service.apiKeyTtlMs + 1;
      await assert.rejects(original.release(head.snapshotCursor), { status: 401 });
      const replacement = forKey(issueKey());
      await assert.rejects(replacement.start(), {
        status: 503,
        serverErrorCode: "SESSION_PAGE_SNAPSHOT_CAPACITY",
      });
      assert.equal(closeCount, 0);
      snapshotTime = 50;
      await closed.promise;
      assert.equal(closeCount, 1);
      await assert.rejects(replacement.next(head), {
        status: 410,
        serverErrorCode: "SESSION_PAGE_SNAPSHOT_EXPIRED",
      });
      const { page: recovered } = await replacement.start();
      assert.notDeepEqual(recovered.snapshotCursor, head.snapshotCursor);
      assert.deepEqual(await replacement.release(recovered.snapshotCursor), { released: true });
      assert.equal(closeCount, 2);
    });
  },
);

test("@performance cold partition HTTP first page stays within a fixed read envelope as history grows", async (t) => {
  const storage = await partitionRepositoryPerformanceFixture(t);
  const scope = { userId: "u1", sessionId: "s1" };
  let count = 0;
  let maximum;
  let stageStarted;
  let stage;
  const enter = (name) => {
    t.signal.throwIfAborted();
    stage = name;
    stageStarted = performance.now();
  };
  t.signal.addEventListener("abort", () => {
    if (stage !== undefined)
      t.diagnostic(`${stage}: aborted after ${(performance.now() - stageStarted).toFixed(1)} ms`);
  });
  for (const history of [10, 1000, 10000]) {
    enter(`${history} messages: seed`);
    const seedStarted = stageStarted;
    while (count < history) {
      t.signal.throwIfAborted();
      const messages = Array.from({ length: Math.min(32, history - count) }, () =>
        performanceMessage("many-turns", ++count),
      );
      await storage.commit({ messages });
    }
    const seedMs = performance.now() - seedStarted;
    enter(`${history} messages: reopen`);
    const reopenStarted = stageStarted;
    await storage.reopen();
    const reopenMs = performance.now() - reopenStarted;
    const session = {
      ...storage.services.session,
      getSessionDisplayData: () => assert.fail("HTTP paging must not export history"),
    };
    const app = createSessionApp({ json: true, bot: { session } });
    await withTestServer(app, async (baseUrl) => {
      const api = client(baseUrl, scope);
      enter(`${history} messages: first page`);
      const requestStarted = stageStarted;
      const {
        result: { page: head },
        work,
      } = await observeStorageIo(storage.scope.sessionDir, () => api.start());
      const requestMs = performance.now() - requestStarted;
      assert.equal(head.stats.displayMessageCount, history);
      assert.deepEqual(
        head.messages.map(({ messageUid }) => messageUid),
        [`m${history}`],
      );
      assert.ok(work.readBytes > 0);
      maximum ??= work.readBytes * 1.25 + 16 * 1024;
      assert.ok(work.readBytes <= maximum, `read ${work.readBytes} bytes, maximum ${maximum}`);
      t.diagnostic(
        `${history} messages: seed ${seedMs.toFixed(1)} ms, reopen ${reopenMs.toFixed(1)} ms, ` +
          `first page ${requestMs.toFixed(1)} ms, ${work.readBytes} bytes, ${work.readCalls} reads`,
      );
      enter(`${history} messages: release`);
      assert.deepEqual(await api.release(head.snapshotCursor), { released: true });
    });
  }
  stage = undefined;
});
