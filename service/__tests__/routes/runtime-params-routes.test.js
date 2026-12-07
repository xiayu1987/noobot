/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import express from "express";
import { createServer } from "node:http";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readPluginRuntimeParamReceipt } from "@noobot/plugin-runtime";
import { listenHttpTestServer } from "@noobot/shared/testing/http-test-server";
import { RUNTIME_PARAMS_API } from "@noobot/shared/runtime-params";
import { createAuthService } from "../../services/auth-service.js";
import { registerRuntimeParamsRoutes } from "../../routes/runtime-params-routes.js";

test("runtime parameter HTTP API enforces real authentication, authorization, validation and revisions", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "runtime-params-api-"));
  const app = express();
  app.use(express.json());
  const auth = createAuthService({ translateText: (key) => key });
  const admin = auth.issueApiKey({ userId: "admin", role: "super_admin" });
  const user = auth.issueApiKey({ userId: "ordinary", role: "user" });
  const readUnloadedReceipt = (id, param) => readPluginRuntimeParamReceipt(undefined, id, param);
  registerRuntimeParamsRoutes(app, {
    ...auth,
    workspaceRootPath: () => root,
    readAgentRuntimeParamReceipt: readUnloadedReceipt,
    readServiceRuntimeParamReceipt: readUnloadedReceipt,
  });
  const server = await listenHttpTestServer(createServer(app));
  t.after(async () => {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    fs.rmSync(root, { recursive: true, force: true });
  });
  const url = `http://127.0.0.1:${server.address().port}${RUNTIME_PARAMS_API}`;
  const request = (token, method = "GET", body) =>
    fetch(url, {
      method,
      headers: { ...(token ? { "x-api-key": token } : {}), "Content-Type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  assert.equal((await request(null)).status, 401);
  assert.equal((await request(user)).status, 403);
  assert.equal((await request(user, "PUT", { revision: 0, overrides: {} })).status, 403);
  const initial = await request(admin);
  assert.equal(initial.status, 200);
  const { catalogRevision } = await initial.json();
  assert.equal(
    (await request(admin, "PUT", { revision: 0, catalogRevision: "stale", overrides: {} })).status,
    409,
  );
  const invalid = await request(admin, "PUT", {
    revision: 0,
    catalogRevision,
    overrides: { "quantity.memory.maxItems": -1 },
  });
  assert.equal(invalid.status, 400);
  assert.deepEqual(fs.readdirSync(root), []);
  const updates = await Promise.all(
    [41, 42].map((value) =>
      request(admin, "PUT", {
        revision: 0,
        catalogRevision,
        overrides: { "quantity.memory.maxItems": value },
      }),
    ),
  );
  assert.deepEqual(updates.map((result) => result.status).sort(), [200, 409]);
  const state = await (await request(admin)).json();
  assert.equal(state.revision, 1);
  assert.equal(state.activeRevision, 0);
  assert.equal(state.restartRequired, true);
  assert.equal(state.lastChange.actor, "admin");
});

test("the Workflow node timer uses the saved value only after restarting the host", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "workflow-runtime-params-restart-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const probe = fileURLToPath(
    new URL("../helpers/workflow-runtime-params-probe.js", import.meta.url),
  );
  for (const phase of ["save", "restart"]) {
    const child = spawnSync(process.execPath, [probe, root, phase, "2345"], {
      encoding: "utf8",
      timeout: 10000,
    });
    assert.equal(child.error, undefined, phase);
    assert.equal(child.status, 0, `${phase}: ${child.stderr}`);
  }
});

test("Harness JSONL relations reject invalid saves and actual flush and retry change only after restart", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "harness-runtime-params-restart-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const probe = fileURLToPath(
    new URL("../helpers/harness-runtime-params-probe.js", import.meta.url),
  );
  for (const phase of ["save", "restart"]) {
    const child = spawnSync(process.execPath, [probe, root, phase], {
      encoding: "utf8",
      timeout: 10000,
    });
    assert.equal(child.error, undefined, phase);
    assert.equal(child.status, 0, `${phase}: ${child.stderr}`);
  }
});
