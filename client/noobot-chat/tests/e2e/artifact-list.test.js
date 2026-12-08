/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import vue from "@vitejs/plugin-vue";
import { chromium, expect } from "@playwright/test";
import { createTestViteServer } from "./helpers/vite-server.js";

test(
  "artifact lists share bounded scrolling and preserve last-row actions",
  { timeout: 120000 },
  async (t) => {
    const server = await createTestViteServer(t, {
      configFile: false,
      appType: "custom",
      root: fileURLToPath(new URL("../..", import.meta.url)),
      resolve: {
        alias: {
          "fixture-runtime-params": fileURLToPath(
            new URL("../../../../shared/runtime-params.js", import.meta.url),
          ),
        },
      },
      plugins: [vue()],
      server: { host: "127.0.0.1", port: 0 },
    });
    server.middlewares.use("/__artifact_lists", async (_req, res) => {
      res.setHeader("Content-Type", "text/html");
      res.end(
        await server.transformIndexHtml(
          "/__artifact_lists",
          `<!doctype html>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <div id="app"></div><script type="module">
      import { createApp, h } from 'vue';
      import { createPinia } from 'pinia';
      import ElementPlus from 'element-plus';
      import 'element-plus/dist/index.css';
      import '/src/shared/styles/style.css';
      import List from '/src/modules/chat/components/message/MessageAttachmentList.vue';
      import Card from '/src/shared/ui/BaseAttachmentFileCard.vue';
      import Cards from '/src/shared/ui/BaseFileCardList.vue';
      import Mutations from '/src/modules/chat/components/thinking/FileMutationPreview.vue';
      import Message from '/src/modules/chat/components/message/SharedChatMessageItem.vue';
      import { activateRuntimeParams, createDefaultRuntimeParamsDocument } from 'fixture-runtime-params';
      activateRuntimeParams(createDefaultRuntimeParamsDocument());
      const name = 'very_long_file_name_'.repeat(12) + '.md';
      const items = Array.from({length: 100}, (_, i) => ({
        mutationId: String(i), attachmentId: String(i), fileName: i + name, name: i + name,
        locator: {view: 'workspace', path: i + name}, snapshot: 'available',
        operation: 'update', additions: 2, deletions: 1, mimeType: 'text/plain', size: 100,
      }));
      window.mountList = (kind, count, theme) => {
        window.artifactApp?.unmount();
        window.actions = [];
        document.documentElement.dataset.theme = theme;
        const onPreview = (value) => window.actions.push(['preview', value.mutation?.mutationId ?? value.attachmentId, value.kind]);
        const onDownload = (value) => window.actions.push(['download', value.mutationId ?? value.attachmentId]);
        window.artifactApp = createApp({render: () => kind === 'attachments'
          ? h(Cards, {embedded: true}, {default: () => h(List, {
              items: items.slice(0, count), getItemKey: item => item.attachmentId,
            }, {default: ({item}) => h(Card, {
              attachmentItem: item, isImageMime: () => false, canPreviewAttachment: () => true,
              formatFileSize: () => '100 B', onPreview, onDownload,
            })})})
          : h(Mutations, {compact: true, mutations: items.slice(0, count),
              previewKind: kind === 'write-files' ? 'file' : 'diff', onPreview, onDownload})});
        window.artifactApp.use(ElementPlus).mount('#app');
      };
      window.mountMessage = (theme) => {
        window.artifactApp?.unmount();
        document.documentElement.dataset.theme = theme;
        const toolTimeline = ['write_file', 'patch_file'].map((tool, index) => ({
          key: 'call:' + tool, toolCallId: tool, tool, status: 'completed', success: true,
          resultEvent: { eventId: 'result-' + tool, summary: tool, mutationRefs: [items[index]] },
        }));
        const messageItem = {
          presentationMessageId: 'message', sessionId: 'session', role: 'assistant',
          content: 'Files ready', toolTimeline,
        };
        window.artifactApp = createApp({render: () => h(Message, {
          messageItem, allMessages: [messageItem], renderMarkdown: (value) => value,
          formatTime: () => '', formatFileSize: () => '100 B', isImageMime: () => false,
          stopExecution: () => {}, fetchExecutionReport: () => {},
        })}).use(createPinia()).use(ElementPlus);
        window.artifactApp.mount('#app');
      };
      </script>`,
        ),
      );
    });
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    await server.listen();
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/__artifact_lists`);
    await page
      .waitForFunction(() => typeof window.mountList === "function")
      .catch((error) => {
        throw new Error(`Fixture initialization failed: ${errors.join("; ")}`, { cause: error });
      });
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 640 });
      for (const theme of ["light", "dark"]) {
        await page.evaluate((theme) => window.mountMessage(theme), theme);
        const tabs = page.locator(".message-artifact-tabs").getByRole("tab");
        await expect(tabs).toHaveCount(2);
        await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
        await tabs.first().press("ArrowRight");
        await expect(tabs.last()).toBeFocused();
        await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
        await expect(tabs.last()).toHaveCSS("outline-style", "solid");
        await expect(tabs.last()).toHaveCSS("outline-offset", "-2px");
        const styles = [];
        for (const kind of ["attachments", "write-files", "patch-files"]) {
          await page.evaluate(([kind, theme]) => window.mountList(kind, 100, theme), [kind, theme]);
          const list = page.locator(".message-attachment-list");
          await page.waitForFunction(() => {
            const el = document.querySelector(".message-attachment-list");
            return el && el.scrollHeight > el.clientHeight;
          });
          styles.push(
            await list.evaluate((el) => {
              const css = getComputedStyle(el);
              return {
                maxHeight: css.maxHeight,
                overflowY: css.overflowY,
                height: el.clientHeight,
              };
            }),
          );
          assert.ok(
            (await page.locator(".base-file-card").count()) < 30,
            "long lists must be virtualized",
          );
          assert.equal(
            await list.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
            true,
            `${kind}: horizontal overflow at ${width}`,
          );
          await list.evaluate((el) => {
            el.scrollTop = el.scrollHeight;
          });
          await page.waitForFunction(() => document.querySelector('[data-index="99"]'));
          const last = page.locator('[data-index="99"] .base-file-card');
          if (kind === "attachments") {
            await page.keyboard.press("Tab");
            await last.focus();
            assert.deepEqual(
              await last.evaluate((el) => {
                const style = getComputedStyle(el);
                return [el.matches(":focus-visible"), style.outlineStyle, style.outlineOffset];
              }),
              [true, "solid", "2px"],
            );
            await last.press("Enter");
          } else {
            await last.click();
          }
          await last.locator(".attachment-download-btn").click();
          const actions = await page.evaluate(() => window.actions);
          assert.deepEqual(actions, [
            [
              "preview",
              "99",
              kind === "attachments" ? undefined : kind === "write-files" ? "file" : "diff",
            ],
            ["download", "99"],
          ]);
          await page.evaluate(([kind, theme]) => window.mountList(kind, 1, theme), [kind, theme]);
          await page.waitForFunction(
            () => document.querySelectorAll(".base-file-card").length === 1,
          );
          await page
            .waitForFunction(
              () => {
                const el = document.querySelector(".message-attachment-list");
                return el.scrollHeight <= el.clientHeight + 1;
              },
              null,
              { timeout: 3000 },
            )
            .catch(async (error) => {
              throw new Error(
                `${kind} at ${width}: short list ${await list.evaluate((el) => JSON.stringify({ scrollHeight: el.scrollHeight, height: el.clientHeight, html: el.innerHTML }))}`,
                { cause: error },
              );
            });
        }
        assert.deepEqual(styles[1], styles[0]);
        assert.deepEqual(styles[2], styles[0]);
      }
    }
    assert.deepEqual(errors, []);
  },
);
