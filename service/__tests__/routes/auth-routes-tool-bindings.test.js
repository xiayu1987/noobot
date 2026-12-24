/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { emptyPreferences } from "@noobot/shared/chat-preferences";
import test from "node:test";
import express from "express";
import { registerAuthRoutes } from "../../routes/auth-routes.js";
import { withTestServer } from "./session-routes.helpers.js";

for (const userId of ["admin", "user"]) {
  for (const bindingName of ["user_read", "invalid.name"]) {
    test(`connect retries failed config and exposes tool bindings for ${userId}: ${bindingName}`, async () => {
      const app = express();
      app.use(express.json());
      let configReadable = false;
      const calls = [];
      registerAuthRoutes(app, {
        userPreferences: { load: emptyPreferences },
        runBotOperation: (operation) => operation(),
        workspaceService: { ensureUserWorkspace: async () => {} },
        connectorRuntime: { unlockUser: async () => calls.push("unlock") },
        loadUserConfigForUser: async () => {
          if (!configReadable) throw new Error("config.json parse failed");
          return { tools: { bindings: { read_file: { bindingName } } } };
        },
        globalConfigProvider: () => ({
          superAdmin: { userId: "admin", connectCode: "test-code" },
          tools: {
            bindings: {
              read_file: { bindingName: "global_read" },
              help: { bindingName: "global_help" },
            },
          },
        }),
        readWorkspaceUsers: async () => [{ userId: "user", connectCode: "test-code" }],
        issueApiKey: () => {
          calls.push("issue");
          return "test-key";
        },
        requireApiKey: (_req, _res, next) => next(),
        requireSuperAdmin: (_req, _res, next) => next(),
        translateText: (key) => key,
      });
      await withTestServer(app, async (baseUrl) => {
        const connect = () =>
          fetch(`${baseUrl}/internal/connect`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId, connectCode: "test-code" }),
          });
        const failed = await connect();
        assert.equal(failed.status, 500);
        assert.deepEqual(await failed.json(), { ok: false, error: "config.json parse failed" });
        assert.deepEqual(calls, []);

        configReadable = true;
        const response = await connect();
        const payload = await response.json();
        assert.equal(response.status, 200);
        assert.equal(payload.role, userId === "admin" ? "super_admin" : "user");
        assert.equal(payload.apiKey, "test-key");
        assert.deepEqual(calls, ["unlock", "issue"]);
        assert.deepEqual(payload.toolNameBindings, {
          read_file: { bindingName },
          help: { bindingName: "global_help" },
        });
      });
    });
  }
}

test("duplicate user IDs reject saves before rotating credentials or writing config", async () => {
  const app = express();
  app.use(express.json());
  const calls = [];
  registerAuthRoutes(app, {
    requireApiKey: (_req, _res, next) => next(),
    requireSuperAdmin: (_req, _res, next) => next(),
    normalizeWorkspaceUsersConfig: (value) => value,
    translateText: (_key, _locale, values) => `duplicate:${values?.userId || "fallback"}`,
    readWorkspaceUsersConfig: async () => ({
      users: [{ userId: "first", connectCode: "old-code" }],
    }),
    writeWorkspaceUsersConfig: async () => calls.push("write"),
    connectorRuntime: {
      rotateUserConnectCode: async () => calls.push("rotate"),
    },
  });

  await withTestServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/internal/admin/users`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        users: [
          { userId: "first", connectCode: "new-code" },
          { userId: "second", connectCode: "second-code" },
          { userId: "second", connectCode: "duplicate-code" },
          { userId: "first", connectCode: "duplicate-code" },
        ],
      }),
    });

    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, "duplicate:second");
    assert.deepEqual(calls, []);
  });
});
