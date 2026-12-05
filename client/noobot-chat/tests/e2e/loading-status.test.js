/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { chromium } from "@playwright/test";
import vue from "@vitejs/plugin-vue";
import { createTestViteServer } from "./helpers/vite-server.js";

const fixture = `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
<div id="app"></div><script type="module">
  import { createApp, h, ref } from 'vue';
  import '/src/shared/styles/style.css';
  import BaseLoadingState from '/src/shared/ui/BaseLoadingState.vue';
  import LoadingStatus from '@noobot/client-shared/ui/loading-status';
  const busy = ref(true);
  window.finishLoading = () => { busy.value = false; };
  createApp(() => [
    h(BaseLoadingState, { text: '正在加载' }),
    h(LoadingStatus, { busy: busy.value, text: busy.value ? 'Starting Noobot' : 'Ready' }),
  ]).mount('#app');
</script>`;

test("shared loading ring rotates in both themes and stays visible without motion", async (t) => {
  const server = await createTestViteServer(t, {
    configFile: false,
    appType: "custom",
    root: fileURLToPath(new URL("../..", import.meta.url)),
    plugins: [vue()],
    server: { host: "127.0.0.1", port: 0 },
  });
  server.middlewares.use("/__loading", async (_req, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end(await server.transformIndexHtml("/__loading", fixture));
  });
  await server.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: "no-preference" });
  await page.goto(new URL("__loading", server.resolvedUrls.local[0]).href);
  const statuses = page.getByRole("status");
  const indicator = statuses.first().locator("svg.noobot-loading-indicator");
  await indicator.waitFor({ timeout: 10000 });

  const strokes = [];
  for (const [theme, width] of [
    ["light", 320],
    ["dark", 1280],
  ]) {
    await page.setViewportSize({ width, height: 640 });
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    const { stroke, initial, next, iterations, duration } = await indicator.evaluate((svg) => {
      const [spin] = svg.getAnimations();
      if (!spin) throw new Error("The loading ring has no active CSS animation");
      const { duration, iterations } = spin.effect.getTiming();
      spin.pause();
      spin.currentTime = 0;
      const initial = getComputedStyle(svg).transform;
      spin.currentTime = duration / 4;
      const next = getComputedStyle(svg).transform;
      spin.play();
      return { stroke: getComputedStyle(svg).stroke, initial, next, iterations, duration };
    });
    strokes.push(stroke);
    assert.equal(iterations, Infinity);
    assert.ok(duration > 0);
    assert.notEqual(next, initial, `${theme} ring must visibly rotate`);
    assert.equal(await indicator.getAttribute("aria-hidden"), "true");
  }
  assert.notEqual(strokes[0], strokes[1], "the ring follows the current theme");

  await page.emulateMedia({ reducedMotion: "reduce" });
  assert.equal(await indicator.evaluate((svg) => svg.getAnimations().length), 0);
  assert.equal(await indicator.isVisible(), true);
  await page.evaluate(() => window.finishLoading());
  await statuses.last().locator(".noobot-loading-indicator").waitFor({ state: "detached" });
  assert.equal(await statuses.last().innerText(), "Ready");
});
