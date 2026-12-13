/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { mount } from "@vue/test-utils";
import { expect, it, vi } from "vitest";
import BaseNoteBlock from "../../../../src/shared/ui/BaseNoteBlock.vue";

it("buffers single arrivals without resetting the maximum wait", async () => {
  vi.useFakeTimers();
  const wrapper = mount(BaseNoteBlock, { props: { streaming: true, content: "首" } });
  try {
    const pre = wrapper.get("pre").element;
    vi.advanceTimersByTime(120);
    await wrapper.setProps({ content: "首次" });
    await wrapper.setProps({ content: "首次😀" });
    expect(pre.textContent).toBe("");
    vi.advanceTimersByTime(96);
    expect(pre.textContent).toBe("首");
    vi.advanceTimersByTime(240);
    expect(pre.textContent).toBe("首次😀");
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    wrapper.unmount();
    vi.useRealTimers();
  }
});

it("bounds the active tail without inserting line breaks in a long paragraph", async () => {
  const wrapper = mount(BaseNoteBlock);
  const pre = wrapper.get("pre").element;
  const content = "字".repeat(4095) + "😀分析".repeat(12000);
  await wrapper.setProps({ content });
  expect(pre.lastChild.length).toBeLessThan(4096);
  expect(pre.childElementCount).toBe(0);
  for (const node of pre.childNodes) expect(node.data.isWellFormed()).toBe(true);
  const first = pre.firstChild;
  await wrapper.setProps({ content: content + "\n末尾" });
  expect(pre.firstChild).toBe(first);
  expect(pre.textContent).toBe(content + "\n末尾");
  wrapper.unmount();
});

it("appends only new text and applies corrections synchronously to the same node", async () => {
  const wrapper = mount(BaseNoteBlock);
  const pre = wrapper.get("pre").element;
  const node = pre.firstChild;
  const append = vi.spyOn(node, "appendData");
  const prefix = "分析".repeat(1200);
  for (const content of [prefix, prefix + "\n尾", "<b>修正</b>", "", "重试"]) {
    await wrapper.setProps({ content });
    expect(pre.lastChild).toBe(node);
    expect(pre.textContent).toBe(content);
  }
  expect(append.mock.calls).toEqual([[prefix], ["尾"], ["<b>修正</b>"], ["重试"]]);
  wrapper.unmount();
});

it("preserves sealed lines while streaming and flushes the exact tail", async () => {
  vi.useFakeTimers();
  const prefix = "分析😀\n".repeat(1000);
  const wrapper = mount(BaseNoteBlock, { props: { streaming: true, content: prefix } });
  try {
    const pre = wrapper.get("pre").element;
    expect(pre.textContent).toBe("");
    vi.advanceTimersByTime(128);
    expect(pre.textContent.length).toBeLessThan(prefix.length);
    expect(prefix.startsWith(pre.textContent)).toBe(true);
    const first = pre.firstElementChild;
    expect(first.textContent.endsWith("\n")).toBe(true);
    const content = prefix + prefix + "末尾";
    await wrapper.setProps({ content });
    vi.advanceTimersByTime(64);
    expect(pre.firstElementChild).toBe(first);
    expect(content.startsWith(pre.textContent)).toBe(true);
    await wrapper.setProps({ streaming: false });
    expect(pre.textContent).toBe(content);
    await wrapper.setProps({ content: "修正" });
    expect(pre.childElementCount).toBe(0);
    expect(pre.textContent).toBe("修正");
  } finally {
    wrapper.unmount();
    vi.useRealTimers();
  }
});

it("keeps playing across arrival gaps and joins bursts without restarting", async () => {
  vi.useFakeTimers();
  const wrapper = mount(BaseNoteBlock, { props: { streaming: true } });
  try {
    const node = wrapper.get("pre").element.firstChild;
    await wrapper.setProps({ content: "甲".repeat(6) });
    vi.advanceTimersByTime(80);
    const content = "甲".repeat(6) + "乙".repeat(24);
    await wrapper.setProps({ content });
    expect(node.length).toBe(0);
    for (let i = 0; i < 6; i++) {
      const before = node.length;
      vi.advanceTimersByTime(80);
      expect(node.length).toBeGreaterThan(before);
      expect(node.length).toBeLessThan(content.length);
      expect(content.startsWith(node.data)).toBe(true);
    }
    const shown = node.data;
    await wrapper.setProps({ content: shown + "新尾" });
    expect(node.data).toBe(shown);
    vi.advanceTimersByTime(160);
    expect(node.data).toBe(shown + "新尾");
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    wrapper.unmount();
    vi.useRealTimers();
  }
});

it("paces bursts without restarting and flushes corrections, completion and teardown", async () => {
  vi.useFakeTimers();
  const wrapper = mount(BaseNoteBlock, { props: { streaming: true, content: "首" } });
  const node = wrapper.get("pre").element.firstChild;
  try {
    const content = "首" + "😀分析".repeat(12);
    await wrapper.setProps({ content });
    vi.advanceTimersByTime(32);
    expect(node.length).toBeGreaterThan(1);
    expect(node.length).toBeLessThan(content.length);
    expect(node.data.isWellFormed()).toBe(true);
    await wrapper.setProps({ content: content + "尾" });
    vi.advanceTimersByTime(64);
    expect(node.length).toBeLessThan(content.length);
    expect(node.data.isWellFormed()).toBe(true);
    await wrapper.setProps({ content: content + "尾补充" });
    await wrapper.setProps({ content: "修正" });
    expect(node.data).toBe("修正");
    await wrapper.setProps({ content: "修正完成" });
    expect(node.data).toBe("修正");
    await wrapper.setProps({ streaming: false });
    expect(node.data).toBe("修正完成");
    expect(vi.getTimerCount()).toBe(0);
    await wrapper.setProps({ streaming: true, content: "修正完成后" });
    wrapper.unmount();
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
