/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vue from "@vitejs/plugin-vue";
import { chromium, expect } from "@playwright/test";
import { clientFilePath as path } from "@noobot/client-shared/path-resolver";
import { pluginRuntimeParamKey } from "@noobot/plugin-protocol";
import { RUNTIME_PARAMS_API } from "@noobot/shared/runtime-params";
import { createTestViteServer } from "./helpers/vite-server.js";

const PROBE = fileURLToPath(
  new URL(
    "../../../../service/__tests__/helpers/workflow-runtime-params-probe.js",
    import.meta.url,
  ),
);
const ENDPOINT = `/api${RUNTIME_PARAMS_API}`;
const TIMEOUT_KEY = pluginRuntimeParamKey("workflow", "nodeAgentTimeoutMs");
const PANEL_PATH = "/__runtime-params";

async function servePanel(t) {
  const server = await createTestViteServer(t, {
    configFile: false,
    appType: "custom",
    root: fileURLToPath(new URL("../..", import.meta.url)),
    plugins: [vue()],
    optimizeDeps: {
      entries: ["src/modules/settings/panels/RuntimeParamsPanel.vue"],
      include: ["vue", "element-plus"],
    },
    server: { host: "127.0.0.1", port: 0 },
  });
  server.middlewares.use(PANEL_PATH, async (_req, res, next) => {
    try {
      const html = await server.transformIndexHtml(
        PANEL_PATH,
        `<!doctype html><div id="app"></div><script type="module">
           import { createApp, h } from 'vue';
           import ElementPlus from 'element-plus';
           import 'element-plus/dist/index.css';
           import '/src/shared/styles/style.css';
           import Panel from '/src/modules/settings/panels/RuntimeParamsPanel.vue';
           import { useLocale } from '/src/shared/i18n/useLocale.js';
           useLocale().setLocale('en-US');
           createApp({ render: () => h(Panel, { fetcher: (...args) => fetch(...args), active: true, connected: true }) })
             .use(ElementPlus).mount('#app');
         </script>`,
      );
      res.setHeader("Content-Type", "text/html");
      res.end(html);
    } catch (error) {
      next(error);
    }
  });
  await server.listen();
  return `http://127.0.0.1:${server.httpServer.address().port}${PANEL_PATH}`;
}

async function withWorkflowProbe(root, phase, exercise) {
  const child = fork(PROBE, [root, phase, "2345"], { execArgv: [] });
  const exit = once(child, "exit");
  try {
    const probe = await Promise.race([
      once(child, "message").then(([message]) => message),
      exit.then(([code, signal]) => {
        throw new Error(`Workflow probe stopped before browser connected (${code ?? signal})`);
      }),
    ]);
    await exercise(probe);
    child.send("continue");
    const [code, signal] = await exit;
    assert.equal(code, 0, `${phase}: ${code ?? signal}`);
  } finally {
    if (child.exitCode === null && child.signalCode === null) child.kill();
    await exit;
  }
}

function parameterRow(page, key) {
  return page.locator(`[data-test="runtime-param-row"][data-key="${key}"]`);
}

async function editParameters(page, overrides) {
  const search = page.locator(".runtime-search input");
  for (const [key, value] of Object.entries(overrides)) {
    await search.fill(key);
    const input = parameterRow(page, key).getByRole("spinbutton");
    await input.fill(String(value));
    await input.blur();
    await expect(input).toHaveValue(String(value));
  }
  const response = page.waitForResponse((result) => result.request().method() === "PUT");
  await page.getByRole("button", { name: /Save/ }).click();
  assert.equal((await response).status(), 200);
  await search.fill(TIMEOUT_KEY);
}

async function verifyPanel(browser, panelUrl, phase, probe) {
  const page = await browser.newPage();
  try {
    await page.route(`**${ENDPOINT}`, async (route) => {
      const response = await route.fetch({
        url: `${probe.url}${RUNTIME_PARAMS_API}`,
        headers: { ...route.request().headers(), "x-api-key": probe.admin },
      });
      await route.fulfill({ response });
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const [response] = await Promise.all([
      page.waitForResponse(
        (result) => result.url().endsWith(ENDPOINT) && result.request().method() === "GET",
        { timeout: 10000 },
      ),
      page.goto(panelUrl),
    ]).catch((error) => {
      throw new Error(`Runtime parameters did not load: ${errors.join("; ")}`, { cause: error });
    });
    assert.equal(response.status(), 200);
    await expect(parameterRow(page, TIMEOUT_KEY)).toBeVisible();
    if (phase === "save") await editParameters(page, probe.overrides);
    const row = parameterRow(page, TIMEOUT_KEY);
    await expect(row.getByRole("spinbutton")).toHaveValue(String(probe.overrides[TIMEOUT_KEY]));
    const receipt = row.locator('[data-test="runtime-consumer-receipt"]');
    await expect(receipt.locator("code")).toHaveText(String(probe.expectedNodeTimeout));
    await expect(receipt.locator("strong")).toHaveCount(phase === "save" ? 1 : 0);
    await expect(page.locator('[data-test="runtime-pending"]')).toHaveCount(
      phase === "save" ? 1 : 0,
    );
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

test(
  "browser edits registered parameters and Workflow switches at host restart",
  { timeout: 60000 },
  async (t) => {
    const root = await mkdtemp(path.join(tmpdir(), "noobot-runtime-params-browser-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const panelUrl = await servePanel(t);
    const browser = await chromium.launch({ headless: true });
    try {
      for (const phase of ["save", "restart"]) {
        await withWorkflowProbe(root, phase, (probe) =>
          verifyPanel(browser, panelUrl, phase, probe),
        );
      }
    } finally {
      await browser.close();
    }
  },
);
