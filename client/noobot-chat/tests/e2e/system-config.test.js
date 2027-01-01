/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "@noobot/path-resolver";
import { fileURLToPath } from "node:url";
import express from "express";
import vue from "@vitejs/plugin-vue";
import { chromium, expect } from "@playwright/test";
import { createTestViteServer } from "./helpers/vite-server.js";
import { createGlobalConfigDocumentService } from "../../../../service/services/global-config-document-service.js";
import { createConfigWriteQueue } from "../../../../service/services/config-write-queue.js";
import { createServiceGlobalConfigSource } from "../../../../service/services/global-config-source.js";
import { createGlobalConfigBuilder } from "../../../../agent/src/config/core/global-config-builder.js";
import { createTestPartitionStorageBudget } from "../../../../agent/__tests__/helpers/partition-journal-cases.js";
import { createAuthService } from "../../../../service/services/auth-service.js";
import { registerConfigAndTemplateRoutes } from "../../../../service/routes/config-template-routes.js";
import {
  CONFIG_PARAMS_API,
  SYSTEM_CONFIG_PARAMS_ACTIVATION as ACTIVATION,
  SYSTEM_CONFIG_PARAMS_ACTIVATION_API,
} from "@noobot/agent-config-protocol";
import { resolveModelLibraryProvider } from "@noobot/model-protocol";

test(
  "system config edits persist through the real API in both languages",
  { timeout: 60000 },
  async (t) => {
    const directory = await mkdtemp(path.join(tmpdir(), "noobot-system-config-browser-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const filePath = path.join(directory, "global.config.json");
    const multimodal = {
      parsing: { default_models: { audio: "gpt_6_2_sol", video: "gpt_6_2_sol" } },
      generation: { default_models: { image: "gpt_6_2_sol", video: "missing_model" } },
    };
    await writeFile(
      filePath,
      JSON.stringify({
        workspaceRoot: "/initial",
        partitionSessionStorage: createTestPartitionStorageBudget(),
        providers: {
          gpt_6_2_sol: { model: "gpt-6.2-sol" },
          happywan: resolveModelLibraryProvider("happywan"),
        },
        multimodal,
        security: {
          execution_isolation: { sandbox: { image: "noobot:initial" } },
          path_policy: { resolution: { follow_symbolic_links: true } },
        },
        super_admin: { connect_code: "browser-only-initial" },
        extension: { preserved: "${UNSET_TEST_KEY}" },
      }),
    );
    const source = createServiceGlobalConfigSource({ filePath });
    const service = createGlobalConfigDocumentService({
      runConfigWrite: createConfigWriteQueue(),
      source,
      builder: createGlobalConfigBuilder({ source }),
      readSystemConfigParams: () => ({ payload: { values: {} } }),
    });
    const auth = createAuthService({ translateText: (key) => key });
    const apiKey = auth.issueApiKey({ userId: "browser-test", role: "super_admin" });
    const api = express();
    api.use(express.json());
    registerConfigAndTemplateRoutes(api, { ...auth, globalConfigDocumentService: service });
    const server = await createTestViteServer(t, {
      configFile: false,
      appType: "custom",
      root: fileURLToPath(new URL("../..", import.meta.url)),
      plugins: [vue()],
      optimizeDeps: {
        entries: ["src/modules/settings/panels/SystemConfigPanel.vue"],
        include: ["vue", "element-plus"],
      },
      server: { host: "127.0.0.1", port: 0 },
    });
    server.middlewares.use("/api", api);
    server.middlewares.use("/__system-config", async (_req, res) => {
      const html = await server.transformIndexHtml(
        "/__system-config",
        `<!doctype html>
      <div id="app"></div><script type="module">
      import { createApp, h } from 'vue';
      import ElementPlus from 'element-plus';
      import 'element-plus/dist/index.css';
      import '/src/shared/styles/style.css';
      import Panel from '/src/modules/settings/panels/SystemConfigPanel.vue';
      import { useLocale } from '/src/shared/i18n/useLocale.js';
      const { setLocale } = useLocale();
      window.setTestLocale = setLocale;
      const fetcher = (url, options = {}) => fetch(url, {
        ...options, headers: { ...options.headers, 'x-api-key': ${JSON.stringify(apiKey)} }
      });
      createApp({ render: () => h(Panel, { fetcher, active: true, connected: true }) })
        .use(ElementPlus).mount('#app');
      </script>`,
      );
      res.setHeader("Content-Type", "text/html");
      res.end(html);
    });
    await server.listen();
    const browser = await chromium.launch({ headless: true });
    try {
      const page = await browser.newPage({ hasTouch: true });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/__system-config`);
      const input = page.locator(".config-section-editor input").first();
      await expect(input).toHaveValue("/initial");
      async function selectSection(sectionPath) {
        const keys = sectionPath.split("/");
        for (let index = 1; index < keys.length; index++) {
          const parent = page.locator(
            `.el-tree-node[data-key="${keys.slice(0, index).join("/")}"]`,
          );
          if ((await parent.getAttribute("aria-expanded")) !== "true") {
            await parent
              .locator(":scope > .el-tree-node__content .el-tree-node__expand-icon")
              .click();
          }
        }
        await page
          .locator(`.el-tree-node[data-key="${sectionPath}"] > .el-tree-node__content`)
          .click();
      }
      const field = (key) =>
        page.locator(".config-field").filter({
          has: page.locator(".field-hint", { hasText: new RegExp(`^${key}$`) }),
        });
      for (const [locale, saveLabel] of [
        ["zh-CN", "保存"],
        ["en-US", "Save"],
      ]) {
        await page.evaluate((value) => window.setTestLocale(value), locale);
        const nextPath = `/edited-${locale}`;
        await selectSection("workspace_root");
        await input.fill(nextPath);
        const image = `noobot:${locale.toLowerCase()}`;
        const password = `browser-only-${locale}`;
        const batchWaitMs = locale === "zh-CN" ? 2 : 3;
        const followLinks = locale !== "zh-CN";
        const hostAccess = locale === "zh-CN" ? "deny" : "allow";
        await selectSection("security/execution_isolation/sandbox");
        await expect(field("image").locator(".field-name")).toHaveText(
          locale === "zh-CN" ? "Docker 镜像" : "Docker image",
        );
        await field("image").locator("input").fill(image);
        await selectSection("partitionSessionStorage/journalLimits");
        await expect(page.locator(".config-value-editor")).toHaveCount(0);
        await field("batchWaitMs").locator("input").fill(String(batchWaitMs));
        await field("batchWaitMs").locator("input").blur();
        await selectSection("security/path_policy/resolution");
        await expect(page.locator(".config-value-editor")).toHaveCount(0);
        if (
          (await field("follow_symbolic_links").getByRole("switch").isChecked()) !== followLinks
        ) {
          await field("follow_symbolic_links").locator(".el-switch").click();
        }
        await expect(field("follow_symbolic_links").getByRole("switch")).toBeChecked({
          checked: followLinks,
        });
        await selectSection("super_admin");
        const code = field("connect_code").locator("input");
        await selectSection("security/path_policy/roles/super_admin/host");
        await field("access").locator(".el-select").click();
        await page.getByRole("option", { name: hostAccess, exact: true }).click();
        await expect(field("access").locator(".el-select")).toContainText(hostAccess);
        await selectSection("super_admin");
        await expect(code).toHaveAttribute("type", "password");
        await field("connect_code").locator(".el-input__password").click();
        await expect(code).toHaveAttribute("type", "text");
        await field("connect_code").locator(".el-input__password").click();
        await expect(code).toHaveAttribute("type", "password");
        await code.fill(password);
        await expect(page.locator(".section-body [role=alert]")).toHaveCount(0);
        const summary = page.getByRole("button", {
          name: locale === "zh-CN" ? "4 个问题" : "Issues: 4",
        });
        const desktop = page.viewportSize();
        await page.setViewportSize({ width: locale === "zh-CN" ? 320 : 390, height: 720 });
        const theme = locale === "zh-CN" ? "light" : "dark";
        await page.evaluate((value) => {
          document.documentElement.dataset.theme = value;
        }, theme);
        await expect(summary).toHaveAttribute("aria-expanded", "false");
        await summary.tap();
        const inline = page.locator(".editor-body .inline-issues");
        await expect(inline.locator(".config-issue")).toHaveCount(4);
        await expect(page.locator(".el-popper .config-issue:visible")).toHaveCount(0);
        assert.ok((await summary.boundingBox()).height >= 44);
        await inline
          .locator(".issue-alias")
          .first()
          .evaluate((el) => {
            el.textContent = "long_alias_".repeat(20);
          });
        assert.ok(await inline.evaluate((el) => el.scrollWidth <= el.clientWidth));
        await summary.tap();
        await expect(inline).toHaveCount(0);
        await summary.tap();
        await inline.getByText("missing_model", { exact: true }).tap();
        await expect(inline).toHaveCount(0);
        await expect(field("video").getByRole("alert")).toBeInViewport();
        await page.setViewportSize(desktop);
        await expect(page.locator(".issue-toggle")).toHaveCount(1);
        await expect(page.locator(".inline-issues")).toHaveCount(0);
        await summary.click();
        const diagnostics = page.locator(".config-issue");
        const capabilityMismatch =
          locale === "zh-CN" ? "模型能力不匹配" : "Model capability mismatch";
        await expect(diagnostics.getByText(capabilityMismatch)).toHaveCount(3);
        await diagnostics.filter({ hasText: "missing_model" }).click();
        await expect(field("video").getByRole("alert")).toContainText("missing_model");
        await expect(field("image").getByRole("alert")).toContainText(capabilityMismatch);
        await expect(
          page.locator(
            '.el-tree-node[data-key="multimodal"] > .el-tree-node__content .issue-count',
          ),
        ).toHaveText("4");
        const saved = page.waitForResponse((response) => response.request().method() === "PUT");
        await page.getByRole("button", { name: saveLabel, exact: true }).click();
        const response = await saved;
        const result = await response.json();
        assert.equal(response.status(), 200, result.error);
        assert.equal(result.restartRequired, true);
        const document = JSON.parse(await readFile(filePath, "utf8"));
        assert.equal(document.workspace_root, nextPath);
        assert.deepEqual(document.multimodal, multimodal);
        assert.equal(Object.hasOwn(document, "workspaceRoot"), false);
        assert.equal(document.extension.preserved, "${UNSET_TEST_KEY}");
        assert.equal(document.security.execution_isolation.sandbox.image, image);
        assert.equal(document.partitionSessionStorage.journalLimits.batchWaitMs, batchWaitMs);
        assert.equal(document.security.path_policy.resolution.follow_symbolic_links, followLinks);
        assert.equal(document.security.path_policy.roles.super_admin.host.access, hostAccess);
        assert.equal(document.super_admin.connect_code, password);
        const freshBuild = await createGlobalConfigBuilder({ source }).build();
        assert.equal(freshBuild.resolvedConfig.workspaceRoot, nextPath);
        assert.equal(freshBuild.resolvedConfig.security.executionIsolation.sandbox.image, image);
        assert.equal(
          freshBuild.resolvedConfig.partitionSessionStorage.journalLimits.batchWaitMs,
          batchWaitMs,
        );
        assert.equal(
          freshBuild.resolvedConfig.security.pathPolicy.resolution.followSymbolicLinks,
          followLinks,
        );
        assert.equal(freshBuild.resolvedConfig.superAdmin.connectCode, password);
        assert.equal(
          freshBuild.resolvedConfig.security.pathPolicy.roles.superAdmin.host.access,
          hostAccess,
        );
        await page.reload();
        await selectSection("workspace_root");
        await expect(input).toHaveValue(nextPath);
        await summary.click();
        await expect(diagnostics.getByText(capabilityMismatch)).toHaveCount(3);
        await summary.click();
        await selectSection("security/execution_isolation/sandbox");
        await expect(field("image").locator("input")).toHaveValue(image);
        await selectSection("partitionSessionStorage/journalLimits");
        await expect(field("batchWaitMs").locator("input")).toHaveValue(String(batchWaitMs));
        await selectSection("security/path_policy/resolution");
        await expect(field("follow_symbolic_links").getByRole("switch")).toBeChecked({
          checked: followLinks,
        });
        await selectSection("super_admin");
        await expect(code).toHaveValue(password);
        await expect(code).toHaveAttribute("type", "password");
        await selectSection("security/path_policy/roles/super_admin/host");
        await expect(field("access").locator(".el-select")).toContainText(hostAccess);
      }
      await page.locator(".issue-toggle").click();
      await page.locator(".config-issue").filter({ hasText: "missing_model" }).click();
      await field("video").locator(".model-picker-trigger").click();
      await page
        .locator(".model-picker-option strong")
        .filter({ hasText: /^happywan$/ })
        .click();
      await expect(field("video").getByRole("alert")).toHaveCount(0);
      const saved = page.waitForResponse((response) => response.request().method() === "PUT");
      await page.getByRole("button", { name: /^(保存|Save)$/ }).click();
      assert.equal((await saved).status(), 200);
      const persisted = JSON.parse(await readFile(filePath, "utf8"));
      assert.equal(persisted.multimodal.generation.default_models.video, "happywan");
      await page.reload();
      await page.locator(".issue-toggle").click();
      await expect(page.locator(".config-issue")).toHaveCount(3);
      await expect(page.locator(".issue-alias")).toHaveText(Array(3).fill("gpt_6_2_sol"));
      await selectSection("multimodal/generation/default_models");
      await expect(field("video").locator(".model-picker-trigger")).toContainText("happywan");
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  },
);

test(
  "parameter panel ignores obsolete reads and waits for its save when switching back",
  { timeout: 30000 },
  async (t) => {
    const server = await createTestViteServer(t, {
      configFile: false,
      appType: "custom",
      root: fileURLToPath(new URL("../..", import.meta.url)),
      plugins: [vue()],
      optimizeDeps: {
        entries: ["src/modules/settings/panels/ConfigParamsPanel.vue"],
        include: ["vue", "element-plus"],
      },
      server: { host: "127.0.0.1", port: 0 },
    });
    server.middlewares.use("/__params", async (_req, res) => {
      const html = await server.transformIndexHtml(
        "/__params",
        `<!doctype html>
      <div id="app"></div><script type="module">
      import { createApp, h } from 'vue';
      import ElementPlus from 'element-plus';
      import 'element-plus/dist/index.css';
      import '/src/shared/styles/style.css';
      import Panel from '/src/modules/settings/panels/ConfigParamsPanel.vue';
      import { useLocale } from '/src/shared/i18n/useLocale.js';
      import { activateRuntimeParams, createDefaultRuntimeParamsDocument } from '@noobot/shared/runtime-params';
      activateRuntimeParams(createDefaultRuntimeParamsDocument());
      useLocale().setLocale('en-US');
      // Deliberately let obsolete reads finish even after the panel aborts its watcher.
      const fetcher = (url, { method, headers, body } = {}) => fetch(url, { method, headers, body });
      createApp({ render: () => h(Panel, { fetcher, active: true, connected: true, isSuperAdmin: true, userId: 'admin' }) })
        .use(ElementPlus).mount('#app');
      </script>`,
      );
      res.setHeader("Content-Type", "text/html");
      res.end(html);
    });
    await server.listen();
    const browser = await chromium.launch({ headless: true });
    const staleRead = Promise.withResolvers();
    const releaseSave = Promise.withResolvers();
    try {
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      let userReads = 0;
      let systemReads = 0;
      let systemValue = "system-before";
      let revision = "before";
      let activation = ACTIVATION.PENDING;
      let partial = false;
      const path = `/api${CONFIG_PARAMS_API}`;
      const response = (scope, value) => ({
        ok: true,
        scope,
        ...(scope === "system" ? { revision } : {}),
        catalog: [{ key: "MODEL" }],
        values: { MODEL: value },
      });
      const activationPath = `/api${SYSTEM_CONFIG_PARAMS_ACTIVATION_API}`;
      await page.route(
        (url) => [path, activationPath].includes(url.pathname),
        async (route) => {
          const request = route.request();
          const url = new URL(request.url());
          if (url.pathname === activationPath) {
            await route.fulfill({
              json: {
                ok: true,
                activation: {
                  revision,
                  state: activation,
                  modelRevision:
                    partial || activation === ACTIVATION.APPLIED ? revision : "earlier",
                  activeRevision: activation === ACTIVATION.APPLIED ? revision : "earlier",
                },
              },
            });
          } else if (request.method() === "PUT") {
            await releaseSave.promise;
            const update = request.postDataJSON();
            assert.equal(update.revision, "before");
            systemValue = update.values.MODEL;
            revision = "after";
            activation = ACTIVATION.RETIREMENT_FAILED;
            await route.fulfill({
              json: { ok: true, scope: "system", revision, values: { MODEL: systemValue } },
            });
          } else if (url.searchParams.get("scope") === "system") {
            systemReads += 1;
            await route.fulfill({ json: response("system", systemValue) });
          } else {
            const first = ++userReads === 1;
            if (first) await staleRead.promise;
            await route.fulfill({ json: response("user", first ? "obsolete" : "user-current") });
          }
        },
      );
      await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/__params`);
      await expect.poll(() => userReads).toBe(1);
      const user = page.getByRole("tab", { name: "User Params", exact: true });
      const system = page.getByRole("tab", { name: "System Params", exact: true });
      const value = page
        .getByRole("tabpanel")
        .getByRole("textbox", { name: "Param value", exact: true });
      await system.click();
      await expect(value).toHaveValue("system-before");
      await expect(page.getByRole("status")).toContainText("waiting to take effect");
      partial = true;
      await expect(page.getByRole("status")).toContainText("Model connections are updated");
      partial = false;
      activation = ACTIVATION.APPLIED;
      await expect(page.getByRole("status")).toContainText("was confirmed active");
      for (const width of [1280, 375, 1280]) {
        await page.setViewportSize({ width, height: 600 });
        const status = page.getByRole("status");
        const row = page.locator(".param-row").first();
        const bounds = await status.boundingBox();
        expect(bounds.y + bounds.height).toBeLessThanOrEqual((await row.boundingBox()).y);
        expect(await status.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        await status.getByRole("button").click({ trial: true });
      }
      await user.click();
      await expect(value).toHaveValue("user-current");
      await value.fill("user-draft");
      const obsolete = page.waitForResponse((result) =>
        result.url().endsWith(`${path}?scope=user`),
      );
      staleRead.resolve();
      await (await obsolete).finished();
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      );
      await expect(value).toHaveValue("user-draft");
      await system.click();
      await expect(value).toHaveValue("system-before");
      await value.fill("system-after");
      const save = page
        .getByRole("tabpanel", { name: "System Params" })
        .getByRole("button", { name: "Save", exact: true })
        .filter({ hasText: /^Save$/ });
      await Promise.all([
        page.waitForRequest((request) => request.method() === "PUT", { timeout: 5000 }),
        save.click({ timeout: 5000 }),
      ]);
      await user.click();
      await expect(value).toHaveValue("user-current");
      await system.click();
      assert.equal(systemReads, 2);
      releaseSave.resolve();
      await expect(value).toHaveValue("system-after");
      assert.equal(systemReads, 3);
      await expect(page.getByRole("status")).toContainText("could not release its resources");
      activation = ACTIVATION.PENDING;
      partial = true;
      await page.getByRole("status").getByRole("button", { name: "Refresh" }).click();
      await expect(page.getByRole("status")).toContainText(
        "Other settings are waiting for current tasks to finish",
      );
      await value.fill("local-draft");
      revision = "other-admin";
      systemValue = "other-admin-settings";
      activation = ACTIVATION.APPLIED;
      await expect(page.getByRole("status")).toContainText("revision changed");
      await expect(save).toBeDisabled();
      await expect(value).toHaveValue("local-draft");
      await page.getByRole("button", { name: "Reload saved parameters (discard draft)" }).click();
      await expect(value).toHaveValue("other-admin-settings");
      await expect(page.getByRole("status")).toContainText("was confirmed active");
      await expect(save).toBeEnabled();
      assert.deepEqual(errors, []);
    } finally {
      staleRead.resolve();
      releaseSave.resolve();
      await browser.close();
    }
  },
);
