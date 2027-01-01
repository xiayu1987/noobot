/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { createTestViteServer } from "./helpers/vite-server.js";
import vue from "@vitejs/plugin-vue";
import { chromium } from "@playwright/test";

test(
  "shared buttons preserve variants and states across clients, themes and viewports",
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
    server.middlewares.use("/__buttons", async (req, res) => {
      const chat = req.url.includes("chat");
      const html = await server.transformIndexHtml(
        "/__buttons",
        `<!doctype html>
      <div id="app"></div><script type="module">
      import { createApp, h } from 'vue';
      import { ElButton } from 'element-plus';
      ${
        chat
          ? `import 'element-plus/dist/index.css';
      import '/src/shared/styles/style.css';`
          : `
      import 'element-plus/es/components/button/style/css';
      import 'fixture-startup-style';`
      }
      createApp({ render: () => h('div', [
        ...[
          ['default', {}], ['primary', {type: 'primary'}],
          ['disabled', {type: 'primary', disabled: true}],
          ['plain', {type: 'primary', plain: true}],
          ['text', {type: 'primary', text: true}],
          ['link', {type: 'primary', link: true}],
          ['icon', {class: 'noobot-icon-button'}],
          ['pill', {class: 'noobot-pill-option'}],
          ['pill-selected', {class: 'noobot-pill-option', type: 'primary'}],
          ['pill-disabled', {class: 'noobot-pill-option', type: 'primary', disabled: true}],
          ['floating', {class: 'noobot-floating-action-btn noobot-icon-button'}],
          ['soft', {class: 'noobot-flat-soft-btn'}],
          ...['reset', 'resetDisabled', 'resetLoading'].map(id => [id, {
            class: 'noobot-action-btn', type: 'danger', plain: true,
            disabled: id === 'resetDisabled', loading: id === 'resetLoading',
          }]),
        ].map(([id, props]) => h(ElButton, {id, ...props}, () => id)),
        h('div', {class: 'noobot-button-row'}, [
          ...[
            ['flat', 'noobot-flat-icon-btn', {}],
            ['inline', 'noobot-flat-inline-icon-btn', {text: true}],
            ['copy', 'noobot-copy-button', {}],
            ['toolbar', 'noobot-tail-btn noobot-action-btn', {}],
            ['large', 'noobot-tail-btn noobot-icon-button--large', {}],
            ['largeSoft', 'noobot-flat-soft-btn noobot-icon-button--large', {}],
          ].map(([id, variant, props]) => h(ElButton, {
            id, class: 'noobot-icon-button ' + variant, 'aria-label': id, ...props,
          })),
          ...[
            ['accent-icon', 'is-primary', false],
            ['danger-icon', 'danger-text', false],
            ['disabled-icon', 'danger-text', true],
          ].map(([id, tone, disabled]) => h('button', {
            id, type: 'button', 'aria-label': id, disabled,
            class: 'noobot-icon-button noobot-flat-icon-btn ' + tone,
          })),
        ]),
        h('div', {class: 'noobot-button-row'}, [
          h(ElButton, {}, () => 'First'),
          h(ElButton, {id: 'row-second'}, () => 'Second'),
        ]),
        h('a', { id: 'native-link', href: '#fixture' }, 'Keyboard focus'),
      ]) }).mount('#app');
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
      for (const width of [1200, 600]) {
        await page.setViewportSize({ width, height: 800 });
        for (const theme of ["dark", "light"]) {
          const clients = [];
          const baseStyles = [];
          const iconHoverStyles = [];
          for (const client of ["startup", "chat"]) {
            await page.goto(`${server.resolvedUrls.local[0]}__buttons?${client}`);
            await page.waitForSelector("#primary.el-button");
            await page.evaluate(
              (value) => document.documentElement.setAttribute("data-theme", value),
              theme,
            );
            await page.mouse.move(0, 700);
            await page.waitForTimeout(250);
            clients.push(
              await page.evaluate(() => {
                const result = {};
                for (const id of [
                  "default",
                  "primary",
                  "disabled",
                  "plain",
                  "text",
                  "link",
                  "icon",
                  "pill",
                  "pill-selected",
                  "pill-disabled",
                  "floating",
                  "soft",
                  "largeSoft",
                  "reset",
                  "row-second",
                ]) {
                  const style = getComputedStyle(document.getElementById(id));
                  result[id] = {
                    background: style.backgroundColor,
                    color: style.color,
                    radius: style.borderRadius,
                    minHeight: style.minHeight,
                    padding: style.padding,
                    aspectRatio: style.aspectRatio,
                    marginLeft: style.marginLeft,
                  };
                }
                return result;
              }),
            );
            const styles = clients.at(-1);
            assert.equal(styles.default.minHeight, width > 768 ? "30px" : "34px");
            assert.notEqual(
              styles.disabled.background,
              styles.primary.background,
              `${client} disabled state`,
            );
            for (const variant of ["plain", "text", "link"]) {
              assert.notEqual(
                styles[variant].background,
                styles.primary.background,
                `${client} ${variant} state`,
              );
            }
            assert.equal(styles.icon.radius, "50%");
            assert.equal(styles.icon.padding, "0px");
            assert.equal(styles.icon.aspectRatio, "1 / 1");
            assert.equal(styles.pill.minHeight, "28px");
            assert.notEqual(styles.pill.background, styles["pill-selected"].background);
            assert.notEqual(styles["pill-disabled"].background, styles["pill-selected"].background);
            assert.equal(styles.floating.aspectRatio, "1 / 1");
            assert.equal(styles["row-second"].marginLeft, "0px");
            assert.equal(styles.largeSoft.background, styles.soft.background);
            assert.notEqual(styles.reset.color, styles.soft.color);
            for (const id of ["resetDisabled", "resetLoading"]) {
              assert.equal(await page.locator(`#${id}`).isDisabled(), true);
            }
            const iconSizes = {
              flat: 30,
              inline: 34,
              copy: 28,
              toolbar: 32,
              large: 36,
              largeSoft: 36,
            };
            for (const [id, size] of Object.entries(iconSizes)) {
              const box = await page.locator(`#${id}`).boundingBox();
              assert.deepEqual([box.width, box.height], [size, size], `${client} ${id}`);
            }
            const hoverIcons = {};
            for (const id of ["inline", "copy", "accent-icon", "danger-icon", "disabled-icon"]) {
              const control = page.locator(`#${id}`);
              const initial = await control.evaluate((el) => getComputedStyle(el).backgroundColor);
              await control.hover();
              const hovered = await control.evaluate(async (el) => {
                await Promise.all(el.getAnimations().map((animation) => animation.finished));
                const style = getComputedStyle(el);
                return {
                  background: style.backgroundColor,
                  color: style.color,
                  opacity: style.opacity,
                };
              });
              if (id === "disabled-icon") {
                assert.equal(hovered.background, initial);
                assert.ok(Number(hovered.opacity) < 1);
              } else {
                assert.notEqual(hovered.background, initial, `${client} ${id}`);
              }
              hoverIcons[id] = hovered;
            }
            assert.equal(
              new Set(Object.values(hoverIcons).map(({ background }) => background)).size,
              4,
            );
            assert.deepEqual(hoverIcons.copy, hoverIcons.inline, `${client} flat copy hover`);
            iconHoverStyles.push(hoverIcons);
            await page.locator("#primary").hover();
            await page.waitForTimeout(250);
            const hover = await page
              .locator("#primary")
              .evaluate((element) => getComputedStyle(element).backgroundColor);
            assert.notEqual(hover, styles.primary.background, `${client} hover state`);
            await page.keyboard.press("Tab");
            await page.locator("#native-link").focus();
            const baseStyle = await page.locator("#native-link").evaluate((element) => {
              const style = getComputedStyle(element);
              const selection = getComputedStyle(element, "::selection");
              return {
                boxSizing: style.boxSizing,
                tapHighlight: style.webkitTapHighlightColor,
                focusVisible: element.matches(":focus-visible"),
                outlineStyle: style.outlineStyle,
                outlineWidth: style.outlineWidth,
                outlineColor: style.outlineColor,
                outlineOffset: style.outlineOffset,
                selectionBackground: selection.backgroundColor,
                selectionColor: selection.color,
              };
            });
            assert.equal(baseStyle.boxSizing, "border-box");
            assert.equal(baseStyle.tapHighlight, "rgba(0, 0, 0, 0)");
            assert.equal(baseStyle.focusVisible, true);
            assert.equal(baseStyle.outlineStyle, "solid");
            assert.equal(baseStyle.outlineWidth, "2px");
            assert.equal(baseStyle.outlineOffset, "2px");
            for (const id of ["primary", "text", "icon", "copy", "danger-icon"]) {
              const control = page.locator(`#${id}`);
              await control.focus();
              const focus = await control.evaluate((element) => {
                const style = getComputedStyle(element);
                return [
                  element.matches(":focus-visible"),
                  style.outlineStyle,
                  style.outlineWidth,
                  style.outlineColor,
                  style.outlineOffset,
                ];
              });
              assert.deepEqual(focus, [true, "solid", "2px", baseStyle.outlineColor, "2px"], id);
            }
            assert.notEqual(baseStyle.selectionBackground, "rgba(0, 0, 0, 0)");
            baseStyles.push(baseStyle);
            assert.equal(
              await page.locator("body").evaluate((element) => getComputedStyle(element).overflowY),
              client === "chat" ? "hidden" : "visible",
              "client-specific scrolling stays outside the shared base",
            );
          }
          assert.deepEqual(clients[0], clients[1], `${theme} ${width}px shared contract`);
          assert.deepEqual(baseStyles[0], baseStyles[1], `${theme} ${width}px shared base`);
          assert.deepEqual(
            iconHoverStyles[0],
            iconHoverStyles[1],
            `${theme} ${width}px icon states`,
          );
        }
      }
    } finally {
      await browser?.close();
    }
  },
);

test(
  "thinking detail pagination keeps both icon buttons inside the drawer",
  { timeout: 60000 },
  async (t) => {
    const root = fileURLToPath(new URL("../..", import.meta.url));
    const server = await createTestViteServer(t, {
      configFile: false,
      appType: "custom",
      root,
      plugins: [vue()],
      server: { host: "127.0.0.1", port: 0 },
    });
    server.middlewares.use("/__thinking-pagination", async (_req, res) => {
      const html = await server.transformIndexHtml(
        "/__thinking-pagination",
        `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
      <div id="app"></div><script type="module">
      import { createApp, h, ref } from 'vue';
      import { ElButton, ElDrawer, ElTabs, ElTabPane } from 'element-plus';
      import 'element-plus/dist/index.css';
      import '/src/shared/styles/style.css';
      import ThinkingPanelDetails from '/src/modules/chat/components/thinking/ThinkingPanelDetails.vue';
      import SideDrawer from '@noobot/client-shared/ui/side-drawer';
      import { activateRuntimeParams, createDefaultRuntimeParamsDocument } from '@noobot/shared/runtime-params';
      import { translateMessageKey } from '/src/shared/i18n/messageCatalog.js';
      activateRuntimeParams(createDefaultRuntimeParamsDocument());
      const translate = (key, values) => translateMessageKey('en-US', key, values);
      const noop = () => {};
      const app = createApp({ setup() {
        const lastPage = ref(false);
        return () => h(SideDrawer, { modelValue: true }, () =>
          h(ThinkingPanelDetails, {
            messageItem: {}, translate, getTreePrefix: noop, getDetailKey: noop,
            isExpanded: () => false, toggleExpanded: noop,
            page: lastPage.value
              ? { after: 999999999, count: 1, messageCount: 1000000000, nextCursor: null }
              : { after: 999999998, count: 1, messageCount: 1000000000, nextCursor: {} },
            onNextPage: () => { lastPage.value = true; },
            onRestartPages: () => { lastPage.value = false; },
          }),
        );
      } });
      app.component('ElButton', ElButton).component('ElTabs', ElTabs).component('ElTabPane', ElTabPane).component('ElDrawer', ElDrawer);
      app.mount('#app');
      </script>`,
      );
      res.setHeader("Content-Type", "text/html");
      res.end(html);
    });
    let browser;
    try {
      await server.listen();
      browser = await chromium.launch();
      const page = await browser.newPage({ isMobile: true, hasTouch: true });
      for (const width of [320, 390, 1200]) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`${server.resolvedUrls.local[0]}__thinking-pagination`);
        const refresh = page.getByRole("button", { name: "Refresh", exact: true });
        const nextPage = page.getByRole("button", { name: "Next page", exact: true });
        const drawerBody = page.locator(".el-drawer__body");
        await nextPage.click({ trial: true });
        const bounds = await drawerBody.boundingBox();
        for (const button of [refresh, nextPage]) {
          assert.equal(await button.textContent(), "");
          assert.equal(await button.locator("svg").count(), 1);
          const box = await button.boundingBox();
          assert.ok(box.x >= bounds.x && box.x + box.width <= bounds.x + bounds.width);
          assert.ok(box.x >= 0 && box.x + box.width <= width);
        }
        await nextPage.click();
        assert.ok(await nextPage.isDisabled());
        await refresh.click();
        assert.ok(await nextPage.isEnabled());
      }
    } finally {
      await browser?.close();
    }
  },
);

test(
  "shared retry controls wrap long labels and errors in narrow panels",
  { timeout: 60000 },
  async (t) => {
    const root = fileURLToPath(new URL("../..", import.meta.url));
    const server = await createTestViteServer(t, {
      configFile: false,
      appType: "custom",
      root,
      plugins: [vue()],
      server: { host: "127.0.0.1", port: 0 },
    });
    server.middlewares.use("/__retry-controls", async (_req, res) => {
      const html = await server.transformIndexHtml(
        "/__retry-controls",
        `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
      <div id="app"></div><script type="module">
      import { createApp, h, ref } from 'vue';
      import { ElButton, ElIcon } from 'element-plus';
      import 'element-plus/dist/index.css';
      import '/src/shared/styles/style.css';
      import BaseMessageErrorAlert from '/src/shared/ui/BaseMessageErrorAlert.vue';
      const app = createApp({ setup() {
        const loading = ref(false);
        return () => h('section', { id: 'panel', style: 'display:grid;justify-items:start;max-width:100%;width:240px;min-width:0' }, [
          h(BaseMessageErrorAlert, { error: 'ReadFailed/'.repeat(60) }),
          h(ElButton, {
            class: 'noobot-action-btn noobot-flat-soft-btn noobot-wrap-button',
            loading: loading.value,
            onClick: () => { loading.value = true; },
          }, () => 'RetryLoadingPreviousMessages'.repeat(8)),
        ]);
      } });
      app.component('ElIcon', ElIcon).mount('#app');
      </script>`,
      );
      res.setHeader("Content-Type", "text/html");
      res.end(html);
    });
    let browser;
    try {
      await server.listen();
      browser = await chromium.launch();
      const page = await browser.newPage();
      for (const width of [320, 390, 1200]) {
        await page.setViewportSize({ width, height: 800 });
        for (const theme of ["dark", "light"]) {
          await page.goto(`${server.resolvedUrls.local[0]}__retry-controls`);
          await page.locator("#panel .el-button").waitFor();
          await page.evaluate(
            (value) => document.documentElement.setAttribute("data-theme", value),
            theme,
          );
          for (const selector of [
            "[role=alert]",
            ".base-message-error-text",
            ".el-button",
            ".el-button > span",
          ]) {
            const metrics = await page.locator(selector).evaluate((element) => ({
              width: element.clientWidth,
              scrollWidth: element.scrollWidth,
              right: element.getBoundingClientRect().right,
            }));
            assert.ok(
              metrics.scrollWidth <= metrics.width + 1,
              `${selector} wraps at ${width}px (${theme})`,
            );
            assert.ok(metrics.right <= width, `${selector} stays within viewport`);
          }
          await page.locator(".el-button").focus();
          await page.keyboard.press("Enter");
          assert.equal(await page.locator(".el-button.is-loading").count(), 1);
        }
      }
    } finally {
      await browser?.close();
    }
  },
);
