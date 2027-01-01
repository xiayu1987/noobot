/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import vue from "@vitejs/plugin-vue";
import { createTestViteServer } from "./helpers/vite-server.js";

const fixture = `<!doctype html>
<div id="app"></div>
<script type="module">
  import { createApp, h } from 'vue';
  import { ElIcon } from 'element-plus';
  import 'element-plus/dist/index.css';
  import '/src/shared/styles/style.css';
  import ComposerSelectedTags from '/src/modules/composer/components/ComposerSelectedTags.vue';
  createApp({ render: () => h(ComposerSelectedTags, {
    selectedConnectorNames: ['database'],
    selectedScenarioLabel: 'Programming',
    selectedPluginLabels: ['workflow'],
    uploadFiles: [
      { clientAttachmentId: 'short', name: 'brief.pdf' },
      { clientAttachmentId: 'long', name: 'long-attachment-name-'.repeat(20) + '.png' },
    ],
    onRemoveUpload: (identifier) => { window.removedAttachment = identifier; },
  }) }).component('ElIcon', ElIcon).mount('#app');
</script>`;

test(
  "selected attachments match tag height and retain inline removal",
  { timeout: 60000 },
  async (context) => {
    const server = await createTestViteServer(context, {
      configFile: false,
      appType: "custom",
      root: fileURLToPath(new URL("../..", import.meta.url)),
      plugins: [vue()],
      server: { host: "127.0.0.1", port: 0 },
    });
    server.middlewares.use("/__selected-tags", async (_request, response) => {
      response.setHeader("Content-Type", "text/html");
      response.end(await server.transformIndexHtml("/__selected-tags", fixture));
    });
    await server.listen();
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ reducedMotion: "reduce" });
      for (const width of [1200, 390]) {
        await page.setViewportSize({ width, height: 800 });
        for (const theme of ["light", "dark"]) {
          await page.goto(`${server.resolvedUrls.local[0]}__selected-tags`);
          await page.locator(".selected-attachment-name").first().waitFor();
          await page.evaluate((value) => {
            document.documentElement.dataset.theme = value;
          }, theme);
          const dimensions = await page
            .locator(".selected-connector-name")
            .evaluateAll((elements) =>
              elements.map((element) => ({
                height: element.getBoundingClientRect().height,
                width: element.getBoundingClientRect().width,
                fontSize: getComputedStyle(element).fontSize,
              })),
            );
          for (const dimension of dimensions) {
            assert.equal(dimension.height, dimensions[0].height, `${width}px ${theme} tag height`);
            assert.equal(dimension.fontSize, dimensions[0].fontSize);
            assert.ok(dimension.width <= (width === 390 ? 168 : 220));
          }
          const tones = await page.locator(".selected-connector-name").evaluateAll((tags) =>
            tags.map((tag) => {
              const style = getComputedStyle(tag);
              return [style.color, style.backgroundColor, style.borderTopColor];
            }),
          );
          const [scenario, connector, plugin] = tones;
          assert.notDeepEqual(scenario, connector);
          assert.notDeepEqual(plugin, connector);
          assert.notDeepEqual(plugin, scenario);
          const longText = page.locator(".selected-attachment-text").last();
          assert.ok(
            await longText.evaluate((element) => element.scrollWidth > element.clientWidth),
          );
          const removeButton = page.locator(".selected-attachment-name button").first();
          await removeButton.focus();
          assert.notEqual(
            await removeButton.evaluate((element) => getComputedStyle(element).outlineStyle),
            "none",
          );
          await removeButton.press("Enter");
          assert.equal(await page.evaluate(() => window.removedAttachment), "short");
          assert.ok(
            await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          );
        }
      }
    } finally {
      await browser.close();
    }
  },
);
