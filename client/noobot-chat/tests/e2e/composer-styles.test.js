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
  import { createApp, h, ref } from 'vue';
  import { ElButton, ElForm, ElFormItem, ElIcon, ElInput } from 'element-plus';
  import 'element-plus/dist/index.css';
  import '/src/shared/styles/style.css';
  import ComposerInputActions from '/src/modules/composer/components/ComposerInputActions.vue';
  import UserInteractionForm from '/src/modules/composer/components/UserInteractionForm.vue';
  const composerText = ref('');
  const app = createApp({ render: () => [
    h(ComposerInputActions, {
      modelValue: composerText.value,
      'onUpdate:modelValue': (value) => { composerText.value = value; },
      sendButtonText: 'Send',
    }),
    h(UserInteractionForm, { request: { fields: [{ name: 'answer' }] } }),
  ] });
  for (const component of [ElButton, ElForm, ElFormItem, ElIcon, ElInput]) {
    app.component(component.name, component);
  }
  app.mount('#app');
</script>`;

const safeConfirmFixture = `<!doctype html>
<div id="app"></div>
<script type="module">
  import { createApp, h, ref } from 'vue';
  import ElementPlus from 'element-plus';
  import 'element-plus/dist/index.css';
  import '/src/shared/styles/style.css';
  import ComposerMoreOptions from '/src/modules/composer/components/ComposerMoreOptions.vue';
  import { useLocale } from '/src/shared/i18n/useLocale.js';
  useLocale().setLocale('zh-CN');
  const safeConfirm = ref(false);
  const safeConfirmLevel = ref('low');
  createApp({ render: () => h(ComposerMoreOptions, {
    safeConfirm: safeConfirm.value,
    safeConfirmLevel: safeConfirmLevel.value,
    streamOutput: true,
    resolveScenarioLabel: (scenario) => scenario.key,
    'onUpdate:safeConfirm': (value) => { safeConfirm.value = value; },
    'onUpdate:safeConfirmLevel': (value) => { safeConfirmLevel.value = value; },
  }) }).use(ElementPlus).mount('#app');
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

async function startComposerStylesFixture(t, html) {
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
    response.end(await server.transformIndexHtml("/__composer-styles", html));
  });
  await server.listen();
  return `${server.resolvedUrls.local[0]}__composer-styles`;
}

test("composer styles follow theme and width", { timeout: 60000 }, async (t) => {
  const url = await startComposerStylesFixture(t, fixture);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    for (const width of [1200, 390]) {
      await page.setViewportSize({ width, height: 800 });
      for (const theme of ["dark", "light"]) {
        await page.goto(url);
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
        const textarea = page.locator(".chat-input textarea");
        const singleLineHeight = await textarea.evaluate((element) => element.clientHeight);
        await textarea.fill("first\nsecond\nthird");
        await page.waitForFunction(
          (height) => document.querySelector(".chat-input textarea").clientHeight > height,
          singleLineHeight,
        );
        await textarea.clear();
        await page.waitForFunction(
          (height) => document.querySelector(".chat-input textarea").clientHeight === height,
          singleLineHeight,
        );
      }
    }
  } finally {
    await browser.close();
  }
});

test("safe confirmation labels clear the hovered slider thumb", { timeout: 60000 }, async (t) => {
  const url = await startComposerStylesFixture(t, safeConfirmFixture);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ reducedMotion: "reduce" });
    for (const width of [1200, 390]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(url);
      await page.getByText("非安全确认", { exact: true }).click({ timeout: 5000 });
      const slider = page.getByRole("slider");
      const thumb = slider.locator(".el-slider__button");
      assert.equal(await thumb.evaluate((element) => getComputedStyle(element).boxShadow), "none");
      await page.keyboard.press("Tab");
      await slider.evaluate((element) => {
        if (document.activeElement !== element || !element.matches(":focus-visible")) {
          throw new Error("The slider must receive visible keyboard focus");
        }
      });
      assert.notEqual(
        await thumb.evaluate((element) => getComputedStyle(element).boxShadow),
        "none",
      );
      for (const [index, label] of ["低", "中", "高", "最高"].entries()) {
        if (index > 0) await slider.press("ArrowRight");
        assert.equal(await slider.getAttribute("aria-valuenow"), String(index));
        await thumb.hover();
        const thumbBottom = await thumb.evaluate(async (element) => {
          await Promise.allSettled(element.getAnimations().map((animation) => animation.finished));
          return element.getBoundingClientRect().bottom;
        });
        const mark = page
          .getByText(label, { exact: true })
          .and(page.locator(".el-slider__marks-text"));
        const markBox = await mark.boundingBox();
        assert.ok(markBox, `Missing ${label} at ${width}px`);
        const gap = markBox.y - thumbBottom;
        assert.ok(gap >= 6, `${label} at ${width}px: gap ${gap}px`);
      }
    }
  } finally {
    await browser.close();
  }
});
