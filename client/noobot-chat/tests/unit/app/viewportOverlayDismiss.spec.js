/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import ElementPlus, { ElDropdownItem } from "element-plus";
import ChatMainHeader from "../../../src/app/shell/ChatMainHeader.vue";
import SettingsActionGroup from "../../../src/modules/settings/components/SettingsActionGroup.vue";
import WorkspaceResourceToolbar from "../../../src/modules/settings/components/WorkspaceResourceToolbar.vue";
import ComposerAttachmentToolbar from "../../../src/modules/composer/components/ComposerAttachmentToolbar.vue";

vi.mock("../../../src/shared/i18n/useLocale.js", () => ({
  useLocale: () => ({ translate: (key) => key, locale: "en-US", setLocale: vi.fn() }),
}));
vi.mock("@noobot/client-shared/theme", () => ({
  useTheme: () => ({ theme: "system", applyTheme: vi.fn() }),
}));

let wrapper;
afterEach(() => {
  wrapper?.unmount();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("shares settings commands and busy states between buttons and menu items", async () => {
  const actions = [
    { command: "reload", label: "Reload", type: "default" },
    { command: "save", label: "Save", type: "primary", loading: true },
    { command: "download", label: "Download", type: "default", disabled: true },
  ];
  wrapper = mount(SettingsActionGroup, { props: { actions }, global: { plugins: [ElementPlus] } });
  const buttons = wrapper.findAll(".desktop-actions button");
  expect(buttons[0].classes()).toContain("noobot-flat-soft-btn");
  expect(buttons[1].classes()).toContain("el-button--primary");
  expect(buttons[1].classes()).not.toContain("noobot-flat-soft-btn");
  expect(buttons.map((button) => button.element.disabled)).toEqual([false, true, true]);
  await buttons[0].trigger("click");
  expect(wrapper.emitted("command")).toEqual([["reload"]]);
  const items = wrapper.findAllComponents(ElDropdownItem);
  expect(items.map((item) => item.props("command"))).toEqual(actions.map((a) => a.command));
  expect(items.map((item) => item.props("disabled"))).toEqual([false, true, true]);
});

it.each([
  ["desktop settings", ChatMainHeader, {}, ".settings-dropdown button", "width"],
  ["mobile settings", ChatMainHeader, {}, ".mobile-header-actions button", "height"],
  [
    "settings actions",
    SettingsActionGroup,
    { actions: [{ command: "save", label: "Save", type: "primary" }] },
    ".mobile-actions button",
    "width",
  ],
  [
    "workspace actions",
    WorkspaceResourceToolbar,
    { translate: (key) => key },
    ".mobile-actions button",
    "height",
  ],
  ["attachments", ComposerAttachmentToolbar, {}, ".attachment-trigger", "height"],
])(
  "closes %s on viewport %s changes and allows reopening",
  async (_name, component, props, trigger, dimension) => {
    vi.useFakeTimers();
    wrapper = mount(component, {
      attachTo: document.body,
      props,
      global: { plugins: [ElementPlus] },
    });
    const visiblePopups = () =>
      [...document.querySelectorAll(".el-popper")].filter(
        (element) =>
          element.style.display !== "none" && element.getAttribute("aria-hidden") !== "true",
      );
    const settle = async () => {
      await vi.advanceTimersByTimeAsync(500);
      await flushPromises();
    };
    await wrapper.find(trigger).trigger("click");
    await settle();
    expect(visiblePopups()).toHaveLength(1);
    vi.stubGlobal(dimension === "width" ? "innerWidth" : "innerHeight", 480);
    window.dispatchEvent(new Event("resize"));
    await settle();
    expect(visiblePopups()).toHaveLength(0);
    await wrapper.find(trigger).trigger("click");
    await settle();
    expect(visiblePopups()).toHaveLength(1);
  },
);
