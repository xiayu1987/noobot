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

for (const role of ["super_admin", "user"]) {
  test(`connect returns bilingual builtin/custom scenarios and plugins for ${role}`, async () => {
    const localizations = {
      "zh-CN": { name: "审阅", description: "审阅代码" },
      "en-US": { name: "Review", description: "Review code" },
    };
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      req.locale = req.headers["accept-language"];
      next();
    });
    registerAuthRoutes(app, {
      userPreferences: { load: emptyPreferences },
      runBotOperation: (operation) => operation(),
      workspaceService: { ensureUserWorkspace: async () => {} },
      loadUserConfigForUser: async () => ({
        scenarios: {
          default: "review",
          definitions: {
            review: {
              localizations,
              tools: ["read_file"],
              context: ["scenario"],
            },
          },
        },
        plugins: { sample: { enabled: true, mode: "auto" } },
      }),
      globalConfigProvider: () => ({
        superAdmin: { userId: "admin", connectCode: "admin-code" },
        plugins: { sample: { enabled: false, mode: "auto" } },
      }),
      issueApiKey: () => "test-api-key",
      readWorkspaceUsers: async () => [{ userId: "member", connectCode: "member-code" }],
      requireApiKey: (_req, _res, next) => next(),
      requireSuperAdmin: (_req, _res, next) => next(),
      connectorRuntime: { unlockUser: async () => {} },
      translateText: (key) => key,
    });
    await withTestServer(app, async (baseUrl) => {
      let previousDefinitions;
      for (const locale of ["zh-CN", "en-US"]) {
        const response = await fetch(`${baseUrl}/internal/connect`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "Accept-Language": locale },
          body: JSON.stringify(
            role === "super_admin"
              ? { userId: "admin", connectCode: "admin-code" }
              : { userId: "member", connectCode: "member-code" },
          ),
        });
        const payload = await response.json();
        assert.equal(response.status, 200);
        assert.equal(payload.role, role);
        assert.equal(payload.plugins.sample.enabled, true);
        assert.equal(payload.scenarios.default, "review");
        const definitions = payload.scenarios.definitions;
        assert.deepEqual(definitions.review.localizations, localizations);
        assert.equal(definitions.review.name, localizations[locale].name);
        for (const key of ["full", "programming", "text"]) {
          for (const language of ["zh-CN", "en-US"]) {
            assert.ok(definitions[key].localizations[language].name);
            assert.ok(definitions[key].localizations[language].description);
          }
        }
        if (previousDefinitions) {
          for (const key of Object.keys(definitions)) {
            assert.deepEqual(
              definitions[key].localizations,
              previousDefinitions[key].localizations,
            );
          }
        }
        previousDefinitions = definitions;
      }
    });
  });
}
