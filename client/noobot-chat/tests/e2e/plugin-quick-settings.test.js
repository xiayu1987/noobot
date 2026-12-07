/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import vue from "@vitejs/plugin-vue";
import { readRegisteredPluginQuickSettings } from "@noobot/plugin-runtime";
import { createTestViteServer } from "./helpers/vite-server.js";

const param = "plugin:harness:analysisTurns";
const fixture = () => `<!doctype html><div id="app"></div><script type="module">
  import { createApp, h, provide, ref } from 'vue';
  import ElementPlus from 'element-plus';
  import 'element-plus/dist/index.css';
  import { AGENT_COMMAND, ROOT_PARENT_SESSION_ID } from '@noobot/agent-transport-protocol';
  import ComposerMoreOptions from '/src/modules/composer/components/ComposerMoreOptions.vue';
  import { COMPOSER_QUICK_SETTINGS, useComposerQuickSettings } from '/src/modules/composer/model/pluginQuickSettings.js';
  import { loadPluginPreferences, persistPluginQuickSettings } from '/src/app/storage/uiPreferencesStorage.js';
  import { buildChatPayload } from '/src/modules/chat/runtime/engine/payload.js';
  import { registerExternalFrontendPlugins } from '/src/plugins/auto-register.js';
  await registerExternalFrontendPlugins();
  const scenario = ref('programming');
  const selectedPlugins = ref(['harness']);
  const settings = useComposerQuickSettings({
    catalog: ref(${JSON.stringify(readRegisteredPluginQuickSettings())}), scenario, selectedPlugins,
    load: () => loadPluginPreferences().quickSettings ?? {}, persist: persistPluginQuickSettings,
  });
  const more = ref(false);
  const commands = ref([]);
  function send() {
    const command = buildChatPayload({
      request: { commandType: AGENT_COMMAND.SEND, turnScopeId: 'turn-' + commands.value.length,
        messageText: 'Continue', userMessageId: 'user', presentationMessageId: 'assistant' },
      activeSession: ref({ sessionId: 'session', parentSessionId: ROOT_PARENT_SESSION_ID }),
      attachments: [], expectedAggregateVersion: 0, requestedTextStreaming: true,
      allowUserInteraction: ref(true), safeConfirm: ref(true), safeConfirmLevel: ref('low'),
      sanitizeOutput: ref(true), frontendThresholdsEnabled: ref(true), botScenario: scenario,
      selectedModel: ref(''), memoryModel: ref(''), locale: ref('en-US'),
      pluginModelConfig: ref(null), summaryPolicy: ref(null),
      selectedPlugins, pluginQuickSettings: settings.selection,
    });
    commands.value = [...commands.value, command];
  }
  createApp({ setup() {
    provide(COMPOSER_QUICK_SETTINGS, settings);
    return () => [h('button', { onClick: () => { more.value = !more.value; } }, 'More'),
      more.value && h(ComposerMoreOptions, {
        botScenario: scenario.value, streamOutput: true,
        selectedPluginKeySet: new Set(selectedPlugins.value),
        normalizedScenarioOptions: [{ key: 'programming' }, { key: 'text' }, { key: 'custom' }],
        resolveScenarioLabel: (item) => item.key,
        onSelectScenario: (next) => { scenario.value = next; },
      }),
      h('button', { onClick: send }, 'Send'),
      h('output', JSON.stringify(commands.value))];
  } }).use(ElementPlus).mount('#app');
</script>`;

async function serveComposer(t) {
  const url = "/__plugin-quick-settings";
  const server = await createTestViteServer(t, {
    configFile: false,
    appType: "custom",
    root: fileURLToPath(new URL("../..", import.meta.url)),
    plugins: [vue()],
    resolve: { dedupe: ["vue"] },
    server: {
      host: "127.0.0.1",
      port: 0,
      fs: { allow: [fileURLToPath(new URL("../../../..", import.meta.url))] },
    },
  });
  server.middlewares.use(url, async (_request, response) => {
    response.setHeader("Content-Type", "text/html");
    response.end(await server.transformIndexHtml(url, fixture()));
  });
  await server.listen();
  return new URL(url, server.resolvedUrls.local[0]).href;
}

test(
  "Guidance has the only analysis intensity slider and applies it to the next command only",
  { timeout: 60000 },
  async (t) => {
    const url = await serveComposer(t);
    const browser = await chromium.launch();
    t.after(() => browser.close());
    const page = await browser.newPage();
    const more = page.getByRole("button", { name: "More", exact: true });
    const send = page.getByRole("button", { name: "Send", exact: true });
    const control = `[data-quick-setting="${param}"]`;
    const guidance = page.locator('[data-harness-step="guidance"]');
    const slider = guidance.locator(control).getByRole("slider");
    const commands = async () => JSON.parse(await page.locator("output").textContent());
    const selection = (command) => command.preferences.pluginQuickSettings;

    await page.goto(url);
    await more.click();
    await expect(page.locator(control)).toHaveCount(1);
    await expect(slider).toHaveAttribute("aria-valuenow", "10");
    const [sliderBox, modelBox] = await Promise.all([
      slider.boundingBox(),
      guidance.locator(".model-picker-trigger").boundingBox(),
    ]);
    assert.ok(sliderBox && modelBox && sliderBox.y < modelBox.y);
    await slider.press("ArrowLeft");
    await send.click();
    await expect(slider).toHaveAttribute("aria-valuenow", "9");
    await slider.press("Home");
    await slider.press("ArrowRight");
    await slider.press("ArrowRight");
    await expect(slider).toHaveAttribute("aria-valuenow", "3");
    await send.click();
    assert.deepEqual((await commands()).map(selection), [{ [param]: 2 }, { [param]: 8 }]);

    await page.locator('[data-scenario-key="text"]').click();
    await expect(slider).toHaveAttribute("aria-valuenow", "10");
    await send.click();
    assert.equal(selection((await commands())[2]), undefined);
    await page.locator('[data-scenario-key="custom"]').click();
    await expect(slider).toHaveAttribute("aria-valuenow", "10");
    await slider.press("ArrowLeft");
    await send.click();
    assert.deepEqual(selection((await commands())[3]), { [param]: 2 });
    await page.reload();
    await more.click();
    await expect(slider).toHaveAttribute("aria-valuenow", "3");

    await page.evaluate(() => {
      Storage.prototype.setItem = () => {
        throw new DOMException("Blocked", "QuotaExceededError");
      };
    });
    await slider.press("ArrowRight");
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(slider).toHaveAttribute("aria-valuenow", "3");
    await send.click();
    assert.deepEqual(selection((await commands())[0]), { [param]: 8 });
  },
);
