/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { createTestViteServer } from "./helpers/vite-server.js";

const fixture = `<!doctype html>
<meta name="viewport" content="width=device-width, initial-scale=1">
<div id="app" style="height: 320px"></div>
<script type="module">
  import { createApp, h } from 'vue';
  import ElementPlus from 'element-plus';
  import 'element-plus/dist/index.css';
  import '/src/shared/styles/style.css';
  import ThinkingPanelDetails from '/src/modules/chat/components/thinking/ThinkingPanelDetails.vue';
  import { activateRuntimeParams, createDefaultRuntimeParamsDocument } from '@noobot/shared/runtime-params';
  activateRuntimeParams(createDefaultRuntimeParamsDocument());
  const toolLogs = [{ items: Array.from({ length: 100 }, (_, index) => ({
    eventId: String(index), event: 'Tool event', text: 'Log row ' + index,
  })) }];
  const taskChecks = Array.from({ length: 25 }, (_, index) => ({ abstract: 'Task check ' + index }));
  createApp({ render: () => h(ThinkingPanelDetails, {
    messageItem: {}, translate: (key) => key,
    groupedToolLogs: toolLogs, taskCheckReceipts: taskChecks,
    getTreePrefix: () => '', getDetailKey: (item) => item.eventId,
    isExpanded: () => false, toggleExpanded: () => {},
  }) }).use(ElementPlus).mount('#app');
</script>`;

test(
  "thinking details keep tab headers visible and scroll only the active content",
  { timeout: 60000 },
  async (t) => {
    const server = await createTestViteServer(t, {
      root: fileURLToPath(new URL("../..", import.meta.url)),
      appType: "custom",
      server: { host: "127.0.0.1", port: 0 },
    });
    server.middlewares.use("/__thinking-details", async (_req, res) => {
      res.setHeader("Content-Type", "text/html");
      res.end(await server.transformIndexHtml("/__thinking-details", fixture));
    });
    await server.listen();
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    for (const width of [1200, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(new URL("__thinking-details", server.resolvedUrls.local[0]).href);
      const tabs = page.locator(".thinking-details-tabs");
      const header = tabs.locator(":scope > .el-tabs__header");
      const content = tabs.locator(":scope > .el-tabs__content");
      await expect(header).toBeVisible();
      await expect(content).toHaveCSS("overflow-y", "hidden");
      for (const name of [
        "message.executionRecords",
        "message.thinkingContent",
        "message.executionRecords",
      ]) {
        const tab = header.getByRole("tab", { name, exact: true });
        await tab.click();
        await expect(tab).toHaveAttribute("aria-selected", "true");
        const body = content.getByRole("tabpanel").locator(".thinking-details-scroll-body");
        await expect(body).toHaveCSS("overflow-y", "auto");
        const headerTop = await header.evaluate((node) => node.getBoundingClientRect().top);
        await expect
          .poll(() => body.evaluate((node) => node.scrollHeight - node.clientHeight))
          .toBeGreaterThan(100);
        assert.ok(
          await body.evaluate((node) => {
            node.scrollTop = 100;
            return node.scrollTop > 0;
          }),
        );
        assert.equal(await header.evaluate((node) => node.getBoundingClientRect().top), headerTop);
        assert.equal(await content.evaluate((node) => node.scrollTop), 0);
      }
    }
  },
);
