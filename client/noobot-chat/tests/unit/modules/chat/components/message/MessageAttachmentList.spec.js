/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { h, nextTick } from "vue";
import { mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MessageAttachmentList from "../../../../../../src/modules/chat/components/message/MessageAttachmentList.vue";

const items = (count) => Array.from({ length: count }, (_, id) => ({ id }));
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(320);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(500);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function mountList(count = 100) {
  const preview = vi.fn();
  const download = vi.fn();
  const wrapper = mount(MessageAttachmentList, {
    attachTo: document.body,
    props: { items: items(count), getItemKey: (item) => item.id },
    slots: {
      default: ({ item }) =>
        h("div", { class: "card", "data-id": item.id }, [
          h("button", { class: "preview", onClick: () => preview(item) }, "preview"),
          h("button", { class: "download", onClick: () => download(item) }, "download"),
        ]),
    },
  });
  const viewport = wrapper.element;
  viewport.dispatchEvent(new Event("scroll"));
  await nextTick();
  return { wrapper, viewport, preview, download };
}

describe("MessageAttachmentList", () => {
  it("remeasures expanded and collapsed rows and releases resize observations", async () => {
    const observers = [];
    class TestResizeObserver {
      targets = new Set();
      constructor(callback) {
        this.callback = callback;
        observers.push(this);
      }
      observe(target) {
        this.targets.add(target);
      }
      unobserve(target) {
        this.targets.delete(target);
      }
      disconnect() {
        this.targets.clear();
      }
    }
    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(48);
    const { wrapper } = await mountList();
    try {
      const row = wrapper.find('[data-index="0"]').element;
      const observer = observers.find((entry) => entry.targets.has(row));
      expect(observer).toBeDefined();
      const height = () =>
        parseFloat(wrapper.find(".message-attachment-list__space").element.style.height);
      const initial = height();
      observer.callback([{ target: row, borderBoxSize: [{ blockSize: 144 }] }]);
      await nextTick();
      expect(height()).toBe(initial + 96);
      expect(wrapper.find('[data-index="1"]').element.style.transform).toBe("translateY(144px)");
      observer.callback([{ target: row, borderBoxSize: [{ blockSize: 24 }] }]);
      await nextTick();
      expect(height()).toBe(initial - 24);
      expect(wrapper.find('[data-index="1"]').element.style.transform).toBe("translateY(24px)");
    } finally {
      wrapper.unmount();
    }
    expect(observers.every((entry) => entry.targets.size === 0)).toBe(true);
  });
  it("bounds rendered cards and preserves the original item for actions", async () => {
    const { wrapper, preview, download } = await mountList();
    try {
      expect(wrapper.findAll(".card").length).toBeGreaterThan(0);
      expect(wrapper.findAll(".card").length).toBeLessThan(20);
      await wrapper.find(".preview").trigger("click");
      await wrapper.find(".download").trigger("click");
      expect(preview).toHaveBeenCalledWith(wrapper.props("items")[0]);
      expect(download).toHaveBeenCalledWith(wrapper.props("items")[0]);
    } finally {
      wrapper.unmount();
    }
  });
  it("reaches the last item, replaces data and unmounts cleanly", async () => {
    const { wrapper, viewport } = await mountList();
    try {
      viewport.scrollTop = 4480;
      viewport.dispatchEvent(new Event("scroll"));
      await nextTick();
      expect(wrapper.find('[data-id="99"]').exists()).toBe(true);
      await wrapper.setProps({ items: [] });
      expect(wrapper.findAll(".card")).toHaveLength(0);
      viewport.scrollTop = 0;
      viewport.dispatchEvent(new Event("scroll"));
      await wrapper.setProps({ items: items(3) });
      expect(wrapper.findAll(".card")).toHaveLength(3);
    } finally {
      wrapper.unmount();
    }
    expect(document.querySelector(".message-attachment-list")).toBeNull();
  });
});
