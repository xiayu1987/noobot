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

test("modal layout and panel state share a responsive boundary and preserve actions", async (t) => {
  const server = await createTestViteServer(t, {
    configFile: false,
    appType: "custom",
    root: fileURLToPath(new URL("../..", import.meta.url)),
    plugins: [vue()],
    server: { host: "127.0.0.1", port: 0 },
  });
  server.middlewares.use("/__modal_dialog", async (_req, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end(
      await server.transformIndexHtml(
        "/__modal_dialog",
        `<!doctype html>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <div id="app"></div><script type="module">
      import { createApp, h, ref } from 'vue';
      import ElementPlus from 'element-plus';
      import 'element-plus/dist/index.css';
      import '/src/shared/styles/style.css';
      import Camera from '/src/modules/composer/components/ComposerCameraDialog.vue';
      import Reset from '/src/modules/settings/components/WorkspaceResetDialog.vue';
      import { useLocale } from '/src/shared/i18n/useLocale.js';
      import { usePanelState } from '/src/shared/composables/usePanelState.js';
      const { translate, setLocale } = useLocale();
      setLocale('en-US');
      const open = ref(false);
      const kind = ref('camera');
      const sections = ref([]);
      const events = [];
      window.modal = {
        events, sections: () => sections.value, open: () => open.value,
        show(name) { kind.value = name; open.value = true; },
      };
      const updateOpen = value => { open.value = value; };
      createApp({ setup() {
        const { isMobile } = usePanelState();
        window.modal.isMobile = () => isMobile.value;
        return () => kind.value === 'camera'
        ? h(Camera, { modelValue: open.value, 'onUpdate:modelValue': updateOpen,
            onCapturePhotoFromCamera: () => events.push('capture'),
            onStopCameraPreview: () => events.push('stop') })
        : h(Reset, { visible: open.value, 'onUpdate:visible': updateOpen, title: 'Reset workspace',
            sections: sections.value, 'onUpdate:sections': value => { sections.value = value; },
            sectionOptions: [{ value: 'settings', label: 'Settings' }], translate,
            onConfirm: () => events.push('confirm') })
      } }).use(ElementPlus).mount('#app');
      </script>`,
      ),
    );
  });
  const browser = await chromium.launch();
  t.after(() => browser.close());
  await server.listen();
  const page = await browser.newPage({ viewport: { width: 769, height: 800 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/__modal_dialog`);
  await page.waitForFunction(() => Boolean(window.modal));

  const dialog = page.getByRole("dialog").locator(".noobot-modal-dialog");
  const stylesByKind = [];
  for (const [kind, desktopWidth] of [
    ["camera", 520],
    ["reset", 420],
  ]) {
    await page.evaluate((name) => window.modal.show(name), kind);
    await expect(dialog).toBeVisible();
    assert.equal(
      await dialog.evaluate((node) => Boolean(node.closest("body > .el-overlay"))),
      true,
    );
    for (const width of [769, 768, 320, 769]) {
      await page.setViewportSize({ width, height: 800 });
      const mobile = width <= 768;
      await expect.poll(() => page.evaluate(() => window.modal.isMobile())).toBe(mobile);
      await expect
        .poll(async () => (await dialog.boundingBox())?.width)
        .toBeCloseTo(mobile ? width - 16 : desktopWidth, 1);
      assert.equal(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth), true);
    }
    const themeStyles = [];
    for (const theme of ["light", "dark"]) {
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      themeStyles.push(
        await dialog.evaluate((node) => ({
          panel: getComputedStyle(node).backgroundColor,
          header: getComputedStyle(node.querySelector(".el-dialog__header")).backgroundColor,
          title: getComputedStyle(node.querySelector(".el-dialog__title")).color,
          footerDivider: getComputedStyle(node.querySelector(".el-dialog__footer")).borderTopColor,
        })),
      );
    }
    assert.notEqual(themeStyles[0].panel, themeStyles[1].panel);
    stylesByKind.push(themeStyles);

    const actions = dialog.locator(".el-dialog__footer").getByRole("button");
    if (kind === "reset") {
      await dialog
        .locator("label")
        .filter({ hasText: /^Settings$/ })
        .click();
      await expect.poll(() => page.evaluate(() => window.modal.sections())).toEqual(["settings"]);
    }
    await actions.last().click();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect.poll(() => page.evaluate(() => window.modal.open())).toBe(false);
  }
  assert.deepEqual(stylesByKind[0], stylesByKind[1]);
  assert.deepEqual(await page.evaluate(() => window.modal.events), ["capture", "stop", "confirm"]);
  assert.deepEqual(errors, []);
});
