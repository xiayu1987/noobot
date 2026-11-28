/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { h, nextTick } from "vue";
import { mount } from "@vue/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import CharacterSessionArtifacts from "../../../../../plugin/noobot-plugin-character/frontend/components/CharacterSessionArtifacts.vue";
import {
  animationRuntimeState,
  resetAnimationRuntimeState,
} from "../../../../../plugin/noobot-plugin-character/frontend/runtime/animationState.js";

let wrapper;
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(500);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(300);
  resetAnimationRuntimeState("session-one");
  animationRuntimeState.cards.push(
    ...Array.from({ length: 400 }, (_, id) => ({ animationId: `animation-${id}`, revision: 1 })),
  );
});
afterEach(() => {
  wrapper?.unmount();
  resetAnimationRuntimeState();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function mountArtifacts() {
  wrapper = mount(CharacterSessionArtifacts, {
    attachTo: document.body,
    props: { sessionId: "session-one", panelResizing: true, panelResizeRevision: 3 },
    global: {
      stubs: {
        CharacterAnimationCard: {
          props: ["card", "suspendResize", "resizeRevision"],
          setup: (props) => () =>
            h("article", {
              class: "test-animation-card",
              "data-id": props.card.animationId,
              "data-revision": props.card.revision,
              "data-resizing": props.suspendResize,
              "data-resize-revision": props.resizeRevision,
            }),
        },
      },
    },
  });
  wrapper.element.dispatchEvent(new Event("scroll"));
  await nextTick();
}

it("bounds mounted cards, reaches the final artifact and projects revisions from the original card", async () => {
  await mountArtifacts();
  expect(wrapper.findAll(".test-animation-card").length).toBeGreaterThan(0);
  expect(wrapper.findAll(".test-animation-card").length).toBeLessThan(10);
  expect(wrapper.find(".test-animation-card").attributes("data-resizing")).toBe("true");
  expect(wrapper.find(".test-animation-card").attributes("data-resize-revision")).toBe("3");
  wrapper.element.scrollTop = 400 * 300 - 600;
  wrapper.element.dispatchEvent(new Event("scroll"));
  await nextTick();
  expect(wrapper.find('[data-id="animation-399"]').exists()).toBe(true);
  animationRuntimeState.cards[399].revision = 2;
  await nextTick();
  expect(wrapper.find('[data-id="animation-399"]').attributes("data-revision")).toBe("2");
  await wrapper.setProps({ sessionId: "session-two" });
  expect(wrapper.findAll(".test-animation-card")).toHaveLength(0);
});

it("remeasures resized rows and releases every resize observation on unmount", async () => {
  const observers = [];
  vi.stubGlobal(
    "ResizeObserver",
    class {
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
    },
  );
  await mountArtifacts();
  const row = wrapper.find('[data-index="0"]').element;
  const observer = observers.find((item) => item.targets.has(row));
  expect(observer).toBeDefined();
  const height = () =>
    parseFloat(wrapper.find(".character-session-artifacts__space").element.style.height);
  const initialHeight = height();
  observer.callback([{ target: row, borderBoxSize: [{ blockSize: 650 }] }]);
  await nextTick();
  expect(height()).toBe(initialHeight + 350);
  expect(wrapper.find('[data-index="1"]').element.style.transform).toBe("translateY(650px)");
  wrapper.unmount();
  wrapper = null;
  expect(observers.every((item) => item.targets.size === 0)).toBe(true);
});
