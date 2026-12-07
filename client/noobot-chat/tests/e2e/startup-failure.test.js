/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import vue from "@vitejs/plugin-vue";
import {
  createDefaultRuntimeParamsDocument,
  RUNTIME_PARAMS_SNAPSHOT_API,
} from "@noobot/shared/runtime-params";
import { createTestViteServer } from "./helpers/vite-server.js";

for (const [locale, message, retry] of [
  ["zh-CN", "Noobot 加载失败，请重试。", "重试"],
  ["en-US", "Noobot could not load. Please try again.", "Retry"],
]) {
  test(`startup failure displays ${locale} text and retries initialization`, async (t) => {
    const server = await createTestViteServer(t, {
      configFile: false,
      root: fileURLToPath(new URL("../..", import.meta.url)),
      server: { host: "127.0.0.1", port: 0 },
    });
    await server.listen();
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage({ locale });
    let requests = 0;
    await page.route(`**/api${RUNTIME_PARAMS_SNAPSHOT_API}`, async (route) => {
      requests += 1;
      await route.fulfill({ status: 503, body: "Unavailable" });
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(server.resolvedUrls.local[0]);
    const panel = page.locator("#startup-error");
    await panel.waitFor({ state: "visible" });
    assert.equal(await panel.getAttribute("lang"), locale);
    assert.equal(await panel.getByRole("alert").innerText(), message);
    assert.equal(requests, 1);
    await Promise.all([
      page.waitForEvent("load"),
      panel.getByRole("button", { name: retry, exact: true }).click(),
    ]);
    await panel.waitFor({ state: "visible" });
    assert.equal(requests, 2);
    assert.deepEqual(errors, []);
  });
}

test("startup retry preserves the old plugin preference until migration can be saved", async (t) => {
  const server = await createTestViteServer(t, {
    configFile: false,
    plugins: [vue()],
    root: fileURLToPath(new URL("../..", import.meta.url)),
    server: {
      host: "127.0.0.1",
      port: 0,
      fs: { allow: [fileURLToPath(new URL("../../../..", import.meta.url))] },
    },
  });
  await server.listen();
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ locale: "en-US" });
  const key = "noobot_plugin_preferences";
  const original = JSON.stringify({
    version: 1,
    scenarios: { programming: { harness: { guidance: { analysis: { turnsThreshold: 8 } } } } },
  });
  await page.addInitScript(
    ({ key, original }) => {
      if (sessionStorage.getItem("retry")) return;
      localStorage.setItem(key, original);
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (name, value) {
        if (name === key) throw new DOMException("Blocked", "QuotaExceededError");
        write.call(this, name, value);
      };
    },
    { key, original },
  );
  await page.route(`**/api${RUNTIME_PARAMS_SNAPSHOT_API}`, (route) =>
    route.fulfill({ json: createDefaultRuntimeParamsDocument() }),
  );
  await page.goto(server.resolvedUrls.local[0]);
  const panel = page.locator("#startup-error");
  await panel.waitFor({ state: "visible" });
  assert.equal(await page.evaluate((key) => localStorage.getItem(key), key), original);
  await page.evaluate(() => sessionStorage.setItem("retry", "1"));
  await panel.getByRole("button", { name: "Retry", exact: true }).click();
  await page.waitForFunction((key) => JSON.parse(localStorage.getItem(key)).version === 2, key);
  assert.equal(await panel.isVisible(), false);
  assert.deepEqual(
    await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).quickSettings, key),
    {
      programming: { "plugin:harness:analysisTurns": 8 },
    },
  );
});
