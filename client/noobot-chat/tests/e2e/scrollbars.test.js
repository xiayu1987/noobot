/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { createTestViteServer } from "./helpers/vite-server.js";

test(
  "shared scrollbars hide paint without disabling scrolling or shifting layout",
  { timeout: 60000 },
  async (t) => {
    const server = await createTestViteServer(t, {
      configFile: false,
      appType: "custom",
      root: fileURLToPath(new URL("../..", import.meta.url)),
      server: { host: "127.0.0.1", port: 0 },
    });
    server.middlewares.use("/__scrollbars", async (req, res) => {
      const html = await server.transformIndexHtml(
        "/__scrollbars",
        `<!doctype html>
      <div id="app"></div>
      <style>
        .fixture { width: 240px; height: 140px; margin: 20px; overflow: auto; }
        .content { width: 600px; height: 1000px; }
      </style>
      <script type="module">
        import { createApp, h } from 'vue';
        import { ElScrollbar } from 'element-plus';
        import 'element-plus/dist/index.css';
        import '/src/shared/styles/style.css';
        const content = () => h('div', { class: 'content' }, [h('button', {}, 'focus'), 'long content']);
        createApp({ render: () => h('main', [
          h('div', { id: 'native', class: 'fixture', tabindex: 0 }, content()),
          h('div', { id: 'element' }, h(ElScrollbar, { class: 'fixture', height: '140px' }, content)),
          h('div', { id: 'short' }, h(ElScrollbar, { class: 'fixture', height: '140px' }, () => 'short')),
        ]) }).mount('#app');
      </script>`,
      );
      res.setHeader("Content-Type", "text/html");
      res.end(html);
    });
    await server.listen();
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const url = `${server.resolvedUrls.local[0]}__scrollbars`;
    const native = page.locator("#native");
    const bar = page.locator("#element .el-scrollbar > .el-scrollbar__bar.is-vertical");
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      for (const theme of ["dark", "light"]) {
        await page.goto(url);
        await page.waitForSelector("#element .el-scrollbar__thumb", { state: "attached" });
        await page.evaluate((theme) => (document.documentElement.dataset.theme = theme), theme);
        await page.mouse.move(width - 1, 899);
        await page.waitForTimeout(400);
        const dimensions = await native.evaluate((el) => [el.clientWidth, el.clientHeight]);
        const hidden = await native.evaluate((el) => getComputedStyle(el).scrollbarColor);
        assert.equal(hidden, "rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)");
        assert.equal(await bar.evaluate((el) => getComputedStyle(el).opacity), "0");
        assert.equal(
          await page
            .locator("#element .el-scrollbar__wrap")
            .evaluate((el) => getComputedStyle(el).scrollbarWidth),
          "none",
          "no duplicate native scrollbar",
        );
        await native.hover();
        assert.notEqual(await native.evaluate((el) => getComputedStyle(el).scrollbarColor), hidden);
        assert.deepEqual(
          await native.evaluate((el) => [el.clientWidth, el.clientHeight]),
          dimensions,
        );
        await page.mouse.wheel(0, 120);
        await page.waitForFunction(() => document.querySelector("#native").scrollTop > 0);
        await page.locator("#element .el-scrollbar").hover();
        await page.waitForTimeout(400);
        assert.equal(await bar.evaluate((el) => getComputedStyle(el).opacity), "1");
        assert.equal(await bar.isVisible(), true, "hover exposes a usable scrollbar");
        await page.mouse.wheel(0, 120);
        await page.waitForFunction(
          () => document.querySelector("#element .el-scrollbar__wrap").scrollTop > 0,
        );
        await page.mouse.move(width - 1, 899);
        await page.waitForTimeout(400);
        assert.equal(await bar.evaluate((el) => getComputedStyle(el).opacity), "0");
        await page.keyboard.press("Tab");
        await page.evaluate(() => document.querySelector("#native").focus());
        assert.notEqual(await native.evaluate((el) => getComputedStyle(el).scrollbarColor), hidden);
        const before = await native.evaluate((el) => el.scrollTop);
        await page.keyboard.press("ArrowDown");
        await page.waitForFunction(
          (before) => document.querySelector("#native").scrollTop > before,
          before,
        );
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
        await page.waitForTimeout(400);
        assert.equal(await bar.evaluate((el) => getComputedStyle(el).opacity), "1");
        assert.notEqual(
          await bar.evaluate((el) => getComputedStyle(el).display),
          "none",
          "keyboard focus exposes usable bar",
        );
        for (const thumb of await page.locator("#short .el-scrollbar__thumb").all()) {
          assert.equal(await thumb.isVisible(), false, "short content has no scrollbar");
        }
      }
    }
    await page.emulateMedia({ reducedMotion: "reduce" });
    assert.equal(await bar.evaluate((el) => getComputedStyle(el).transitionDuration), "0s");
    await page.emulateMedia({ forcedColors: "active" });
    await native.hover();
    assert.ok(await native.evaluate((el) => el.matches(":hover")));
    assert.equal(await native.evaluate((el) => getComputedStyle(el).scrollbarColor), "auto");
    await page.mouse.move(319, 899);
    await page.keyboard.press("Tab");
    await native.focus();
    assert.ok(await native.evaluate((el) => el.matches(":focus-visible")));
    assert.equal(await native.evaluate((el) => getComputedStyle(el).scrollbarColor), "auto");

    const hybrid = await browser.newContext({
      viewport: { width: 1024, height: 900 },
      hasTouch: true,
    });
    t.after(() => hybrid.close());
    const hybridPage = await hybrid.newPage();
    await hybridPage.goto(url);
    await hybridPage.waitForSelector("#element .el-scrollbar__thumb", { state: "attached" });
    assert.equal(
      await hybridPage.evaluate(() => matchMedia("(any-hover: hover)").matches),
      false,
      "touch-capable environment does not advertise hover",
    );
    const hybridNative = hybridPage.locator("#native");
    const hybridBar = hybridPage.locator("#element .el-scrollbar > .el-scrollbar__bar.is-vertical");
    await hybridNative.hover();
    assert.notEqual(
      await hybridNative.evaluate((el) => getComputedStyle(el).scrollbarColor),
      "rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)",
      "mouse hover reveals native scrollbar even when hover capability is not advertised",
    );
    await hybridPage.locator("#element .el-scrollbar").hover();
    await hybridPage.waitForTimeout(400);
    assert.equal(await hybridBar.isVisible(), true);
    assert.equal(await hybridBar.evaluate((el) => getComputedStyle(el).opacity), "1");
    await hybridPage.mouse.move(1023, 899);
    await hybridPage.waitForTimeout(400);
    assert.equal(await hybridBar.evaluate((el) => getComputedStyle(el).opacity), "0");
    assert.equal(
      await hybridNative.evaluate((el) => getComputedStyle(el).scrollbarColor),
      "rgba(0, 0, 0, 0) rgba(0, 0, 0, 0)",
      "leaving restores hidden native scrollbar",
    );

    const mobile = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    t.after(() => mobile.close());
    const touchPage = await mobile.newPage();
    await touchPage.goto(url);
    await touchPage.waitForSelector("#element .el-scrollbar__thumb", { state: "attached" });
    const cdp = await mobile.newCDPSession(touchPage);
    for (const selector of ["#native", "#element .el-scrollbar__wrap"]) {
      const box = await touchPage.locator(selector).boundingBox();
      const x = Math.round(box.x + 90);
      const y = Math.round(box.y + 100);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
      for (let step = 1; step <= 5; step++) {
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x, y: y - step * 15 }],
        });
      }
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await touchPage.waitForFunction(
        (selector) => document.querySelector(selector).scrollTop > 0,
        selector,
      );
    }
    assert.equal(
      await touchPage
        .locator("#element .el-scrollbar > .el-scrollbar__bar.is-vertical")
        .evaluate((el) => getComputedStyle(el).opacity),
      "0",
    );
  },
);
