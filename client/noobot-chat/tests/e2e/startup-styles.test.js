/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createTestViteServer } from "./helpers/vite-server.js";
import { chromium, expect } from "@playwright/test";

test(
  "startup component styles preserve forms, select poppers and shared model drawers",
  {
    timeout: 60000,
  },
  async (t) => {
    const root = fileURLToPath(new URL("../../../startup", import.meta.url));
    const main = await readFile(`${root}/src/main.js`, "utf8");
    const imports = main.slice(0, main.indexOf('import "./style.css";'));
    const fullImports = imports
      .replace(/import "element-plus\/es\/components\/[^\"]+";\n/g, "")
      .replace(
        'import "@noobot/client-shared/theme";',
        'import "element-plus/dist/index.css";\nimport "@noobot/client-shared/theme";',
      );
    const server = await createTestViteServer(t, {
      configFile: false,
      root,
      appType: "custom",
      plugins: [(await import("@vitejs/plugin-vue")).default()],
      server: { host: "127.0.0.1", port: 0 },
    });
    server.middlewares.use("/__styles", async (req, res) => {
      const isChat = req.url.includes("chat");
      const styleEntry = isChat
        ? "/@fs/" +
          fileURLToPath(new URL("../../src/shared/styles/style.css", import.meta.url)).replaceAll(
            "\\",
            "/",
          )
        : "/src/style.css";
      const styleImports = req.url.includes("components") ? imports : fullImports;
      const html = await server.transformIndexHtml(
        "/__styles",
        `<!doctype html>
      <div id="app"></div><script type="module">
      ${styleImports}
      import { h } from 'vue';
      import ModelPicker from '@noobot/client-shared/ui/model-picker';
      import { listBuiltinConfigParams } from '@noobot/agent-config-protocol';
      import '${styleEntry}';
      const app = createApp({ render: () => h('div', [
        h(ElAlert, { title: 'Alert', type: 'error', showIcon: true }),
        h(ElCard, {}, () => 'Log'),
        h(ElCheckboxGroup, { modelValue: ['a'] }, () => [
          h(ElCheckbox, { value: 'a' }, () => 'Dependency'),
          h(ElCheckbox, { value: 'b', disabled: true }, () => 'Disabled'),
        ]),
        h(ElForm, { labelPosition: 'top' }, () => [
          h(ElFormItem, { label: 'LONG_UNBROKEN_FIELD_NAME'.repeat(5), error: 'Required' }, () => h(ElInput, { modelValue: 'User' })),
          h(ElFormItem, { label: 'Language' }, () => h(ElSelect, { modelValue: 'en', id: 'language' }, () => [
            h(ElOption, { value: 'en', label: 'English' }),
            h(ElOption, { value: 'zh', label: 'Chinese' }),
          ])),
        ]),
        h(ElButton, { type: 'primary' }, () => 'Continue'),
        h(ElButton, { disabled: true }, () => 'Disabled'),
        h(ElTag, {}, () => 'Status'),
        h(ElIcon, {}, () => h('svg', { viewBox: '0 0 24 24' })),
        h(ModelPicker, {
          translate: key => key.split('.').at(-1),
          options: [...new Set(listBuiltinConfigParams().filter(item => item.group === 'model').map(item => item.supplier))].map(supplier => ({ alias: supplier, supplier })),
        }),
      ]) });
      ${main.slice(main.indexOf("for (const component"), main.indexOf("app.mount"))}
      app.mount('#app');
      </script>`,
      );
      res.setHeader("Content-Type", "text/html");
      res.end(html);
    });
    let browser;
    try {
      await server.listen();
      browser = await chromium.launch({ headless: true });
      const page = await browser.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      async function snapshot() {
        await page.waitForFunction(
          () => !document.querySelector('[class*="-enter-"], [class*="-leave-"]'),
        );
        return page.locator('[class*="el-"]').evaluateAll((elements) =>
          elements.map((element) => {
            const style = getComputedStyle(element);
            return Object.fromEntries(
              [
                "display",
                "position",
                "width",
                "height",
                "padding",
                "margin",
                "border",
                "borderRadius",
                "backgroundColor",
                "color",
                "fontSize",
                "lineHeight",
                "boxShadow",
                "overflow",
                "zIndex",
                "opacity",
                "transform",
              ].map((property) => [property, style[property]]),
            );
          }),
        );
      }
      for (const width of [1200, 600, 375, 320]) {
        await page.setViewportSize({ width, height: 900 });
        for (const theme of ["light", "dark"]) {
          const samples = [];
          const baseStyles = [];
          for (const mode of ["full", "components", "chat"]) {
            await page.goto(`${server.resolvedUrls.local[0]}__styles?${mode}`);
            await page.locator(".model-picker-trigger").waitFor();
            await page.evaluate(
              (value) => document.documentElement.setAttribute("data-theme", value),
              theme,
            );
            await page.addStyleTag({
              content:
                "*, *::before, *::after { transition: none !important; animation: none !important; }",
            });
            await page.mouse.move(0, 899);
            baseStyles.push(
              await page.evaluate(() => {
                const root = getComputedStyle(document.documentElement);
                const body = getComputedStyle(document.body);
                return [root.backgroundColor, body.color, body.fontFamily, body.margin];
              }),
            );
            const label = page.locator(".el-form-item__label").first();
            await expect(label).toHaveCSS("overflow-wrap", "anywhere");
            assert.ok(await label.evaluate((el) => el.scrollWidth <= el.clientWidth));
            await expect(page.getByText("Required", { exact: true })).toBeVisible();
            const states = [await snapshot()];
            await page.locator(".el-select__wrapper").click();
            await page.locator(".el-select-dropdown").waitFor({ state: "visible" });
            states.push(await snapshot());
            await page.getByRole("option", { name: "Chinese", exact: true }).click();
            await page.keyboard.press("Tab");
            const modelTrigger = page.locator(".model-picker-trigger");
            await modelTrigger.focus();
            await expect(modelTrigger).toHaveCSS("outline-style", "solid");
            await expect(modelTrigger).toHaveCSS("outline-offset", "2px");
            await modelTrigger.press("Enter");
            const drawer = page.locator(".model-picker-drawer");
            await drawer.waitFor({ state: "visible" });
            if (width === 600) await expect(drawer).toHaveCSS("width", "600px");
            states.push(await snapshot());
            const search = page.getByRole("textbox", { name: "modelSearch", exact: true });
            const searchControl = drawer.locator(".el-input__wrapper").filter({ has: search });
            await expect(searchControl.getByRole("textbox")).toBeVisible();
            const tallControlHeight = await searchControl.evaluate((element) =>
              getComputedStyle(element).getPropertyValue("--noobot-control-height-xl").trim(),
            );
            assert.ok(tallControlHeight);
            await expect(searchControl).toHaveCSS("min-height", tallControlHeight);
            assert.ok((await searchControl.boundingBox()).height >= 40);
            for (const filter of await page.locator(".model-picker-filter").all()) {
              assert.equal(
                await filter.evaluate((element) => getComputedStyle(element).flexWrap),
                "wrap",
              );
              assert.ok(
                await filter.evaluate((element) => element.scrollWidth <= element.clientWidth),
                `No horizontal filter overflow at ${width}px`,
              );
            }
            assert.ok(
              await page
                .locator(".model-picker-content")
                .evaluate((element) => element.scrollWidth <= element.clientWidth),
            );
            assert.equal(await page.locator(".supplier-brand-name").count(), 18);
            assert.equal(
              await page.locator(".supplier-brand-mark, .supplier-brand-initial").count(),
              0,
            );
            assert.equal(await page.locator(".supplier-brand img").count(), 0);
            if (process.env.NOOBOT_VISUAL_DIR && mode === "chat" && [1200, 375].includes(width)) {
              await page.screenshot({
                path: `${process.env.NOOBOT_VISUAL_DIR}/picker-chat-${width}-${theme}.png`,
              });
            }
            const filter = page
              .locator(".model-picker-filter")
              .first()
              .getByRole("button", { name: "OpenAI", exact: true });
            await page.keyboard.press("Tab");
            await filter.focus();
            await filter.press("Enter");
            const option = page.locator(".model-picker-option");
            await expect(option).toHaveCount(1);
            await expect(option).toContainText("OpenAI");
            for (const control of [filter, option]) {
              await control.focus();
              await expect(control).toHaveCSS("outline-style", "solid");
              await expect(control).toHaveCSS("outline-offset", "2px");
            }
            await page.locator(".model-picker-default").click();
            await page.locator(".model-picker-drawer").waitFor({ state: "hidden" });
            samples.push(states);
          }
          assert.deepEqual(samples[1], samples[0], `${theme} ${width}px styles match full CSS`);
          assert.deepEqual(baseStyles[2], baseStyles[1], `${theme} ${width}px shared page styles`);
        }
      }
      assert.deepEqual(errors, []);
    } finally {
      await browser?.close();
    }
  },
);

test(
  "setup renders working category tabs, readable brands and responsive layouts",
  { timeout: 60000 },
  async (t) => {
    const root = fileURLToPath(new URL("../../../startup", import.meta.url));
    const main = await readFile(`${root}/src/main.js`, "utf8");
    const server = await createTestViteServer(t, {
      configFile: false,
      root,
      appType: "custom",
      plugins: [(await import("@vitejs/plugin-vue")).default()],
      server: { host: "127.0.0.1", port: 0 },
    });
    server.middlewares.use("/__setup", async (_req, res) => {
      const html = await server.transformIndexHtml(
        "/__setup",
        `<!doctype html>
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <div id="app"></div><script type="module">
      ${main.slice(0, main.indexOf('import "./style.css";'))}
      import { h, ref } from 'vue';
      import ConfigSetupForm from '/src/components/ConfigSetupForm.vue';
      import StartupHero from '/src/components/StartupHero.vue';
      import StartupLogPanel from '/src/components/StartupLogPanel.vue';
      import { useStartupBridge } from '/src/composables/useStartupBridge.js';
      import ModelPicker from '@noobot/client-shared/ui/model-picker';
      import { listBuiltinConfigParams } from '@noobot/agent-config-protocol';
      import { startupMessages } from '/src/locales/messages.js';
      import '/src/style.css';
      const values = ref({});
      const params = listBuiltinConfigParams().map(item => ({ ...item,
        selected: item.key === 'GEMINI_API_KEY' }));
      params.push({ key: 'WEB_SEARCH_ENGINE_SEARCH_ADDRESS1', description: 'Custom search endpoint' });
      const language = new URLSearchParams(location.search).get('lang') || 'zh-CN';
      const translate = key => {
        return key.split('.').reduce((value, part) => value[part], startupMessages[language]);
      };
      window.noobotDesktop = { onStartupStatus: callback => { window.setStartupStatus = callback; } };
      const app = createApp({ setup() {
        const { message, startupBusy } = useStartupBridge();
        return () => h('main', { class: 'startup-shell' }, [
        h('div', { class: 'startup-card' }, [
          h(StartupHero, { message: message.value, messages: startupMessages[language], busy: startupBusy.value }),
          h('div', { class: 'content' }, [
          h(ConfigSetupForm, { requiredParams: params, values: values.value,
            'onUpdate:values': value => values.value = value, messages: startupMessages[language] }),
          h(ModelPicker, { translate, modelValue: 'OpenAI flagship', compactDrawer: true,
            options: [...new Set(params.filter(item => item.group === 'model').map(item => item.supplier))].map(supplier => ({ alias: supplier + ' flagship', model: supplier + '-model', supplier })) }),
          h(StartupLogPanel, { text: 'long-unbroken-log-line'.repeat(150), messages: startupMessages[language] }),
        ])]),
      ]);
      } });
      ${main.slice(main.indexOf("for (const component"), main.indexOf("app.mount"))}
      app.mount('#app');
      </script>`,
      );
      res.setHeader("Content-Type", "text/html");
      res.end(html);
    });
    await server.listen();
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "warning" && message.text().includes("Failed to resolve component"))
        errors.push(message.text());
    });
    for (const width of [1200, 375, 320]) {
      await page.setViewportSize({ width, height: width <= 375 ? 640 : 1000 });
      for (const theme of ["light", "dark"]) {
        for (const language of ["zh-CN", "en-US"]) {
          const startupMessages = (await import("../../../startup/src/locales/messages.js"))
            .startupMessages[language];
          const messages = startupMessages.config;
          await page.goto(`${server.resolvedUrls.local[0]}__setup?lang=${language}`);
          await page.getByRole("tab", { name: messages.builtinParams, exact: true }).waitFor();
          if (width === 320) {
            const startupStatus = page.locator(".hero").getByRole("status");
            const indicator = startupStatus.locator(".noobot-loading-indicator");
            await indicator.waitFor();
            for (const phase of ["dependency-optional", "error", "loading", "ready"]) {
              await page.evaluate(
                (value) => window.setStartupStatus({ phase: value, message: value }),
                phase,
              );
              await indicator.waitFor({ state: phase === "loading" ? "visible" : "hidden" });
              assert.ok((await startupStatus.innerText()).trim());
            }
          }
          await page.evaluate(
            (value) => document.documentElement.setAttribute("data-theme", value),
            theme,
          );
          await page.addStyleTag({
            content:
              "*, *::before, *::after { transition: none !important; animation: none !important; }",
          });
          if (width === 320) {
            const log = page.getByRole("region", { name: startupMessages.hero.logTitle });
            await expect(log).toBeVisible();
            assert.ok(await log.evaluate((el) => el.scrollWidth <= el.clientWidth));
            await page.locator(".model-picker-trigger").press("Tab");
            await expect(log).toBeFocused();
            await expect(log).toHaveCSS("outline-style", "solid");
            await expect(log).toHaveCSS("outline-offset", "-2px");
            await log.press("ArrowDown");
            await expect.poll(() => log.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
          }
          const tabHeaders = page.locator(".setup-form .noobot-tabs > .el-tabs__header");
          await expect(tabHeaders).toHaveCount(2);
          for (const header of await tabHeaders.all()) {
            const selected = header.getByRole("tab", { selected: true });
            await expect(selected).toHaveCSS("border-bottom-width", "2px");
            await expect(selected).not.toHaveCSS("border-bottom-color", "rgba(0, 0, 0, 0)");
            const nav = header.getByRole("tablist");
            await expect(nav).toHaveCSS("flex-wrap", "wrap");
            assert.ok(await nav.evaluate((el) => el.scrollWidth <= el.clientWidth));
            await expect(header.locator(".el-tabs__active-bar")).toHaveCSS("display", "none");
          }
          if (width === 1200) {
            const inner = tabHeaders.nth(1);
            const innerRoot = inner.locator("..");
            await innerRoot.evaluate((el) => el.classList.remove("noobot-tabs--wrap"));
            await expect(inner.getByRole("tablist")).toHaveCSS("flex-wrap", "nowrap");
            await expect(inner.locator(".el-tabs__active-bar")).not.toHaveCSS("display", "none");
            await expect(tabHeaders.first().getByRole("tablist")).toHaveCSS("flex-wrap", "wrap");
            await innerRoot.evaluate((el) => el.classList.add("noobot-tabs--wrap"));
          }
          const pressedSupplier = page.locator('.supplier-option[aria-pressed="true"]');
          await expect(pressedSupplier.locator(".supplier-brand-name")).toHaveText("Google");
          const google = page.locator(".supplier-option").filter({ hasText: "Google" });
          await page.locator('.supplier-option[aria-pressed="false"]').first().click();
          await expect(google).toHaveAttribute("aria-pressed", "false");
          await expect(pressedSupplier).toHaveCount(1);
          assert.equal(
            await pressedSupplier.evaluate((el) => getComputedStyle(el, "::after").content),
            '"✓"',
          );
          await google.click();
          await expect(google).toHaveAttribute("aria-pressed", "true");
          assert.equal(await page.locator(".supplier-options .supplier-brand-name").count(), 9);
          assert.equal(
            await page.locator(".supplier-brand-mark, .supplier-brand-initial").count(),
            0,
          );
          assert.equal(await page.locator(".supplier-options img").count(), 0);
          assert.ok(
            await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
            `Setup fits ${width}px`,
          );
          for (const help of await page.locator(".setup-form small").all()) {
            assert.ok(await help.evaluate((element) => element.scrollWidth <= element.clientWidth));
          }
          assert.equal(
            await page.getByText("WEB_SEARCH_ENGINE_SEARCH_ADDRESS1", { exact: true }).isVisible(),
            false,
          );
          if (process.env.NOOBOT_VISUAL_DIR && language === "zh-CN" && width !== 320) {
            await page.locator(".setup-form").screenshot({
              path: `${process.env.NOOBOT_VISUAL_DIR}/setup-${width}-${theme}.png`,
            });
          }
          const builtinTab = page.getByRole("tab", { name: messages.builtinParams, exact: true });
          const customTab = page.getByRole("tab", { name: messages.customParams, exact: true });
          const modelTab = page.getByRole("tab", { name: messages.modelParams, exact: true });
          const otherTab = page.getByRole("tab", { name: messages.otherParams, exact: true });
          await builtinTab.press("ArrowRight");
          await expect(customTab).toBeFocused();
          await expect(customTab).toHaveAttribute("aria-selected", "true");
          await customTab.press("ArrowLeft");
          await expect(builtinTab).toBeFocused();
          await modelTab.press("ArrowRight");
          await expect(otherTab).toBeFocused();
          await expect(otherTab).toHaveAttribute("aria-selected", "true");
          await expect(otherTab).toHaveCSS("outline-style", "solid");
          await expect(otherTab).toHaveCSS("outline-offset", "-2px");
          assert.equal(await page.locator(".supplier-options").isVisible(), false);
          await page.getByRole("tab", { name: messages.customParams, exact: true }).click();
          assert.equal(
            await page.getByText("WEB_SEARCH_ENGINE_SEARCH_ADDRESS1", { exact: true }).isVisible(),
            true,
          );
          await page.getByRole("tab", { name: messages.builtinParams, exact: true }).click();
          await page.getByRole("tab", { name: messages.modelParams, exact: true }).click();
          await page.getByRole("button", { name: "OpenAI", exact: true }).click();
          assert.equal(await page.getByText("OPENAI_API_KEY", { exact: true }).isVisible(), true);
          await page.locator(".model-picker-trigger").click();
          await page.locator(".model-picker-drawer").waitFor({ state: "visible" });
          await page.waitForFunction(() => {
            const drawer = document.querySelector(".model-picker-drawer");
            const bounds = drawer.getBoundingClientRect();
            return (
              bounds.left < innerWidth - 100 &&
              bounds.right <= innerWidth + 1 &&
              !document.querySelector('[class*="-enter-"], [class*="-leave-"]')
            );
          });
          const picker = page.locator(".model-picker-drawer");
          await expect(picker).toHaveCSS("width", `${Math.min(480, width)}px`);
          assert.equal(await picker.locator(".supplier-brand img").count(), 0);
          assert.equal(await page.locator(".model-picker-drawer .supplier-brand-name").count(), 18);
          assert.equal(
            await page.locator(".supplier-brand-mark, .supplier-brand-initial").count(),
            0,
          );
          const selected = page.locator('.model-picker-option[aria-pressed="true"]');
          const unselected = page.locator('.model-picker-option[aria-pressed="false"]').first();
          const selectedBackground = await selected.evaluate(
            (el) => getComputedStyle(el).backgroundColor,
          );
          await unselected.hover();
          assert.notEqual(
            await unselected.evaluate((el) => getComputedStyle(el).backgroundColor),
            selectedBackground,
            "Hover must not impersonate selection",
          );
          await unselected.focus();
          assert.notEqual(
            await unselected.evaluate((el) => getComputedStyle(el).backgroundColor),
            selectedBackground,
            "Focus must not impersonate selection",
          );
          const last = page.locator(".model-picker-option").last();
          const scrollArea = picker.locator(".model-picker-content");
          await last.scrollIntoViewIfNeeded();
          const lastBounds = await last.boundingBox();
          assert.ok(
            lastBounds.y >= 0 && lastBounds.y + lastBounds.height <= page.viewportSize().height + 1,
            `Last model is reachable: ${JSON.stringify({ width, theme, language, lastBounds, viewport: page.viewportSize(), scroll: await scrollArea.evaluate((el) => ({ top: el.scrollTop, height: el.clientHeight, total: el.scrollHeight })) })}`,
          );
          if (width === 1200 && theme === "light" && language === "zh-CN") {
            for (const mobileWidth of [600, 768]) {
              await page.setViewportSize({ width: mobileWidth, height: 640 });
              await expect(picker).toHaveCSS("width", "480px");
              await scrollArea.evaluate((element) => {
                element.scrollTop = 0;
              });
              await expect(last).not.toBeInViewport();
              await last.scrollIntoViewIfNeeded();
              await expect(last).toBeInViewport({ ratio: 1 });
              assert.ok(await scrollArea.evaluate((element) => element.scrollTop > 0));
            }
            await page.setViewportSize({ width, height: 1000 });
          }
          if (process.env.NOOBOT_VISUAL_DIR && language === "zh-CN" && width !== 320) {
            await page.screenshot({
              path: `${process.env.NOOBOT_VISUAL_DIR}/picker-end-${width}-${theme}.png`,
            });
          }
          await selected.scrollIntoViewIfNeeded();
          await page.mouse.move(0, 0);
          await unselected.evaluate((el) => el.blur());
          await scrollArea.evaluate((el) => {
            el.scrollTop = 0;
          });
          if (process.env.NOOBOT_VISUAL_DIR && language === "zh-CN" && width !== 320) {
            await page.screenshot({
              path: `${process.env.NOOBOT_VISUAL_DIR}/picker-${width}-${theme}.png`,
              fullPage: true,
            });
          }
        }
      }
    }
    assert.deepEqual(errors, []);
  },
);
