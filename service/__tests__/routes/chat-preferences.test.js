/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { withTestServer } from "./session-routes.helpers.js";
import { registerAuthRoutes } from "../../routes/auth-routes.js";
import { createUserPreferencesService } from "../../services/user-preferences-service.js";

test("authenticated preferences survive port and service changes with isolated revisions", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "chat-pref-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const create = () => createUserPreferencesService((id) => join(root, id));
  function server(run) {
    const app = express();
    app.use(express.json());
    registerAuthRoutes(app, {
      userPreferences: create(),
      runBotOperation: (fn) => fn(),
      workspaceService: { ensureUserWorkspace: async () => {} },
      loadUserConfigForUser: async () => ({}),
      globalConfigProvider: () => ({
        superAdmin: { userId: "admin", connectCode: "fixture" },
        scenarios: {},
        providers: {},
      }),
      connectorRuntime: { unlockUser: async () => {} },
      issueApiKey: () => "test",
      requireSuperAdmin: (_req, _res, next) => next(),
      requireApiKey: (req, res, next) => {
        if (req.get("x-api-key") !== "test") return res.sendStatus(401);
        req.auth = { userId: "admin" };
        next();
      },
      translateText: (key) => key,
    });
    return withTestServer(app, run);
  }
  const connect = async (base) =>
    (
      await (
        await fetch(base + "/internal/connect", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: "admin", connectCode: "fixture" }),
        })
      ).json()
    ).preferences;
  await server(async (base) => {
    assert.equal((await connect(base)).revision, 0);
    const url = base + "/internal/preferences/chat";
    assert.equal((await fetch(url, { method: "PATCH" })).status, 401);
    const patch = (revision, changes) =>
      fetch(url, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", "x-api-key": "test" },
        body: JSON.stringify({ version: 1, revision, changes }),
      });
    for (const bad of [
      { userId: "other" },
      { streamOutput: "false" },
      { pluginOptions: { a: { apiKey: "x" } } },
      { safeConfirmLevel: "invalid" },
    ])
      assert.equal((await patch(0, bad)).status, 400);
    const results = await Promise.all(
      [1, 2].map(() =>
        patch(0, { streamOutput: false, selectedPlugins: [], memoryModels: { a: "one" } }),
      ),
    );
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await patch(1, { memoryModels: { b: "" } })).status, 200);
  });
  await server(async (base) =>
    assert.deepEqual(await connect(base), {
      version: 1,
      revision: 2,
      values: { streamOutput: false, selectedPlugins: [], memoryModels: { a: "one", b: "" } },
    }),
  );
  assert.equal((await create().load("other")).revision, 0);
});
