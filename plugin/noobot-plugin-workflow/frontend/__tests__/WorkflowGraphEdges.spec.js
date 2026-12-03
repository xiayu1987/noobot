/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WorkflowGraphEdges from "../components/workflow-graph/WorkflowGraphEdges.vue";

describe("WorkflowGraphEdges", () => {
  let context;
  let wrapper;

  beforeEach(() => {
    context = Object.fromEntries(
      [
        "clearRect",
        "save",
        "restore",
        "beginPath",
        "moveTo",
        "lineTo",
        "bezierCurveTo",
        "stroke",
        "closePath",
        "fill",
      ].map((name) => [name, vi.fn()]),
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context);
    vi.stubGlobal("getComputedStyle", () => ({ getPropertyValue: (name) => name }));
  });

  afterEach(() => {
    wrapper?.unmount();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const center = { fromX: 0, fromY: 10, toX: 100, toY: 30, highlighted: false };

  function mountEdges(segments = [center]) {
    wrapper = mount(WorkflowGraphEdges, { props: { width: 200, height: 300, segments } });
  }

  it("draws center curves and side rails, including a zero bus coordinate", () => {
    mountEdges([
      center,
      { ...center, fromX: 50, toX: 50, toY: 200 },
      { ...center, busX: 0, highlighted: true },
    ]);
    expect(context.clearRect).toHaveBeenCalledExactlyOnceWith(0, 0, 200, 300);
    expect(context.bezierCurveTo).toHaveBeenNthCalledWith(1, 50, 10, 50, 30, 100, 30);
    expect(context.bezierCurveTo).toHaveBeenNthCalledWith(2, 50, 95.5, 50, 95.5, 50, 200);
    expect(context.lineTo.mock.calls.slice(-5, -2)).toEqual([
      [0, 10],
      [0, 30],
      [100, 30],
    ]);
    expect(context.stroke).toHaveBeenCalledTimes(3);
    expect(context.fill).toHaveBeenCalledTimes(3);
    expect(context.strokeStyle).toBe("--workflow-edge-highlighted-color");
    expect(context.fillStyle).toBe("--workflow-arrow-highlighted-color");
  });

  it("draws once when dimensions and the segment count change together", async () => {
    mountEdges();
    context.clearRect.mockClear();
    await wrapper.setProps({ width: 400, height: 500, segments: [center, { ...center }] });
    await nextTick();
    expect(context.clearRect).toHaveBeenCalledExactlyOnceWith(0, 0, 400, 500);
    expect(wrapper.element.width).toBe(400);
    expect(wrapper.element.height).toBe(500);
  });

  it("redraws a replacement array with unchanged length and clears removed edges", async () => {
    mountEdges();
    context.clearRect.mockClear();
    context.moveTo.mockClear();
    await wrapper.setProps({ segments: [{ ...center, fromX: 20, highlighted: true }] });
    expect(context.clearRect).toHaveBeenCalledTimes(1);
    expect(context.moveTo).toHaveBeenCalledWith(20, 10);
    expect(context.strokeStyle).toBe("--workflow-edge-highlighted-color");
    context.stroke.mockClear();
    await wrapper.setProps({ segments: [] });
    expect(context.clearRect).toHaveBeenCalledTimes(2);
    expect(context.stroke).not.toHaveBeenCalled();
  });
});
