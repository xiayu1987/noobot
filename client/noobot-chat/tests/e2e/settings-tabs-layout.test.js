/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { createTestViteServer } from "./helpers/vite-server.js";

const fixture = `<!doctype html>
<meta name="viewport" content="width=device-width, initial-scale=1">
<div id="app"></div>
<script type="module">
  import { createApp, h } from 'vue';
  import ElementPlus from 'element-plus';
  import 'element-plus/dist/index.css';
  import '/src/shared/styles/style.css';
  import SideDrawer from '@noobot/client-shared/ui/side-drawer';
  import UserSettingsPanel from '/src/modules/settings/panels/UserSettingsPanel.vue';
  import WorkspacePanel from '/src/modules/settings/panels/WorkspacePanel.vue';
  import { useLocale } from '/src/shared/i18n/useLocale.js';
  useLocale().setLocale('en-US');
  const workspace = new URLSearchParams(location.search).has('workspace');
  const users = Array.from({ length: 30 }, (_, index) => ({ userId: 'test-user-' + index }));
  const fetcher = async (url) => {
    if (url === '/api/internal/admin/users') return Response.json({ ok: true, users });
    if (url === '/api/internal/admin/template/tree') return Response.json({ ok: true, tree: [] });
    if (url === '/api/internal/workspace/test-user/tree') return Response.json({
      ok: true,
      tree: [{ path: 'test.txt', label: 'test.txt', type: 'file' }],
    });
    if (url === '/api/internal/admin/workspace-all/tree') return Response.json({
      ok: true,
      tree: [{ path: 'all.txt', label: 'all.txt', type: 'file' }],
    });
    if (url === '/api/internal/config-params/catalog?scope=user') return Response.json({
      ok: true,
      catalog: [],
    });
    throw new Error('Unexpected settings request: ' + url);
  };
  createApp({ render: () => h(SideDrawer, { modelValue: true, title: 'User settings' }, {
    default: () => h(workspace ? WorkspacePanel : UserSettingsPanel, {
      fetcher, active: true, connected: true, userId: 'test-user', isSuperAdmin: true,
    }),
  }) }).use(ElementPlus).mount('#app');
</script>`;

const scrollRange = (node) => node.scrollHeight - node.clientHeight;

async function openSettingsDrawer(t, options, query = "") {
  const server = await createTestViteServer(t, {
    root: fileURLToPath(new URL("../..", import.meta.url)),
    appType: "custom",
    server: { host: "127.0.0.1", port: 0 },
  });
  server.middlewares.use("/__settings-tabs", async (_req, res) => {
    res.setHeader("Content-Type", "text/html");
    res.end(await server.transformIndexHtml("/__settings-tabs", fixture));
  });
  await server.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage(options);
  await page.goto(new URL(`__settings-tabs${query}`, server.resolvedUrls.local[0]).href);
  return page;
}

test("settings tabs fill the drawer on desktop and flow with it on mobile", async (t) => {
  const page = await openSettingsDrawer(t, { viewport: { width: 1280, height: 560 } });
  const drawer = page.getByRole("dialog");
  const body = drawer.locator(".el-drawer__body");
  const tab = drawer.getByRole("tab", { name: "User Management" });
  const pane = drawer.getByRole("tabpanel");
  const rows = pane.locator(".user-row");
  const list = pane.locator(".tree-scroll .el-scrollbar__wrap");
  const lastUser = rows.last().getByPlaceholder("userId");
  await expect(rows).toHaveCount(30);
  await expect.poll(() => list.evaluate(scrollRange)).toBeGreaterThan(100);
  await expect.poll(() => body.evaluate(scrollRange)).toBeLessThanOrEqual(1);
  await expect.poll(() => pane.evaluate(scrollRange)).toBeLessThanOrEqual(1);
  for (const height of [560, 820]) {
    await page.setViewportSize({ width: 1280, height });
    await expect
      .poll(() =>
        pane.evaluate((node) => {
          const body = node.closest(".el-drawer__body");
          const bottomInset = parseFloat(getComputedStyle(body).paddingBottom);
          return (
            node.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom + bottomInset
          );
        }),
      )
      .toBeCloseTo(0, 0);
  }
  await lastUser.scrollIntoViewIfNeeded();
  await expect(lastUser).toBeInViewport();
  await expect(tab).toBeInViewport();

  await page.setViewportSize({ width: 390, height: 560 });
  await expect.poll(() => body.evaluate(scrollRange)).toBeGreaterThan(100);
  await expect.poll(() => list.evaluate(scrollRange)).toBeLessThanOrEqual(1);
  await lastUser.scrollIntoViewIfNeeded();
  await expect(lastUser).toBeInViewport();
  const templateTab = drawer.getByRole("tab", { name: "Default User Settings" });
  await templateTab.click();
  await expect(templateTab).toHaveAttribute("aria-selected", "true");
  await expect(rows).toHaveCount(0);
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(rows).toHaveCount(30);
});

test("settings inputs and JSON editors retain the shared keyboard focus ring", async (t) => {
  const page = await openSettingsDrawer(t, { viewport: { width: 1280, height: 820 } });
  const drawer = page.getByRole("dialog");
  const userInput = drawer.getByPlaceholder("userId").first();
  const jsonEditor = drawer.locator("textarea:visible");

  for (const [width, theme] of [
    [1280, "light"],
    [390, "dark"],
  ]) {
    await page.setViewportSize({ width, height: 820 });
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    const focusRing = await drawer.evaluate((node) => {
      const probe = document.createElement("span");
      probe.style.boxShadow = "var(--noobot-focus-ring)";
      node.append(probe);
      const shadow = getComputedStyle(probe).boxShadow;
      probe.remove();
      return shadow;
    });
    expect(focusRing).not.toBe("none");

    for (const [field, surface] of [
      [userInput, drawer.locator(".user-row .el-input__wrapper").first()],
      [jsonEditor, jsonEditor],
    ]) {
      await field.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      await expect(field).toBeFocused();
      await expect(surface).toHaveCSS("box-shadow", focusRing);
    }
  }
});

test("mobile workspace accordion keeps the focus ring within its own header", async (t) => {
  const page = await openSettingsDrawer(
    t,
    { viewport: { width: 390, height: 560 }, isMobile: true, hasTouch: true },
    "?workspace",
  );
  const drawer = page.getByRole("dialog");
  const first = drawer.getByRole("button", { name: "Directory", exact: true });
  const second = drawer.getByRole("button", { name: "All User Workspaces", exact: true });
  await expect(drawer.getByText("test.txt", { exact: true })).toBeVisible();
  await first.tap();
  await expect(first).toHaveAttribute("aria-expanded", "false");
  await expect(drawer.getByText("test.txt", { exact: true })).toBeHidden();

  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  await expect(first).toBeFocused();
  await expect(first).toHaveCSS("outline-style", "solid");
  await expect
    .poll(() =>
      first.evaluate((node) => {
        const { outlineWidth, outlineOffset } = getComputedStyle(node);
        return parseFloat(outlineWidth) + parseFloat(outlineOffset);
      }),
    )
    .toBeLessThanOrEqual(0);
  const firstBox = await first.boundingBox();
  const secondBox = await second.boundingBox();
  expect(secondBox.y).toBeGreaterThanOrEqual(firstBox.y + firstBox.height);

  await page.keyboard.press("Enter");
  await expect(first).toHaveAttribute("aria-expanded", "true");
  await expect(drawer.getByText("test.txt", { exact: true })).toBeVisible();
  const directory = drawer.getByRole("region", { name: "Directory", exact: true });
  await expect
    .poll(async () => {
      const directoryBox = await directory.boundingBox();
      const nextHeaderBox = await second.boundingBox();
      return nextHeaderBox.y - (directoryBox.y + directoryBox.height);
    })
    .toBeGreaterThanOrEqual(0);
});

test("mobile workspace preserves the resource panel's rounded bottom border when switching sections", async (t) => {
  const page = await openSettingsDrawer(
    t,
    { viewport: { width: 390, height: 560 }, isMobile: true, hasTouch: true },
    "?workspace",
  );
  const drawer = page.getByRole("dialog");
  const first = drawer.getByRole("button", { name: "Directory", exact: true });
  const second = drawer.getByRole("button", { name: "All User Workspaces", exact: true });
  const userParams = drawer.getByRole("button", { name: "User Params", exact: true });
  const resources = drawer.locator(".workspace-tree");
  await expect(drawer.getByText("test.txt", { exact: true })).toBeVisible();
  for (const [header, content] of [
    [userParams, "No config params"],
    [first, "test.txt"],
    [userParams, "No config params"],
    [second, "all.txt"],
  ]) {
    await header.tap();
    await expect(header).toHaveAttribute("aria-expanded", "true");
    const sectionName = await header.innerText();
    await expect(
      drawer
        .getByRole("region", { name: sectionName, exact: true })
        .getByText(content, { exact: true }),
    ).toBeVisible();
    await expect
      .poll(() =>
        resources.evaluate((panel) => {
          const lastItem = panel.querySelector(".resource-collapse-item:last-child");
          const borderWidth = parseFloat(getComputedStyle(panel).borderBottomWidth);
          const borderTop = panel.getBoundingClientRect().bottom - borderWidth;
          return borderTop - lastItem.getBoundingClientRect().bottom;
        }),
      )
      .toBeGreaterThanOrEqual(0);
    const screenshot = await resources.screenshot({ animations: "disabled", scale: "css" });
    const corners = await page.evaluate(async (png) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      const pixel = (x) => Array.from(context.getImageData(x, image.height - 2, 1, 1).data);
      return {
        leftOutsideArc: pixel(2),
        rightOutsideArc: pixel(image.width - 3),
        leftBackground: pixel(0),
        rightBackground: pixel(image.width - 1),
      };
    }, screenshot.toString("base64"));
    expect(corners.leftOutsideArc, `${sectionName}: bottom-left corner`).toEqual(
      corners.leftBackground,
    );
    expect(corners.rightOutsideArc, `${sectionName}: bottom-right corner`).toEqual(
      corners.rightBackground,
    );
  }
});
