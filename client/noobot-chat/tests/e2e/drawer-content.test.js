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
  "report and more actions share drawer layout without mobile overflow",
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
    server.middlewares.use("/__drawer_content", async (_req, res) => {
      res.setHeader("Content-Type", "text/html");
      res.end(
        await server.transformIndexHtml(
          "/__drawer_content",
          `<!doctype html>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <div id="app"></div><script type="module">
      import { createApp, h, ref } from 'vue';
      import { createPinia } from 'pinia';
      import ElementPlus from 'element-plus';
      import 'element-plus/dist/index.css';
      import '/src/shared/styles/style.css';
      import Report from '/src/modules/chat/components/thinking/ExecutionReportDrawer.vue';
      import Composer from '/src/modules/composer/components/ChatComposer.vue';
      import SettingsWorkspacePanel from '/src/modules/settings/components/SettingsWorkspacePanel.vue';
      import SettingsPanelHeader from '/src/modules/settings/components/SettingsPanelHeader.vue';
      import { registerExternalFrontendPlugins } from '/src/plugins/auto-register.js';
      import { useLocale } from '/src/shared/i18n/useLocale.js';
      import { createExecutionModelMeasurements } from '@noobot/session-protocol/execution-report';
      import { activateRuntimeParams, createDefaultRuntimeParamsDocument } from 'fixture-runtime-params';
      activateRuntimeParams(createDefaultRuntimeParamsDocument());
      const { translate, setLocale } = useLocale();
      window.registerPlugins = registerExternalFrontendPlugins;
      const selectedPlugins = ref([]);
      const pluginModelConfig = ref({});
      window.pluginConfig = () => pluginModelConfig.value;
      const longName = 'long_provider_model_or_connector_name_'.repeat(5);
      const report = {
        status: 'completed', durationMs: 9000,
        summary: { toolCallCount: 2, errorCount: 0, metrics: {
          model: { llmCalls: 1, models: { [longName]: 1 }, measurements: createExecutionModelMeasurements() },
          phases: { contextBuildMs: 100 }, hooks: { totalDurationMs: 0 },
          tools: { riskLevels: { low: 2 }, toolStats: { execute_native_script: {
            calls: 2, failures: 0, timedCount: 2, totalDurationMs: 7000, maxDurationMs: 5000,
          } }, slowestToolCalls: [{ toolCallId: 'a', tool: 'execute_native_script', subject: longName,
            durationMs: 5000, persistDurationMs: 800, success: true }] },
        } },
      };
      window.mountDrawer = (kind, locale, theme) => {
        window.drawerApp?.unmount();
        setLocale(locale);
        document.documentElement.dataset.theme = theme;
        selectedPlugins.value = [];
        pluginModelConfig.value = {};
        const drawerVisible = ref(true);
        const updateDrawerVisible = (visible) => { drawerVisible.value = visible; };
        window.drawerApp = createApp({ render: () => h('div', [
          h('div', { id: 'settings-baseline', style: 'display: none' }, [
            h(SettingsWorkspacePanel, {}, { default: () => h(SettingsPanelHeader, { title: 'Settings' }) }),
          ]), kind === 'report'
          ? h(Report, { visible: drawerVisible.value, 'onUpdate:visible': updateDrawerVisible,
              messageItem: { sessionId: 's', dialogProcessId: 'd' },
              translate, fetchExecutionReport: async () => report })
          : h(Composer, { morePanelVisible: drawerVisible.value,
            'onUpdate:morePanelVisible': updateDrawerVisible, connectorPanelState: {
              connectors: [{ connectorId: 'c', name: longName, status: 'connected', type: 'test', subType: longName }],
              selectedConnectorIds: ['c'],
            }, selectedModel: longName,
            modelOptions: [{ alias: 'test-model', model: 'test-model', supplier: 'test' }],
            selectedPlugins: selectedPlugins.value,
            'onUpdate:selectedPlugins': (value) => selectedPlugins.value = value,
            pluginModelConfig: pluginModelConfig.value,
            'onUpdate:pluginModelConfig': (value) => pluginModelConfig.value = value,
            scenarioOptions: [{ key: 'programming', name: longName }],
            availablePlugins: ['harness', 'workflow', longName].map(key => ({ key, enabled: true })),
          }) ]) });
        window.drawerApp.use(createPinia()).use(ElementPlus).mount('#app');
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
    const base = `http://127.0.0.1:${server.httpServer.address().port}`;
    for (const width of [1440, 900, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      for (const locale of ["zh-CN", "en-US"]) {
        for (const theme of ["dark", "light"]) {
          const styles = [];
          for (const kind of ["report", "more"]) {
            await page.goto(`${base}/__drawer_content`);
            await page.waitForFunction(() => typeof window.mountDrawer === "function");
            await page.evaluate(
              ([kind, locale, theme]) => window.mountDrawer(kind, locale, theme),
              [kind, locale, theme],
            );
            const drawer = page.locator(".el-drawer:visible").last();
            const content = drawer.locator(".noobot-side-drawer__content");
            await content.waitFor({ timeout: 5000 }).catch((error) => {
              throw new Error(`${kind} ${width}px: ${errors.join("; ")}; ${error.message}`);
            });
            const section = content.locator(".noobot-side-drawer__section").first();
            await section.waitFor();
            if (kind === "more") {
              await content
                .locator(".plugin-option-button")
                .filter({ hasText: /^harness$/ })
                .click();
              await page.evaluate(() => window.registerPlugins());
              await content.locator(".plugin-model-card").waitFor();
              await content
                .locator(".plugin-option-button")
                .filter({ hasText: /^workflow$/ })
                .click();
              await page.waitForFunction(
                () => document.querySelectorAll(".plugin-model-card").length === 2,
              );
              const trigger = content.locator(".workflow-model-field .model-picker-trigger");
              await trigger.click();
              const picker = page.locator(".model-picker-drawer:visible");
              await picker
                .locator(".model-picker-option")
                .filter({ hasText: "test-model" })
                .click();
              await page.waitForFunction(
                () => window.pluginConfig().workflow?.semanticModel === "test-model",
              );
              await picker.waitFor({ state: "hidden" });
            }
            await page.mouse.move(0, 0);
            await content.evaluate(async (node) => {
              await Promise.all(
                node
                  .getAnimations({ subtree: true })
                  .filter((animation) => animation.effect.getTiming().iterations !== Infinity)
                  .map((animation) => animation.finished.catch(() => {})),
              );
            });
            const result = await content.evaluate((node) => {
              const section = node.querySelector(".noobot-side-drawer__section");
              const style = getComputedStyle(node);
              const card = getComputedStyle(section);
              const body = node.closest(".el-drawer__body");
              const bounds = body.getBoundingClientRect();
              const signature = (el, properties) => {
                const computed = getComputedStyle(el);
                return properties.map((key) => computed[key]);
              };
              const panelProperties = ["borderRadius", "borderColor", "backgroundColor"];
              const headProperties = [
                "padding",
                "minHeight",
                "borderBottomColor",
                "borderBottomWidth",
              ];
              const titleProperties = ["fontSize", "fontWeight", "color", "letterSpacing"];
              const baseline = document.querySelector("#settings-baseline");
              const settingsDifferences = [];
              for (const panel of node.querySelectorAll(".noobot-side-drawer__section")) {
                for (const [selector, properties] of [
                  [".noobot-workspace-panel", panelProperties],
                  [".noobot-workspace-head", headProperties],
                  [".noobot-workspace-title", titleProperties],
                ]) {
                  const element = panel.matches(selector) ? panel : panel.querySelector(selector);
                  if (!element) continue;
                  const actual = signature(element, properties);
                  const expected = signature(baseline.querySelector(selector), properties);
                  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
                    settingsDifferences.push({
                      panel: panel.className,
                      selector,
                      properties,
                      actual,
                      expected,
                    });
                  }
                }
              }
              const overflow = [...node.querySelectorAll("*")]
                .filter((el) => {
                  const rect = el.getBoundingClientRect();
                  return (
                    rect.width && (rect.right > bounds.right + 1 || rect.left < bounds.left - 1)
                  );
                })
                .map((el) => el.className);
              return {
                padding: style.padding,
                gap: style.gap,
                radius: card.borderRadius,
                border: card.borderColor,
                background: card.backgroundColor,
                settingsDifferences,
                overflow,
                bodyOverflow: body.scrollWidth > body.clientWidth + 1,
                pageOverflow: document.documentElement.scrollWidth > innerWidth,
              };
            });
            const context = `${kind} ${width}px ${locale} ${theme}`;
            assert.deepEqual(result.overflow, [], context);
            assert.equal(result.bodyOverflow, false, context);
            assert.equal(result.pageOverflow, false, context);
            assert.deepEqual(result.settingsDifferences, [], `settings panel contract: ${context}`);
            const { overflow, bodyOverflow, pageOverflow, ...sharedStyle } = result;
            styles.push(sharedStyle);
            if (width <= 768) {
              const box = await drawer.boundingBox();
              assert.ok(Math.abs(box.width - width) < 1, context);
            }
            await drawer.locator(".el-drawer__body").evaluate((node) => {
              node.scrollTop = node.scrollHeight;
            });
            await drawer.locator(".el-drawer__close-btn").click();
            await drawer.waitFor({ state: "hidden" });
          }
          assert.deepEqual(styles[0], styles[1], `shared styles at ${width}px ${locale} ${theme}`);
        }
      }
    }
    await page.evaluate(() => window.mountDrawer("report", "en-US", "dark"));
    const reportDrawer = page.locator(".execution-report-drawer");
    for (const width of [769, 768, 769]) {
      await page.setViewportSize({ width, height: 800 });
      await expect
        .poll(async () => (await reportDrawer.boundingBox())?.width)
        .toBeCloseTo(width === 768 ? width : width * 0.72, 1);
    }
    assert.deepEqual(errors, []);
  },
);
