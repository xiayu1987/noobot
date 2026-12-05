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
  import { ElButton, ElForm, ElFormItem, ElIcon, ElInput } from 'element-plus';
  import 'element-plus/dist/index.css';
  import '/src/shared/styles/style.css';
  import ComposerInputActions from '/src/modules/composer/components/ComposerInputActions.vue';
  import UserInteractionForm from '/src/modules/composer/components/UserInteractionForm.vue';
  const app = createApp({ render: () => [
    h(ComposerInputActions, { sendButtonText: 'Send' }),
    h(UserInteractionForm, { request: { fields: [{ name: 'answer' }] } }),
  ] });
  for (const component of [ElButton, ElForm, ElFormItem, ElIcon, ElInput]) {
    app.component(component.name, component);
  }
  app.mount('#app');
</script>`;

async function readComposerStyles(page) {
  return page.evaluate(() => {
    const style = (selector, pseudo) => getComputedStyle(document.querySelector(selector), pseudo);
    const token = (name, property = "color") => {
      const probe = document.createElement("span");
      probe.style[property] = `var(--noobot-${name})`;
      document.body.append(probe);
      const value = getComputedStyle(probe)[property];
      probe.remove();
      return value;
    };
    const composer = style(".chat-input .el-textarea__inner");
    const wrapper = style(".interaction-form .el-input__wrapper");
    const input = style(".interaction-form .el-input__inner");
    return {
      composer: {
        color: composer.color,
        placeholder: style(".chat-input .el-textarea__inner", "::placeholder").color,
        background: composer.backgroundColor,
        border: composer.borderTopWidth,
        shadow: composer.boxShadow,
        fontSize: composer.fontSize,
        row: style(".chat-input").gridRowStart,
      },
      form: {
        color: input.color,
        placeholder: style(".interaction-form .el-input__inner", "::placeholder").color,
        label: style(".interaction-form .el-form-item__label").color,
        background: wrapper.backgroundColor,
        borderColor: wrapper.borderTopColor,
        shadow: wrapper.boxShadow,
      },
      tokens: {
        main: token("text-main"),
        secondary: token("text-secondary"),
        panelBorder: token("panel-border"),
        large: token("font-size-lg", "fontSize"),
        medium: token("font-size-md", "fontSize"),
      },
    };
  });
}

test("composer styles follow theme and width", { timeout: 60000 }, async (t) => {
  const root = fileURLToPath(new URL("../..", import.meta.url));
  const server = await createTestViteServer(t, {
    configFile: false,
    appType: "custom",
    root,
    plugins: [vue()],
    server: { host: "127.0.0.1", port: 0 },
  });
  server.middlewares.use("/__composer-styles", async (_request, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end(await server.transformIndexHtml("/__composer-styles", fixture));
  });
  await server.listen();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    for (const width of [1200, 390]) {
      await page.setViewportSize({ width, height: 800 });
      for (const theme of ["dark", "light"]) {
        await page.goto(`${server.resolvedUrls.local[0]}__composer-styles`);
        await page.locator(".chat-input textarea").waitFor();
        await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
        const formInput = page.locator(".interaction-form input");
        await formInput.blur();
        const wrapper = page.locator(".interaction-form .el-input__wrapper");
        await wrapper.evaluate(async (element) => {
          await Promise.allSettled(element.getAnimations().map((animation) => animation.finished));
        });
        const { composer, form, tokens } = await readComposerStyles(page);
        assert.deepEqual(composer, {
          color: tokens.main,
          placeholder: tokens.secondary,
          background: "rgba(0, 0, 0, 0)",
          border: "0px",
          shadow: "none",
          fontSize: width === 390 ? tokens.medium : tokens.large,
          row: width === 390 ? "1" : "auto",
        });
        assert.deepEqual(form, {
          color: tokens.main,
          placeholder: tokens.secondary,
          label: tokens.secondary,
          background: "rgba(0, 0, 0, 0)",
          borderColor: tokens.panelBorder,
          shadow: "none",
        });
        await formInput.focus();
        await page.waitForFunction(() => {
          const wrapper = document.querySelector(".interaction-form .el-input__wrapper.is-focus");
          return wrapper && getComputedStyle(wrapper).boxShadow !== "none";
        });
      }
    }
  } finally {
    await browser.close();
  }
});
