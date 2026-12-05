/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "@playwright/test";
import { TRANSFER_VERSION } from "@noobot/semantic-transfer-protocol";
import { isSessionPageSnapshotExpired } from "@noobot/session-protocol/message-read-budget";
import { resolveMessageViewKey } from "@noobot/event-protocol/message-event";
import {
  formatAttachmentIdentityRef,
  projectAttachmentIdentity,
} from "@noobot/attachment-protocol";
import { createSessionPaginationFixture } from "./helpers/session-pagination-fixture.js";
import { partitionRepositoryPerformanceFixture } from "../../../../agent/__tests__/helpers/partition-repository-performance-fixture.js";
import { repositoryMessage } from "../../../../agent/__tests__/helpers/session-repository-message.js";
import {
  createSessionApp,
  withTestServer,
} from "../../../../service/__tests__/routes/session-routes.helpers.js";
import { canonicalMessageEvent } from "../unit/modules/chat/helpers/messageEventFixture.js";

test(
  "browser restores an active turn outside the latest page without adding a URL turn",
  { timeout: 45000 },
  async (t) => {
    const storage = await partitionRepositoryPerformanceFixture(t);
    await storage.commit({
      messages: [1, 2].map((i) => repositoryMessage("many-turns", i)),
      turnTransition: {
        sessionId: "s1",
        dialogProcessId: "d2",
        turnScopeId: "t2",
        commandId: "accept-t2",
        causationId: "accept-t2",
        eventType: "turn.action_accepted",
        phase: "action",
        action: "send",
        presentationMessageId: "presentation-2",
        executionId: "agent:t2",
        executionKind: "agent",
        rootExecutionId: "agent:t2",
      },
    });
    for (let offset = 3; offset <= 103; offset += 20) {
      await storage.commit({
        messages: Array.from({ length: 20 }, (_, index) =>
          repositoryMessage("many-turns", offset + index),
        ),
      });
    }
    const app = createSessionApp({ json: true, bot: { session: storage.services.session } });
    await withTestServer(app, async (baseUrl) => {
      const server = await createSessionPaginationFixture(t, baseUrl);
      await server.listen(0);
      const browser = await chromium.launch();
      try {
        const page = await browser.newPage();
        const url = `${server.resolvedUrls.local[0]}__pagination?renderRows&session=s1`;
        async function verify(action, target, turn) {
          await page.waitForFunction(() => window.ready, undefined, { timeout: 10000 });
          const [start] = await Promise.all([
            page.waitForResponse((res) => res.url().endsWith("/s1/detail-start")),
            page.evaluate((name) => window.actions[name](), action),
          ]);
          assert.equal(start.status(), 200);
          assert.equal(start.request().postDataJSON().navigationTurnScopeId, turn ?? undefined);
          const { page: detail } = await start.json();
          assert.equal(detail.turnLifecycleSnapshot.activeTurnScopeId, "t2");
          assert.equal(detail.messages[0].turnScopeId, target);
          assert.ok(detail.stats.displayMessageCount > detail.messages.length);
          await page.waitForFunction(
            (messageKey) => {
              const anchor = window.actions.navigationAnchor();
              if (anchor?.messageKey !== messageKey) return false;
              const row = document.querySelector(
                '[data-chat-message-anchor="' + CSS.escape(anchor.id) + '"]',
              );
              const wrap = row?.closest(".el-scrollbar__wrap");
              return (
                wrap &&
                Math.abs(row.getBoundingClientRect().top - wrap.getBoundingClientRect().top) <= 16
              );
            },
            resolveMessageViewKey(detail.messages[0]),
            { timeout: 5000 },
          );
          assert.equal(new URL(page.url()).searchParams.get("turn"), turn);
        }
        await page.goto(url);
        await verify("initial", "t2", null);
        await page.reload();
        await verify("initial", "t2", null);
        await page.goto(`${url}&turn=t3`);
        await verify("initial", "t3", "t3");
        await page.evaluate(() => window.actions.dispose());
      } finally {
        await browser.close();
      }
    });
  },
);

test(
  "long-history browser entry points retain bounded pages and release old snapshots",
  { timeout: 120000 },
  async (t) => {
    const storage = await partitionRepositoryPerformanceFixture(t);
    const snapshots = storage.services.repository.pageSnapshots;
    let snapshotTime = 0;
    t.mock.method(snapshots, "now", () => snapshotTime);
    const expireDisplaySnapshots = async () => {
      snapshotTime += snapshots.limits.idleMs;
      await snapshots.expire();
    };
    const [attachment] = await storage.services.runtime.attachmentService.ingest({
      userId: "u1",
      sessionId: "s1",
      attachmentSource: "user",
      attachments: [{ name: "report-source.txt", mimeType: "text/plain", contentBase64: "YQ==" }],
    });
    const attachmentRef = formatAttachmentIdentityRef(projectAttachmentIdentity(attachment));
    const referenceContent = `[report](report.txt) [source](${attachmentRef})`;
    const historyMessage = (sequence) => {
      const message = repositoryMessage("many-turns", sequence);
      if (sequence === 1) message.attachments = [attachment];
      if (sequence === 1 || sequence === 599)
        message.mutationRefs = [
          {
            mutationId: "report-change",
            revision: sequence === 1 ? 1 : 2,
            operation: "update",
            locator: { view: "workspace", path: "report.txt" },
            fileName: "report.txt",
            beforeSha256: "a".repeat(64),
            afterSha256: "b".repeat(64),
            size: 1,
            additions: 1,
            deletions: 0,
            snapshot: "available",
          },
        ];
      if (sequence === 300 || sequence === 600) message.content = referenceContent;
      return message;
    };
    for (let offset = 0; offset < 600; offset += 20)
      await storage.commit({
        messages: Array.from({ length: 20 }, (_, i) => historyMessage(offset + i + 1)),
      });
    const exported = [];
    const app = createSessionApp({
      json: true,
      bot: {
        session: {
          ...storage.services.session,
          getSessionDisplayData() {
            exported.push(true);
            throw new Error("Full session export is forbidden");
          },
        },
      },
    });
    await withTestServer(app, async (baseUrl) => {
      const server = await createSessionPaginationFixture(t, baseUrl);
      await server.listen(0);
      const browser = await chromium.launch();
      t.after(() => browser.close());
      const page = await browser.newPage();
      const errors = [],
        requests = [],
        responses = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("request", (request) => {
        if (request.url().includes("/api/internal/session/"))
          requests.push({
            url: new URL(request.url()).pathname,
            method: request.method(),
            body: request.postDataJSON(),
          });
      });
      page.on("response", (response) => {
        if (
          response.request().method() === "POST" &&
          response.ok() &&
          (response.url().endsWith("/detail-start") || response.url().endsWith("/display-page"))
        )
          responses.push(response.json());
      });
      await page.goto(`${server.resolvedUrls.local[0]}__pagination`);
      await page
        .waitForFunction(() => window.ready, undefined, { timeout: 5000 })
        .catch((error) => {
          throw new Error(`Pagination fixture did not start: ${errors.join("; ")}`, {
            cause: error,
          });
        });
      const state = () => page.evaluate(() => window.actions.state());
      const run = (method) => page.evaluate((method) => window.actions[method](), method);
      const resourceRequestCount = () =>
        requests.filter((r) => r.url.endsWith("/display-resources")).length;
      const readResources = async (id = "m600") => {
        const before = resourceRequestCount();
        const result = await page.evaluate((id) => window.actions.resources(id), id);
        assert.ok(resourceRequestCount() - before <= 6);
        return result;
      };
      await page.setViewportSize({ width: 320, height: 640 });
      const firstPageGate = Promise.withResolvers();
      await page.route(
        "**/detail-start",
        async (route) => {
          await firstPageGate.promise;
          await route.fulfill({
            status: 503,
            json: { ok: false, error: "First history page unavailable" },
          });
        },
        { times: 1 },
      );
      const opening = run("initial");
      const loadingStatus = page.locator(".msg-list").getByRole("status");
      try {
        await loadingStatus.waitFor();
        assert.match(await loadingStatus.innerText(), /loading/i);
        const bounds = await loadingStatus.boundingBox();
        assert.ok(bounds.height <= 24 && bounds.x + bounds.width <= 320);
        assert.equal(await page.locator(".msg-list .el-skeleton").count(), 0);
      } finally {
        firstPageGate.resolve();
        await opening;
      }
      await loadingStatus.waitFor({ state: "hidden" });
      const firstPageError = page.getByText("First history page unavailable", { exact: true });
      await firstPageError.waitFor();
      assert.equal(await page.locator(".msg-list .empty-state p").count(), 0);
      const retry = page.getByRole("button", { name: "Refresh history" });
      const [retryStart] = await Promise.all([
        page.waitForResponse("**/detail-start"),
        retry.click({ timeout: 3000 }),
      ]);
      assert.equal(retryStart.status(), 200);
      await firstPageError.waitFor({ state: "hidden" });
      await page.getByRole("button", { name: "Load older messages" }).waitFor();
      const initial = await state();
      assert.ok(initial.count > 0 && initial.count < initial.total);
      assert.equal(initial.total, 600);
      assert.equal(initial.older, true);
      assert.equal(requests.filter((r) => r.url.endsWith("/detail-start")).length, 2);
      const initialResourceOffset = requests.length;
      const initialResources = await readResources();
      const initialResourceKinds = requests
        .slice(initialResourceOffset)
        .filter((request) => request.url.endsWith("/display-resources"))
        .map(({ body }) => body.resource.kind);
      assert.deepEqual(initialResourceKinds, ["key", "key", "revision"]);
      assert.equal(initialResources.attachments.length, 1);
      assert.equal(initialResources.link.status, "mutation");
      assert.equal(initialResources.link.mutationRef.revision, 2);
      await page.route(
        "**/unavailable-route/detail-start",
        (route) =>
          route.fulfill({
            status: 503,
            json: { ok: false, error: "Routed session unavailable" },
          }),
        { times: 1 },
      );
      assert.equal(await page.evaluate(() => window.actions.openRoute("unavailable-route")), false);
      assert.equal((await state()).snapshotToken, initial.snapshotToken);
      assert.deepEqual((await state()).keys, initial.keys);
      assert.deepEqual(await readResources(), initialResources);
      assert.equal(requests.filter((r) => r.method === "DELETE").length, 0);
      await run("content");
      assert.deepEqual(await page.locator("li").allTextContents(), [
        ...Array(initial.count - 1).fill(JSON.stringify("x".repeat(1024))),
        JSON.stringify(referenceContent),
      ]);
      const before = await state();
      await run("older");
      const older = await state();
      assert.ok(older.count > before.count);
      assert.deepEqual(older.keys.slice(-before.count), before.keys);
      assert.equal(new Set(older.keys).size, older.count);
      const abortContinuation = async (route) => {
        if (route.request().method() === "POST") await route.abort("failed");
        else await route.continue();
      };
      await page.route("**/display-page", abortContinuation);
      const failedRelease = page.waitForResponse(
        (response) =>
          response.request().method() === "DELETE" && response.url().endsWith("/display-page"),
      );
      await assert.rejects(run("older"));
      assert.equal((await failedRelease).status(), 200);
      assert.deepEqual((await state()).keys, older.keys);
      const resourcesBeforeRetry = resourceRequestCount();
      await assert.rejects(readResources());
      assert.equal(resourceRequestCount(), resourcesBeforeRetry);
      const attempts = requests.filter(
        (r) => r.url.endsWith("/display-page") && r.method === "POST",
      ).length;
      await assert.rejects(run("older"));
      assert.equal(
        requests.filter((r) => r.url.endsWith("/display-page") && r.method === "POST").length,
        attempts,
      );
      await page.unroute("**/display-page", abortContinuation);
      await run("reconnect");
      assert.equal((await state()).count, initial.count);
      assert.deepEqual(await readResources(), initialResources);
      await run("refresh");
      assert.equal((await state()).count, initial.count);
      const refreshHistory = page.getByRole("button", { name: "Refresh history" });
      const loadOlder = page.getByRole("button", { name: "Load older messages" });
      const resourceToken = () =>
        requests.findLast((r) => r.url.endsWith("/display-resources")).body.snapshotCursor.token;
      const refreshExpiredHistory = async (previousToken) => {
        await refreshHistory.click();
        await page.waitForFunction(
          (token) => window.actions.state().snapshotToken !== token,
          previousToken,
        );
        await loadOlder.waitFor();
      };
      const assertExpiredResponse = async (responsePromise) => {
        const response = await responsePromise;
        assert.equal(response.status(), 410);
        assert.ok(
          isSessionPageSnapshotExpired({
            status: response.status(),
            serverErrorCode: (await response.json()).errorCode,
          }),
        );
        await page
          .getByText("This history view has expired. Refresh history to continue.")
          .waitFor();
      };
      await expireDisplaySnapshots();
      const failedResources = page.waitForResponse("**/display-resources");
      await assert.rejects(readResources());
      await assertExpiredResponse(failedResources);
      const expiredToken = resourceToken();
      assert.equal(expiredToken, (await state()).snapshotToken);
      await refreshExpiredHistory(expiredToken);
      assert.deepEqual(await readResources(), initialResources);
      const recoveredToken = resourceToken();
      assert.equal(recoveredToken, (await state()).snapshotToken);
      assert.notEqual(recoveredToken, expiredToken);
      await expireDisplaySnapshots();
      const failedPage = page.waitForResponse(
        (response) =>
          response.request().method() === "POST" && response.url().endsWith("/display-page"),
      );
      await loadOlder.click();
      await assertExpiredResponse(failedPage);
      assert.equal((await state()).count, initial.count);
      await refreshExpiredHistory(recoveredToken);
      const recoveredPage = page.waitForResponse(
        (response) =>
          response.request().method() === "POST" && response.url().endsWith("/display-page"),
      );
      await loadOlder.click();
      assert.equal((await recoveredPage).status(), 200);
      await page.waitForFunction((count) => window.actions.state().count > count, initial.count);
      assert.deepEqual(await readResources(), initialResources);
      const currentToken = resourceToken();
      assert.equal(currentToken, (await state()).snapshotToken);
      assert.notEqual(currentToken, recoveredToken);
      assert.notEqual(currentToken, expiredToken);
      while ((await state()).older) await run("older");
      assert.equal((await state()).count, 600);
      assert.deepEqual(await readResources(), initialResources);
      const historicalResources = await readResources("m300");
      assert.equal(historicalResources.attachments.length, 1);
      assert.equal(historicalResources.link.reason, "snapshot_overwritten");
      assert.equal(historicalResources.link.latest.mutationRef.revision, 2);
      await expireDisplaySnapshots();
      const failedLastPageResources = page.waitForResponse("**/display-resources");
      await assert.rejects(readResources());
      await assertExpiredResponse(failedLastPageResources);
      assert.equal((await state()).count, 600);
      await refreshExpiredHistory(currentToken);
      assert.deepEqual(await readResources(), initialResources);
      await run("older");
      const beforeDeletion = await state();
      assert.notEqual(
        await page.locator('li[data-key*="m500"]').textContent(),
        JSON.stringify("x".repeat(1024)),
      );
      const firstRemoved = 500;
      await storage.commit({
        messageDeletion: {
          commandId: "delete-visible-turn",
          anchor: { turnScopeId: historyMessage(firstRemoved).turnScopeId },
        },
      });
      const deletedContent = page.waitForResponse("**/message-content-page");
      await assert.rejects(page.evaluate(() => window.actions.body("m500")));
      const deletedResponse = await deletedContent;
      assert.equal(deletedResponse.status(), 404);
      assert.equal((await deletedResponse.json()).errorCode, "SESSION_MESSAGE_NOT_FOUND");
      await page
        .getByText("Messages in this history view have changed. Refresh history to continue.")
        .waitFor();
      assert.deepEqual((await state()).keys, beforeDeletion.keys);
      await refreshExpiredHistory(beforeDeletion.snapshotToken);
      assert.equal((await state()).total, firstRemoved - 1);
      await run("older");
      const { messageUids } = await state();
      assert.deepEqual(
        messageUids,
        Array.from(
          { length: messageUids.length },
          (_, i) => historyMessage(firstRemoved - messageUids.length + i).messageUid,
        ),
      );
      assert.equal(await page.evaluate(() => window.actions.body("m499")), "x".repeat(1024));
      const resourceRequests = requests.filter((r) => r.url.endsWith("/display-resources"));
      assert.ok(resourceRequests.length > 0);
      assert.ok(resourceRequests.every((r) => r.body.limit === 64 && r.body.maxBytes > 0));
      const startRequests = requests.filter((r) => r.url.endsWith("/detail-start"));
      assert.equal(startRequests.filter((r) => r.url.endsWith("/s1/detail-start")).length, 8);
      assert.equal(
        startRequests.filter((r) => r.url.endsWith("/unavailable-route/detail-start")).length,
        1,
      );
      assert.equal(startRequests.length, 9);
      assert.ok(
        requests.filter((r) => r.url.endsWith("/display-page") && r.method === "DELETE").length >=
          2,
      );
      const pages = await Promise.all(responses);
      assert.ok(pages.every(({ page }) => page.messages.length <= 64));
      assert.ok(
        pages.every(({ page }) =>
          page.messages.every(
            (row) =>
              row.turnPlaceholder === true ||
              (!Object.hasOwn(row, "content") && row.contentReference),
          ),
        ),
      );
      assert.deepEqual(exported, []);
      assert.deepEqual(errors, []);
      assert.deepEqual((await state()).errors, [
        { type: "error", message: "Routed session unavailable" },
      ]);
      const deletes = requests.filter((r) => r.method === "DELETE").length;
      const releaseResponse = page.waitForResponse(
        (response) =>
          response.request().method() === "DELETE" && response.url().endsWith("/display-page"),
      );
      await run("dispose");
      assert.equal((await releaseResponse).status(), 200);
      assert.ok(requests.filter((r) => r.method === "DELETE").length > deletes);
      assert.ok(!requests.some((r) => /\/s1$/.test(r.url)));
      console.log(
        JSON.stringify({
          history: 600,
          firstPage: initial.count,
          afterOlder: older.count,
          startRequests,
          releases: requests.filter((r) => r.method === "DELETE").length,
        }),
      );
      const narrow = await browser.newPage({ viewport: { width: 320, height: 640 } });
      const narrowErrors = [];
      const contentResponses = [];
      narrow.on("pageerror", (error) => narrowErrors.push(error.message));
      narrow.on("response", (response) => {
        if (response.url().endsWith("/message-content-page"))
          contentResponses.push(response.status());
      });
      const contentGate = Promise.withResolvers();
      const neighboringContentGate = Promise.withResolvers();
      const firstMessageUid = `m${601 - initial.count}`;
      await narrow.route("**/message-content-page", async (route) => {
        const gate =
          route.request().postDataJSON().messageUid === firstMessageUid
            ? contentGate
            : neighboringContentGate;
        await gate.promise;
        await route.continue();
      });
      try {
        await narrow.goto(`${server.resolvedUrls.local[0]}__pagination?renderRows`);
        await narrow.waitForFunction(() => window.ready);
        await narrow.evaluate(() => window.actions.initial());
        await narrow.locator(".msg-virtual-row.is-last").waitFor({ timeout: 10000 });
        await narrow.locator(".el-scrollbar__wrap").evaluate((wrap) => {
          wrap.scrollTop = 0;
        });
        const first = narrow.locator('.msg-virtual-row[data-index="0"]');
        const status = first.getByRole("status");
        const bounds = await status.evaluate(
          (element) => element.getBoundingClientRect().toJSON(),
          undefined,
          { timeout: 10000 },
        );
        assert.ok(bounds.height <= 24 && bounds.x + bounds.width <= 320);
        assert.equal(await first.locator(".el-skeleton").count(), 0);
        neighboringContentGate.resolve();

        const anchor = narrow.locator('.msg-virtual-row[data-index="1"]');
        try {
          await anchor.locator(".base-markdown-content").waitFor({ timeout: 10000 });
        } catch (cause) {
          const details = await narrow.locator(".msg-list").innerText();
          throw new Error(
            `Narrow history anchor did not render: ${JSON.stringify({ details, narrowErrors, contentResponses })}`,
            { cause },
          );
        }
        await anchor.evaluate((row) => {
          const wrap = row.closest(".el-scrollbar__wrap");
          wrap.scrollTop += row.getBoundingClientRect().top - wrap.getBoundingClientRect().top + 12;
        });
        const anchorTop = () =>
          anchor.evaluate((row) =>
            Math.round(
              row.getBoundingClientRect().top -
                row.closest(".el-scrollbar__wrap").getBoundingClientRect().top,
            ),
          );
        const beforeLoad = await anchorTop();
        assert.ok(Math.abs(beforeLoad + 12) <= 2, `anchor before loading: ${beforeLoad}px`);
        contentGate.resolve();
        await first
          .locator(".base-markdown-content")
          .waitFor({ state: "attached", timeout: 10000 });
        await status.waitFor({ state: "detached", timeout: 10000 });
        await narrow.evaluate(
          () =>
            new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
        );
        const afterLoad = await anchorTop();
        assert.ok(Math.abs(afterLoad - beforeLoad) <= 3, `anchor after loading: ${afterLoad}px`);
        await narrow.evaluate(() => window.actions.dispose());
      } finally {
        contentGate.resolve();
        neighboringContentGate.resolve();
        await narrow.close();
      }
    });
  },
);

test(
  "persisted turn artifacts render after refresh during a run and after completion",
  { timeout: 60000 },
  async (t) => {
    const storage = await partitionRepositoryPerformanceFixture(t);
    const user = repositoryMessage("long-turn", 1);
    const { sessionId, dialogProcessId, turnScopeId, ts } = user;
    const presentationMessageId = "presentation-t1";
    const identity = { sessionId, dialogProcessId, turnScopeId };
    async function transition(eventType, phase, details, messages = []) {
      const commandId = `${turnScopeId}:${eventType}`;
      const { result } = await storage.commit({
        messages,
        turnTransition: {
          ...identity,
          eventType,
          phase,
          commandId,
          causationId: commandId,
          ...details,
        },
      });
      assert.equal(result.turnTransition.applied, true, result.turnTransition.reason);
    }
    await transition(
      "turn.action_accepted",
      "action",
      {
        action: "send",
        presentationMessageId,
        executionId: "agent:t1",
        executionKind: "agent",
        rootExecutionId: "agent:t1",
      },
      [user],
    );
    await transition("turn.processing_started", "processing", {});
    const mutation = (fileName, operation) => ({
      mutationId: fileName,
      revision: 1,
      operation,
      locator: { view: "workspace", path: fileName },
      fileName,
      beforeSha256: operation === "create" ? null : "a".repeat(64),
      afterSha256: "b".repeat(64),
      size: 1,
      additions: 1,
      deletions: 0,
      snapshot: "available",
    });
    const write = mutation("written.txt", "create");
    const patch = mutation("updated.txt", "update");
    const transfer = {
      protocol: "noobot.semantic-transfer",
      version: TRANSFER_VERSION,
      transferId: "transfer-1",
      presentationMessageId,
      identity: {
        sessionId,
        turnScopeId,
        runId: "run-1",
        producer: { type: "plugin", id: "test" },
      },
      direction: "output",
      payload: {
        mode: "attachment",
        attachments: [
          {
            identity: { attachmentId: "file-1", sessionId, attachmentSource: "model" },
            role: "primary",
            name: "tool-output.txt",
            mimeType: "text/plain",
          },
        ],
      },
      intent: {
        source: "plugin",
        reason: "semantic_transfer_tool_result",
        scenario: "tool",
        strategy: "tool_result_text",
      },
      meta: { persisted: true },
    };
    const result = (toolName, facts) => ({
      ...identity,
      messageUid: `result-${toolName}`,
      role: "tool",
      type: "tool_result",
      presentationMessageId,
      tool_call_id: `call-${toolName}`,
      toolName,
      content: '{"ok":true}',
      attachments: [],
      ts,
      ...facts,
    });
    await storage.commit({
      messages: [
        result("execute_script", { transferEnvelopes: [transfer] }),
        result("write_file", { mutationRefs: [write] }),
        result("patch_file", { mutationRefs: [patch] }),
      ],
    });
    await storage.reopen();
    const app = createSessionApp({ json: true, bot: { session: storage.services.session } });
    await withTestServer(app, async (baseUrl) => {
      const server = await createSessionPaginationFixture(t, baseUrl);
      await server.listen(0);
      const browser = await chromium.launch();
      t.after(() => browser.close());
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const bodyGate = Promise.withResolvers();
      await page.route("**/message-content-page", async (route) => {
        await bodyGate.promise;
        await route.abort();
      });
      const openSession = async () => {
        await page.waitForFunction(() => window.ready);
        await page.evaluate(() => window.actions.initial());
      };
      const checkArtifacts = async () => {
        for (const [tab, fileName] of [
          ["attachments", "tool-output.txt"],
          ["write-files", "written.txt"],
          ["patch-files", "updated.txt"],
        ]) {
          await page.locator(`[role=tab][data-tab-name=${tab}]`).click({ timeout: 10000 });
          const entry = page.getByRole("tabpanel").getByText(fileName, { exact: true });
          await entry.waitFor({ timeout: 10000 });
          assert.equal(await entry.count(), 1);
        }
      };
      try {
        await page.goto(`${server.resolvedUrls.local[0]}__pagination?renderRows`);
        await openSession();
        await checkArtifacts();
        await page.reload();
        await openSession();
        await checkArtifacts();
        await page.evaluate((facts) => window.actions.applyLiveArtifacts(facts), {
          transfer,
          write,
          nextWrite: mutation("new-live.txt", "create"),
        });
        await checkArtifacts();
        await page.locator("[role=tab][data-tab-name=write-files]").click();
        await page.getByRole("tabpanel").getByText("new-live.txt", { exact: true }).waitFor();
        await transition("turn.processing_completed", "completion", {
          completionCommitId: "t1:completed",
        });
        await transition(
          "turn.completed",
          "completion",
          {
            commandId: "t1:completed",
            terminalStatus: { command: "completed" },
          },
          [
            {
              ...identity,
              messageUid: "answer",
              modelMessageId: "answer",
              role: "assistant",
              type: "message",
              presentationMessageId,
              content: "Done",
              attachments: [],
              ts,
            },
          ],
        );
        const applied = await page.evaluate(
          (envelope) => window.actions.applyFinal(envelope),
          canonicalMessageEvent({
            ...identity,
            presentationMessageId,
            eventType: "authoritative_final_content",
            text: "Done",
            sequence: 10,
          }),
        );
        assert.equal(applied.content, "Done", JSON.stringify(applied));
        await page.getByText("Done", { exact: true }).waitFor({ timeout: 5000 });
        assert.equal(await page.getByText("Done", { exact: true }).count(), 1);
        await checkArtifacts();
        await page.reload();
        await openSession();
        await checkArtifacts();
        assert.deepEqual(errors, []);
      } finally {
        const unroute = page.unrouteAll({ behavior: "wait" });
        bodyGate.resolve();
        await unroute;
        await page.close();
      }
    });
  },
);
