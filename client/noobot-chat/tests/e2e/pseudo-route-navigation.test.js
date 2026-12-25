/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import vue from "@vitejs/plugin-vue";
import { chromium } from "@playwright/test";
import { createTestViteServer } from "./helpers/vite-server.js";

test(
  "pseudo routes keep drawer history and retained view state consistent",
  { timeout: 60000 },
  async (t) => {
    const server = await createTestViteServer(t, {
      configFile: false,
      appType: "custom",
      root: fileURLToPath(new URL("../..", import.meta.url)),
      plugins: [vue()],
      server: { host: "127.0.0.1", port: 0 },
    });
    server.middlewares.use("/__navigation", async (_req, res) => {
      res.setHeader("Content-Type", "text/html");
      res.end(
        await server.transformIndexHtml(
          "/__navigation",
          `<!doctype html>
      <div id="app"></div><script type="module">
      import { createApp, h, ref, computed, onMounted, onBeforeUnmount } from 'vue';
      import ElementPlus from 'element-plus';
      import 'element-plus/dist/index.css';
      import '/src/shared/styles/style.css';
      import Drawers from '/src/app/shell/AppShellDrawers.vue';
      import SideDrawer from '@noobot/client-shared/ui/side-drawer';
      import { usePanelState } from '/src/shared/composables/usePanelState.js';
      import { useAppShellPseudoRoute } from '/src/app/composables/useAppShellPseudoRoute.js';
      import { useAppShellPanelActions } from '/src/app/composables/useAppShellPanelActions.js';
      import { useOverlayHistory } from '/src/shared/composables/useOverlayHistory.js';
      const Content = { setup() {
        const draft = ref('');
        return () => h('div', {}, [h('input', { value: draft.value, 'data-testid': 'draft',
          onInput: event => draft.value = event.target.value }), h('div', { style: 'height:2400px' }, 'content')]);
      } };
      createApp({ setup() {
        const panels = usePanelState();
        const activeSessionId = ref('s1');
        const activeSession = ref({ sessionId: 's1', loaded: true });
        const routedTurnScopeId = ref('');
        const mobileChatNavigatorVisible = ref(false);
        const overlay = ref(false);
        useOverlayHistory(overlay, () => overlay.value = false);
        const noop = () => {};
        let finish;
        let selection = 0;
        const route = useAppShellPseudoRoute({ ...panels, activeSessionId, activeSession,
          routedTurnScopeId, applyRoutedTurn: ({ turnScopeId }) => routedTurnScopeId.value = turnScopeId,
          requestSessionNavigation: noop, composerMorePanelVisible: ref(false), thinkingDetailsVisible: ref(false),
          mobileChatNavigatorVisible, chatNavigatorVisible: ref(true), isSuperAdmin: ref(true),
          openWorkspaceRaw: panels.openWorkspace, openConnectorsRaw: panels.openConnectors,
          openUserSettingsRaw: panels.openUserSettings, openConfigParamsRaw: panels.openConfigParams,
          openQuarantinedSessionsRaw: panels.openQuarantinedSessions, closeComposerMorePanel: noop,
          closeThinkingDetailsPanel: noop, openThinkingDetailsPanel: noop, closeMobileSidebarOnSelect: noop,
          selectSession: async id => {
            const revision = ++selection;
            activeSessionId.value = id;
            if (id === 'slow') await new Promise(resolve => finish = resolve);
            if (revision === selection) activeSession.value = { sessionId: id, loaded: true };
          },
        });
        const actions = useAppShellPanelActions({ ...panels, ...route, userId: ref('test'), apiRole: ref('admin'),
          isSuperAdmin: ref(true), ensureConnected: () => true, notify: noop, translate: key => key,
          composerMorePanelVisible: ref(false), closeComposerMorePanel: noop,
          openWorkspaceRaw: panels.openWorkspace, openConnectorsRaw: panels.openConnectors,
          openUserSettingsRaw: panels.openUserSettings, openConfigParamsRaw: panels.openConfigParams,
          openQuarantinedSessionsRaw: panels.openQuarantinedSessions,
        });
        const drawerPanels = computed(() => [
          { key: 'workspace', model: panels.workspaceVisible, title: 'workspace', component: Content },
          { key: 'config-params', model: panels.configParamsVisible, title: 'config-params', component: Content },
        ]);
        window.nav = { open: actions.openWorkspace, config: actions.openConfigParams,
          select: route.handleSelectSession,
          connectors: actions.openConnectors, connectorVisible: () => panels.connectorVisible.value,
          close: () => { panels.closeAllDrawers(); route.pushClosePseudoPanelRoute(); },
          preview: () => overlay.value = true, finish: () => finish(),
          snapshot: () => ({ panel: route.resolveActivePseudoPanel(), session: activeSessionId.value,
            overlay: overlay.value }),
          restoreSlow: () => route.applyPseudoRoute({ sessionId: 'slow', panel: 'workspace' }),
          restoreCurrent: () => route.applyPseudoRoute({ sessionId: 's1', panel: 'config-params' }),
        };
        onMounted(async () => {
          route.addPseudoRoutePopStateListener();
          await route.applyInitialPseudoRoute();
          window.ready = true;
        });
        onBeforeUnmount(route.removePseudoRoutePopStateListener);
        return () => h('div', {}, [
          h('div', { id: 'chat', style: 'height:200px;overflow:auto' }, h('div', { style: 'height:2400px' }, 'chat')),
          h('button', { id: 'open', onClick: actions.openWorkspace }, 'open'),
          h(Drawers, { drawerPanels: drawerPanels.value, isMobile: panels.isMobile.value,
            'onDrawer-model-update': actions.handleDrawerModelUpdate }),
          h(SideDrawer, { title: 'preview', modelValue: overlay.value,
            'onUpdate:modelValue': value => overlay.value = value }, () => 'preview'),
        ]);
      } }).use(ElementPlus).mount('#app');
      </script>`,
        ),
      );
    });
    await server.listen();
    const browser = await chromium.launch({ headless: true });
    t.after(() => browser.close());
    const base = `http://127.0.0.1:${server.httpServer.address().port}/__navigation`;
    const errors = [];
    const page = await browser.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    const settled = () =>
      page.waitForFunction(() => !document.querySelector('[class*="-enter-"], [class*="-leave-"]'));
    const waitPanel = (panel) =>
      page.waitForFunction((value) => window.nav.snapshot().panel === value, panel);
    const assertSlide = async (direction) => {
      await settled();
      const offsets = await page.evaluate(() => window.slideOffsets.splice(0));
      assert.ok(offsets.length >= 2, `${direction} should have intermediate frames`);
      const delta = offsets.at(-1) - offsets[0];
      assert.ok(direction === "enter" ? delta < 0 : delta > 0, `${direction} moved the wrong way`);
    };
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`${base}?session=s1`);
      await page.waitForFunction(() => window.ready);
      if (width === 1280) {
        await page.evaluate(() => window.nav.connectors());
        assert.equal(await page.evaluate(() => window.nav.snapshot().panel), "");
        await page.click("#open");
        await waitPanel("workspace");
        await page.evaluate(() => history.back());
        await waitPanel("");
        await settled();
        assert.equal(await page.evaluate(() => window.nav.connectorVisible()), true);
      }
      const waitSession = (sessionId) =>
        page.waitForFunction(
          (id) =>
            window.nav.snapshot().session === id &&
            new URLSearchParams(location.search).get("session") === id,
          sessionId,
        );
      await page.evaluate(() => window.nav.select("s2"));
      await waitSession("s2");
      await page.evaluate(() => window.nav.select("s3"));
      await waitSession("s3");
      await page.evaluate(() => history.back());
      await waitSession("s2");
      await page.evaluate(() => history.back());
      await waitSession("s1");
      await page.evaluate(() => history.forward());
      await waitSession("s2");
      await page.evaluate(() => {
        void window.nav.select("slow");
      });
      await page.evaluate(() => window.nav.select("s4"));
      await waitSession("s4");
      await page.evaluate(() => window.nav.finish());
      await waitSession("s4");
      await page.evaluate(() => history.back());
      await waitSession("s2");
      await page.evaluate(() => history.back());
      await waitSession("s1");
      await page.evaluate(() => {
        history.replaceState(
          { noobotPseudoRoute: { sessionId: "s1", panel: "", turn: "" } },
          "",
          "?session=s1&before=1",
        );
        history.pushState(
          { noobotPseudoRoute: { sessionId: "s1", panel: "", turn: "" } },
          "",
          "?session=s1",
        );
        document.querySelector("#chat").scrollTop = 540;
        window.slideOffsets = [];
        document.addEventListener("transitionrun", (event) => {
          const drawer = event.target;
          if (event.propertyName !== "transform" || !drawer.matches(".noobot-side-drawer")) return;
          const sample = () => {
            const { right, width } = drawer.getBoundingClientRect();
            const offset = right - document.documentElement.clientWidth;
            if (offset > 1 && offset < width - 1) window.slideOffsets.push(offset);
            if (drawer.getAnimations().length) requestAnimationFrame(sample);
          };
          requestAnimationFrame(sample);
        });
      });
      await page.locator("#open").click();
      await waitPanel("workspace");
      await assertSlide("enter");
      const drawer = page.locator(".noobot-side-drawer:visible");
      await drawer.locator('[data-testid="draft"]').fill("retained draft");
      await drawer.locator(".el-drawer__body").evaluate((node) => (node.scrollTop = 420));
      await drawer.locator(".el-drawer__close-btn").click();
      await page.waitForFunction(() => !new URLSearchParams(location.search).has("panel"));
      await assertSlide("leave");
      assert.equal(await page.locator("#chat").evaluate((node) => node.scrollTop), 540);
      await page.evaluate(() => history.back());
      await page.waitForFunction(() => location.search.includes("before=1"));
      assert.equal(await drawer.count(), 0, "closing does not create a return entry");
      await page.evaluate(() => history.forward());
      await page.waitForFunction(() => !location.search.includes("before=1"));
      await page.locator("#open").click();
      await assertSlide("enter");
      assert.equal(await drawer.locator('[data-testid="draft"]').inputValue(), "retained draft");
      assert.equal(
        await drawer.locator(".el-drawer__body").evaluate((node) => node.scrollTop),
        420,
      );
      await page.evaluate(() => {
        window.nav.close();
        window.nav.config();
      });
      await page.waitForFunction(
        () => new URLSearchParams(location.search).get("panel") === "config-params",
      );
      await waitPanel("config-params");
      await settled();
      await page.evaluate(() => history.back());
      await waitPanel("");
      await settled();
      await page.evaluate(() => window.nav.config());
      await waitPanel("config-params");
      await settled();
      await page.evaluate(() => window.nav.preview());
      await settled();
      await page.evaluate(() => history.back());
      await page.waitForFunction(() => !window.nav.snapshot().overlay);
      assert.equal(await page.evaluate(() => window.nav.snapshot().panel), "config-params");
      await settled();
      await page.evaluate(() => history.back());
      await waitPanel("");
      await settled();
      await page.evaluate(() => {
        window.nav.open();
        history.back();
      });
      await page.waitForFunction(() => !new URLSearchParams(location.search).has("panel"));
      await settled();
      assert.equal(await drawer.count(), 0);
      await page.evaluate(() => {
        void window.nav.restoreSlow();
      });
      await page.evaluate(() => window.nav.restoreCurrent());
      await page.evaluate(() => window.nav.finish());
      await waitPanel("config-params");
      assert.equal(await page.evaluate(() => window.nav.snapshot().session), "s1");
      await page.goto(`${base}?session=s1&panel=workspace`);
      await page.waitForFunction(() => window.ready);
      assert.equal(
        await page.evaluate(() =>
          window.dispatchEvent(new Event("noobot:navigate-back", { cancelable: true })),
        ),
        false,
      );
      await waitPanel("");
      assert.equal(
        await page.evaluate(() =>
          window.dispatchEvent(new Event("noobot:navigate-back", { cancelable: true })),
        ),
        true,
      );
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.locator("#open").click();
      await settled();
      assert.equal(
        await drawer.evaluate((node) => getComputedStyle(node).transitionDuration),
        "0s",
      );
      await page.emulateMedia({ reducedMotion: "no-preference" });
    }
    assert.deepEqual(errors, []);
  },
);
