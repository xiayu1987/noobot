/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  createDefaultRuntimeParamsDocument,
  RUNTIME_PARAMS_SNAPSHOT_API,
} from "@noobot/shared/runtime-params";
import { withServerNow } from "@noobot/session-protocol/server-clock";
import { SESSIONS_SUMMARY_SCHEMA_VERSION } from "@noobot/session-protocol/sessions-summary";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { clientFilePath as path } from "@noobot/client-shared/path-resolver";
import { chromium } from "@playwright/test";
import express from "express";
import { registerAuthRoutes } from "../../../../service/routes/auth-routes.js";
import { createUserPreferencesService } from "../../../../service/services/user-preferences-service.js";

test("More options use the authenticated snapshot across proxy ports", async (t) => {
  const params = createDefaultRuntimeParamsDocument();
  const root = await mkdtemp(path.join(tmpdir(), "port-preferences-"));
  const preferences = createUserPreferencesService((id) => path.join(root, id));
  const app = express();
  app.use(express.json());
  app.get(RUNTIME_PARAMS_SNAPSHOT_API, (_req, res) => res.json(params));
  registerAuthRoutes(app, {
    userPreferences: preferences,
    runBotOperation: (fn) => fn(),
    workspaceService: { ensureUserWorkspace: async () => {} },
    loadUserConfigForUser: async () => ({
      plugins: { workflow: { enabled: true, mode: "on" } },
      providers: {
        fixture: { enabled: true, used_for_conversation: true, model: "fixture-model" },
      },
    }),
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
  app.get("/internal/sessions/admin", (_req, res) => {
    const updatedAt = new Date().toISOString();
    res.json(
      withServerNow(
        { ok: true, schemaVersion: SESSIONS_SUMMARY_SCHEMA_VERSION, updatedAt, sessions: [] },
        updatedAt,
      ),
    );
  });
  const servers = [];
  t.after(async () => {
    for (const s of servers) {
      s.closeAllConnections();
      s.close();
    }
    await rm(root, { recursive: true, force: true });
  });
  const service = app.listen(0, "127.0.0.1");
  servers.push(service);
  await new Promise((resolve) => service.once("listening", resolve));
  Object.assign(process.env, {
    AGENT_PROXY_HOST: "127.0.0.1",
    AGENT_PROXY_UPSTREAM_HTTP_BASE: `http://127.0.0.1:${service.address().port}`,
    AGENT_PROXY_FRONTEND_ROOT: fileURLToPath(new URL("../../dist/", import.meta.url)),
  });
  const { startAgentProxy } = await import("../../../../agent-proxy/src/server/main.js");
  async function proxy() {
    const s = await startAgentProxy({ port: 0 });
    servers.push(s);
    return `http://127.0.0.1:${s.address().port}`;
  }
  const a = await proxy(),
    b = await proxy();
  assert.notEqual(a, b);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("noobot_user_id", "admin");
    localStorage.setItem(
      "noobot_connection_profile",
      JSON.stringify({ userId: "admin", connectCode: "fixture" }),
    );
  });
  async function visit(origin, expected, toggle = false) {
    const auth = page
      .waitForResponse((r) => r.url().endsWith("/internal/connect"))
      .catch(async (error) => {
        t.diagnostic((await page.locator("body").innerText()).slice(0, 250));
        throw error;
      });
    await page.goto(origin);
    const result = await (await auth).json();
    assert.equal(result.ok, true);
    await page.locator(".composer-row .composer-icon-btn").first().click();
    const sw = page.locator(".composer-toggle-panel:visible .el-switch").nth(1);
    assert.equal(await sw.evaluate((e) => e.classList.contains("is-checked")), expected);
    t.diagnostic(`${origin} revision ${result.preferences.revision} streaming ${expected}`);
    if (toggle) {
      const saved = page.waitForResponse((r) => r.url().endsWith("/internal/preferences/chat"));
      await sw.click();
      assert.equal((await saved).status(), 200);
      assert.equal((await preferences.load("admin")).values.streamOutput, !expected);
    }
  }
  await visit(a, true, true);
  await page.evaluate(() => localStorage.setItem("noobot_stream_output", "false"));
  await visit(b, false, true);
  await visit(a, true, true);
  await page.evaluate(() => localStorage.clear());
  await visit(a, false);
  assert.equal((await preferences.load("admin")).revision, 3);
  async function saveWith(action) {
    const saved = page.waitForResponse((r) => r.url().endsWith("/internal/preferences/chat"));
    await action();
    assert.equal((await saved).status(), 200);
  }
  await saveWith(() => page.locator('[data-scenario-key="text"]:visible').click());
  const plugin = page.locator(".plugin-option-button:visible", { hasText: "workflow" });
  assert.equal(await plugin.evaluate((e) => e.classList.contains("el-button--primary")), true);
  await saveWith(() => plugin.click());
  for (let i = 0; i < 2; i++) {
    await page.locator(".model-select-card .model-picker-trigger:visible").nth(i).click();
    await saveWith(() =>
      page.locator(".model-picker-option:visible", { hasText: "fixture" }).click(),
    );
  }
  const saved = await preferences.load("admin");
  assert.equal(saved.values.botScenario, "text");
  assert.deepEqual(saved.values.selectedPlugins, []);
  assert.deepEqual(saved.values.models.text, { value: "fixture", source: "user" });
  assert.equal(saved.values.memoryModels.text, "fixture");
  for (const origin of [b, a]) {
    await visit(origin, false);
    assert.equal(
      await page
        .locator('[data-scenario-key="text"]:visible')
        .evaluate((e) => e.classList.contains("el-button--primary")),
      true,
    );
    assert.equal(await plugin.evaluate((e) => e.classList.contains("el-button--primary")), false);
    assert.deepEqual(
      await page
        .locator(".model-select-card .model-picker-trigger-label:visible")
        .allTextContents(),
      ["fixture", "fixture"],
    );
  }
  assert.deepEqual(errors, []);
});
