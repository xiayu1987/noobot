/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, expect, it, vi } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { defineComponent, h, onUpdated } from "vue";
import { ElPopover } from "element-plus";
import ChatMessageNavigator from "../../../../../../src/modules/chat/components/navigation/ChatMessageNavigator.vue";

vi.mock("../../../../../../src/shared/i18n/useLocale.js", () => ({
  useLocale: () => ({ translate: (key) => key }),
}));

afterEach(() => vi.useRealTimers());

it("keeps a navigation entry visible and selectable before its body loads", async () => {
  const entry = { id: "retained-user", role: "user", roleLabel: "Me", preview: "", content: "" };
  const wrapper = mount(ChatMessageNavigator, {
    props: { items: [entry] },
    global: {
      stubs: {
        "el-anchor": { template: "<nav><slot /></nav>" },
        "el-anchor-link": { template: "<a><slot /></a>" },
        "el-popover": { template: '<span><slot name="reference" /></span>' },
      },
    },
  });
  try {
    expect(wrapper.get(".chat-message-navigator__content").text()).toBe("Me");
    await wrapper.get("a").trigger("click");
    expect(wrapper.emitted("select")).toEqual([[entry]]);
    await wrapper.setProps({ items: [{ ...entry, preview: "Loaded preview" }] });
    expect(wrapper.get(".chat-message-navigator__content").text()).toBe("Loaded preview");
  } finally {
    wrapper.unmount();
  }
});

it("mounts only the hovered navigation detail and releases it after closing", async () => {
  vi.useFakeTimers();
  const wrapper = mount(ChatMessageNavigator, {
    attachTo: document.body,
    props: {
      items: Array.from({ length: 40 }, (_, index) => ({
        id: `message-${index}`,
        role: "user",
        preview: `Preview ${index}`,
        content: `Full content ${index}`,
      })),
    },
    global: {
      components: { ElPopover },
      stubs: {
        transition: false,
        "el-anchor": { template: "<nav><slot /></nav>" },
        "el-anchor-link": { template: "<a><slot /></a>" },
      },
    },
  });
  const details = () => document.querySelectorAll(".chat-nav-popover");
  try {
    await flushPromises();
    expect(details()).toHaveLength(0);
    await wrapper.find(".chat-message-navigator__item").trigger("mouseenter");
    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
    expect(details()).toHaveLength(1);
    expect(details()[0].textContent).toContain("Full content 0");
    await wrapper.find(".chat-message-navigator__item").trigger("mouseleave");
    await vi.advanceTimersByTimeAsync(1000);
    await flushPromises();
    expect(details()).toHaveLength(0);
    await wrapper.findAll(".chat-message-navigator__item")[1].trigger("mouseenter");
    await vi.advanceTimersByTimeAsync(250);
    await flushPromises();
    expect(details()).toHaveLength(1);
    expect(details()[0].textContent).toContain("Full content 1");
  } finally {
    wrapper.unmount();
  }
  expect(details()).toHaveLength(0);
});

it("updates only navigation entries whose displayed facts change", async () => {
  let updates = 0;
  const Detail = defineComponent({
    props: ["disabled"],
    setup(_props, { slots }) {
      onUpdated(() => updates++);
      return () => h("span", [slots.reference?.(), slots.default?.()]);
    },
  });
  const items = Array.from({ length: 40 }, (_, index) => ({
    id: `message-${index}`,
    turnScopeId: `turn-${index}`,
    role: "user",
    roleLabel: "Me",
    preview: `Preview ${index}`,
    content: `Full content ${index}`,
  }));
  const wrapper = mount(ChatMessageNavigator, {
    props: { items, syncCurrentIntoView: false },
    global: {
      components: { ElPopover: Detail },
      stubs: {
        "el-anchor": { template: "<nav><slot /></nav>" },
        "el-anchor-link": { template: "<a><slot /></a>" },
      },
    },
  });
  try {
    await wrapper.setProps({ items: items.map((item) => ({ ...item })) });
    expect(updates, "unchanged entry facts must not invalidate hover details").toBe(0);
    const changed = items.map((item, index) =>
      index === 5 ? { ...item, content: "Edited content", preview: "Edited" } : { ...item },
    );
    await wrapper.setProps({ items: changed });
    expect(updates).toBe(1);
    expect(wrapper.text()).toContain("Edited content");
    await wrapper.findAll("a")[5].trigger("click");
    expect(wrapper.emitted("select").at(-1)[0]).toEqual(changed[5]);
    await wrapper.setProps({ isMobile: true });
    expect(updates).toBe(41);
  } finally {
    wrapper.unmount();
  }
});
