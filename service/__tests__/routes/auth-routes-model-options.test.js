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

test("connect exposes custom providers without requiring credentials or validating unused models", async () => {
  const app = express();
  app.use(express.json());
  registerAuthRoutes(app, {
    userPreferences: { load: emptyPreferences },
    runBotOperation: (operation) => operation(),
    workspaceService: { ensureUserWorkspace: async () => {} },
    loadUserConfigForUser: async () => ({
      providers: {
        GLM_5_3: {
          enabled: true,
          used_for_conversation: true,
          model: "ZHIPU/GLM-5.3",
          supplier: "Zhipu",
          api_key: "",
          description: "forged user description",
          reasoning_effort: "medium",
          tool_reasoning_effort: "medium",
          reasoning_effort_options: ["forged"],
          reasoning_effort_parameter: "enable_thinking",
          use_responses_api: true,
        },
      },
    }),
    globalConfigProvider: () => ({
      superAdmin: { userId: "admin", connectCode: "admin-code" },
      providers: {
        incomplete: { enabled: true, used_for_conversation: true },
      },
      scenarios: {},
    }),
    issueApiKey: () => "test-api-key",
    readWorkspaceUsers: async () => [],
    readWorkspaceUsersConfig: async () => ({ users: [] }),
    writeWorkspaceUsersConfig: async (value) => value,
    normalizeWorkspaceUsersConfig: (value) => value,
    requireApiKey: (_req, _res, next) => next(),
    requireSuperAdmin: (_req, _res, next) => next(),
    connectorRuntime: { unlockUser: async () => {} },
    translateText: (key) => key,
  });

  await withTestServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/internal/connect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId: "admin", connectCode: "admin-code" }),
    });
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.ok, true);
    assert.equal(
      payload.enabledModels.some((item) => item.alias === "incomplete"),
      false,
    );
    assert.deepEqual(
      payload.enabledModels.find((item) => item.alias === "GLM_5_3"),
      {
        alias: "GLM_5_3",
        model: "ZHIPU/GLM-5.3",
        description: "forged user description",
        supplier: "Zhipu",
        inputModalities: [],
        outputModalities: [],
      },
    );
    assert.equal(
      payload.enabledModels.some((item) => item.alias === "glm_5_3"),
      false,
    );
    assert.equal(payload.defaultModelAlias, "");
    assert.equal("defaultModel" in payload, false);
  });
});
