/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { partitionRepositoryPerformanceFixture } from "../../../agent/__tests__/helpers/partition-repository-performance-fixture.js";
import {
  superviseExecution,
  stopTask,
} from "../../../agent/src/runtime/tool-tasks/task-supervisor.js";
import { express, registerSessionRoutes, withTestServer } from "./session-routes.helpers.js";
import { createAuthService, USER_SCOPE_POLICY } from "../../services/auth-service.js";

test("background task HTTP list, detail, stream and termination share durable state", async (t) => {
  const storage = await partitionRepositoryPerformanceFixture(t);
  const scope = {
    ...storage.scope,
    userId: "u1",
    sessionId: "s1",
    turnScopeId: "original-turn",
    dialogProcessId: "dialog",
    toolCallId: "call",
    toolName: "execute_script",
  };
  const completion = Promise.withResolvers();
  const events = new EventEmitter();
  events.on("error", (error) => assert.fail(error));
  let cancellations = 0;
  const receipt = await superviseExecution({
    scope,
    events,
    foregroundMs: 5,
    overdueMs: 60000,
    execution: {
      start: () => ({
        completion: completion.promise,
        cancel() {
          cancellations++;
          completion.resolve({ status: "cancelled", result: { output: { ok: false } } });
        },
      }),
    },
  });
  const auth = createAuthService({ translateText: (key) => key });
  const ownerKey = auth.issueApiKey({ userId: "u1", role: "user" });
  const otherKey = auth.issueApiKey({ userId: "u2", role: "user" });
  const app = express();
  app.use(express.json());
  app.use(auth.requireApiKey);
  app.param("userId", auth.createUserScopeParam(USER_SCOPE_POLICY.ADMINISTRABLE));
  registerSessionRoutes(app, { bot: { session: storage.services.session } });
  try {
    await withTestServer(app, async (base) => {
      const url = `${base}/internal/session/u1/s1/background-tasks`;
      const authorizedFetch = (target, options = {}) =>
        fetch(target, { ...options, headers: { "x-api-key": ownerKey } });
      for (const [path, method] of [
        ["", "GET"],
        ["/../events", "GET"],
        [`/${receipt.taskId}`, "GET"],
        [`/${receipt.taskId}/terminate`, "POST"],
        ...["force_stop", "reconcile", "archive", "hide", "restore"].map((action) => [
          `/${receipt.taskId}/${action}`,
          "POST",
        ]),
      ]) {
        assert.equal((await fetch(url + path, { method })).status, 401);
        assert.equal(
          (await fetch(url + path, { method, headers: { "x-api-key": otherKey } })).status,
          403,
        );
      }
      assert.equal(cancellations, 0, "Rejected requests must not stop the task");
      const list = await (await authorizedFetch(url)).json();
      assert.equal(list.ok, true, JSON.stringify(list));
      assert.deepEqual(
        list.tasks.map((task) => task.taskId),
        [receipt.taskId],
      );
      assert.equal(list.tasks[0].version, 2);
      assert.deepEqual(list.tasks[0].availableActions, ["view_output", "reconcile", "stop"]);
      const checked = await (
        await authorizedFetch(`${url}/${receipt.taskId}/reconcile`, { method: "POST" })
      ).json();
      assert.equal(checked.task.operation, "idle");
      assert.ok(checked.task.checkedAt);
      assert.equal(checked.task.status, "running");
      const streamController = new AbortController();
      const stream = await authorizedFetch(`${base}/internal/session/u1/s1/events`, {
        signal: streamController.signal,
      });
      assert.match(stream.headers.get("content-type"), /application\/x-ndjson/);
      const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
      try {
        const first = await reader.read();
        const snapshot = JSON.parse(first.value.trim().split("\n")[0]);
        assert.equal(snapshot.type, "session.snapshot");
        assert.equal(snapshot.payload.tasks[0].status, "running");
        let sequence = snapshot.sequence;
        const response = await authorizedFetch(`${url}/${receipt.taskId}/terminate`, {
          method: "POST",
        });
        assert.equal(response.status, 200);
        const { task } = await response.json();
        assert.equal(task.status, "cancelled");
        assert.equal(task.turnScopeId, "original-turn");
        assert.equal(cancellations, 1);
        const timeout = setTimeout(() => streamController.abort(), 5000);
        const revisions = [];
        let remainder = "";
        try {
          while (!revisions.some((entry) => entry.status === "cancelled")) {
            const next = await reader.read();
            assert.equal(next.done, false, "Task stream closed before delivering settlement");
            const lines = (remainder + next.value).split("\n");
            remainder = lines.pop();
            for (const line of lines) {
              const delta = JSON.parse(line);
              assert.equal(delta.sequence, ++sequence);
              assert.equal(delta.type, "background_task.upserted");
              const entry = delta.payload;
              if (entry?.taskId === receipt.taskId) revisions.push(entry);
            }
          }
        } finally {
          clearTimeout(timeout);
        }
        assert.deepEqual(
          revisions
            .filter((entry) => entry.revision > checked.task.revision)
            .map((entry) => (entry.operation === "idle" ? entry.status : entry.operation)),
          ["stopping", "cancelled"],
        );
        assert.equal(revisions.at(-1).turnScopeId, "original-turn");
        const detail = await (await authorizedFetch(`${url}/${receipt.taskId}`)).json();
        assert.equal(detail.task.status, "cancelled");
        assert.deepEqual(detail.task.result, { output: { ok: false } });
        await authorizedFetch(`${url}/${receipt.taskId}/terminate`, { method: "POST" });
        assert.equal(cancellations, 1);
        const archived = await (
          await authorizedFetch(`${url}/${receipt.taskId}/archive`, { method: "POST" })
        ).json();
        assert.deepEqual(archived.task.availableActions, ["view_output", "restore"]);
        assert.deepEqual(archived.task.result, detail.task.result);
        assert.equal((await authorizedFetch(`${url}/invalid`)).status, 400);
        assert.equal((await authorizedFetch(`${url}?unsupported=1`)).status, 400);
      } finally {
        streamController.abort();
        await reader.cancel().catch((error) => {
          if (error.name !== "AbortError") throw error;
        });
      }
    });
  } finally {
    await stopTask(scope, receipt.taskId);
  }
});
