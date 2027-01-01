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

test(
  "shared form states follow theme tokens without disabled hover feedback",
  { timeout: 60000 },
  async (t) => {
    const root = fileURLToPath(new URL("../..", import.meta.url));
    const startupStyle = fileURLToPath(new URL("../../../startup/src/style.css", import.meta.url));
    const server = await createTestViteServer(t, {
      configFile: false,
      appType: "custom",
      root,
      resolve: { alias: { "fixture-startup-style": startupStyle } },
      server: { host: "127.0.0.1", port: 0 },
    });
    server.middlewares.use("/__forms", async (req, res) => {
      const html = await server.transformIndexHtml(
        "/__forms",
        `<!doctype html>
      <div id="app"></div><script type="module">
      import { createApp, h, ref } from 'vue';
      import { ElInput, ElSelect, ElOption, ElInputNumber, ElCheckbox, ElRadio, ElSlider, ElFormItem } from 'element-plus';
      import 'element-plus/dist/index.css';
      import '${req.url.includes("startup") ? "fixture-startup-style" : "/src/shared/styles/style.css"}';
      createApp({ setup() {
        const disabled = ref(true);
        return () => h('div', [
          h('button', { id: 'toggle', onClick: () => disabled.value = !disabled.value }, 'Toggle'),
          h('div', { id: 'tokens', style: {
            backgroundColor: 'var(--noobot-panel-muted)', color: 'var(--noobot-text-secondary)',
            border: '1px solid var(--noobot-panel-border)', opacity: 'var(--noobot-control-disabled-opacity)',
            boxShadow: 'var(--noobot-focus-ring)', outlineColor: 'var(--noobot-status-error)',
          }}),
          h(ElFormItem, { error: disabled.value ? '' : 'Invalid' }, () =>
            h(ElInput, { id: 'input', modelValue: 'Value', disabled: disabled.value })),
          h(ElInput, { id: 'textarea', type: 'textarea', modelValue: 'Value', disabled: disabled.value }),
          h(ElSelect, { id: 'select', modelValue: 'value', disabled: disabled.value }, () =>
            h(ElOption, { label: 'Value', value: 'value' })),
          h(ElInputNumber, { id: 'number', modelValue: 1, min: 1, max: 2, disabled: disabled.value }),
          h(ElCheckbox, { id: 'checkbox', modelValue: false, disabled: disabled.value }, () => 'Checkbox'),
          h(ElRadio, { id: 'radio', modelValue: '', value: 'value', disabled: disabled.value }, () => 'Radio'),
          h(ElSlider, { modelValue: 50 }),
          h(ElSlider, { modelValue: 50, class: 'noobot-slider--compact' }),
        ]);
      }}).mount('#app');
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
    for (const client of ["startup", "chat"]) {
      for (const width of [1200, 375]) {
        await page.setViewportSize({ width, height: 900 });
        for (const theme of ["dark", "light"]) {
          await page.goto(`${server.resolvedUrls.local[0]}__forms?${client}`);
          await page.locator(".el-select__wrapper").waitFor();
          await page.evaluate(
            (value) => document.documentElement.setAttribute("data-theme", value),
            theme,
          );
          await page.addStyleTag({
            content:
              "*, *::before, *::after { transition: none !important; animation: none !important; }",
          });
          const tokens = await page.locator("#tokens").evaluate((element) => {
            const style = getComputedStyle(element);
            return {
              background: style.backgroundColor,
              color: style.color,
              border: style.borderColor,
              opacity: style.opacity,
              ring: style.boxShadow,
              error: style.outlineColor,
            };
          });
          for (const selector of [
            ".el-input__wrapper",
            ".el-textarea__inner",
            ".el-select__wrapper",
          ]) {
            for (const control of await page.locator(selector).all()) {
              await expect(control).toHaveCSS("background-color", tokens.background);
              await expect(control).toHaveCSS("opacity", tokens.opacity);
              await control.hover();
              await expect(control).toHaveCSS("border-color", tokens.border);
              await expect(control).toHaveCSS("box-shadow", "none");
            }
          }
          for (const selector of ["#input", "#textarea", ".el-select__placeholder", "#number"]) {
            await expect(page.locator(selector)).toHaveCSS("color", tokens.color);
          }
          for (const selector of [".el-checkbox__inner", ".el-radio__inner"]) {
            const control = page.locator(selector);
            await control.hover();
            await expect(control).toHaveCSS("border-color", tokens.border);
          }
          await page.locator("#toggle").click();
          const input = page.locator("#input");
          const wrapper = page.locator(".el-input__wrapper").filter({ has: input });
          for (const selector of [
            ".el-input__wrapper",
            ".el-textarea__inner",
            ".el-select__wrapper",
          ]) {
            for (const control of await page.locator(selector).all()) {
              await control.hover();
              await expect(control).toHaveCSS("box-shadow", "none");
            }
          }
          await wrapper.hover();
          await expect(wrapper).toHaveCSS("border-color", tokens.error);
          await input.focus();
          await expect(wrapper).toHaveCSS("border-color", tokens.error);
          await expect(wrapper).toHaveCSS("box-shadow", tokens.ring);
          await expect(page.locator(".el-select__wrapper")).toHaveCSS("opacity", "1");
          const decrease = page.locator(".el-input-number__decrease");
          assert.ok(
            await decrease.evaluate((element) => element.classList.contains("is-disabled")),
          );
          await decrease.hover();
          await expect(decrease).toHaveCSS("color", tokens.color);
          const number = page.locator(".el-input-number .el-input__wrapper");
          await expect(number).toHaveCSS("box-shadow", "none");
          await page.locator("#number").focus();
          await expect(number).toHaveCSS("box-shadow", tokens.ring);
          await page.keyboard.press("Tab");
          const sliders = page.getByRole("slider");
          await expect(sliders).toHaveCount(2);
          for (const slider of await sliders.all()) {
            const thumb = slider.locator(".el-slider__button");
            await expect(thumb).toHaveCSS("box-shadow", "none");
            await slider.focus();
            await expect(thumb).toHaveCSS("box-shadow", tokens.ring);
            await slider.blur();
            await expect(thumb).toHaveCSS("box-shadow", "none");
          }
        }
      }
    }
    assert.deepEqual(errors, []);
  },
);
