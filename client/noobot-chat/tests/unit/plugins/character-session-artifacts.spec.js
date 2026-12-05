/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { h, nextTick, ref } from "vue";
import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPluginArtifactEnvelope } from "@noobot/event-protocol/plugin-artifact-event";
import { EVENT_FAMILY } from "@noobot/event-protocol";
import { EXTENSION_POINTS } from "@noobot/plugin-protocol/frontend";
import {
  assets,
  protocol,
} from "../../../../../plugin/noobot-plugin-character/__tests__/fixtures/animation-fixtures.js";
import {
  CHARACTER_ANIMATION_ARTIFACT_TYPE,
  CHARACTER_PLUGIN_ID,
} from "../../../../../plugin/noobot-plugin-character/src/contract.js";
import CharacterSessionArtifacts from "../../../../../plugin/noobot-plugin-character/frontend/components/CharacterSessionArtifacts.vue";
import { activate } from "../../../../../plugin/noobot-plugin-character/frontend/index.js";
import {
  animationRuntimeState,
  applyAnimationRuntimeEvent,
  resetAnimationRuntimeState,
} from "../../../../../plugin/noobot-plugin-character/frontend/runtime/animationState.js";
import { createSessionArtifactReader } from "../../../src/modules/session/model/list/sessionArtifactReader.js";
import { SESSION_DISPLAY_CONTROLLER } from "../../../src/modules/session/model/list/sessionDisplayController.js";
import SessionArtifactPanel from "../../../src/modules/chat/components/artifacts/SessionArtifactPanel.vue";
import {
  clearExtensionRegistry,
  contributeExtension,
  provideExtensionValues,
} from "../../../src/extensions/extension-registry.js";

let wrapper;
let readers;
let generation;
const panelSelector = '[data-testid="session-artifact-panel"]';
const viewport = () => wrapper.get(".character-session-artifacts").element;
function artifact(id, { sessionId = "session-one", revision = 1 } = {}) {
  const animationId = `animation-${id}`;
  return {
    envelope: createPluginArtifactEnvelope({
      sessionId,
      turnScopeId: "turn-one",
      pluginId: CHARACTER_PLUGIN_ID,
      artifactType: CHARACTER_ANIMATION_ARTIFACT_TYPE,
      artifactId: animationId,
      operation: revision === 1 ? "created" : "replaced",
      baseRevision: revision === 1 ? null : revision - 1,
      revision,
      sequence: id + revision,
      occurredAt: "2026-10-31T18:00:00.000Z",
      data: { assets, protocol: { ...protocol, animationId } },
    }),
  };
}
function createArtifactReader(sessionId) {
  const reader = {
    next: vi.fn().mockResolvedValue({
      events:
        sessionId === "session-one" ? Array.from({ length: 400 }, (_, id) => artifact(id)) : [],
      nextCursor: null,
    }),
    dispose: vi.fn().mockResolvedValue(undefined),
  };
  readers.push(reader);
  return reader;
}
beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(500);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(300);
  resetAnimationRuntimeState("session-one");
  readers = [];
  generation = ref(1);
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  clearExtensionRegistry();
  resetAnimationRuntimeState();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function mountArtifacts(readerFactory = createArtifactReader) {
  clearExtensionRegistry();
  await activate({
    pluginMeta: { pluginId: CHARACTER_PLUGIN_ID },
    extensionPoints: EXTENSION_POINTS,
    services: { authenticatedRequest: { request: vi.fn() } },
    contributeExtension(point, contribution) {
      contributeExtension(
        point,
        point === EXTENSION_POINTS.SESSION_ARTIFACT_PANEL
          ? { ...contribution, component: CharacterSessionArtifacts }
          : contribution,
      );
    },
  });
  wrapper = mount(SessionArtifactPanel, {
    attachTo: document.body,
    props: {
      sessionId: "session-one",
    },
    global: {
      provide: {
        [SESSION_DISPLAY_CONTROLLER]: {
          getSessionGeneration: () => generation.value,
          createArtifactReader: readerFactory,
        },
      },
      stubs: {
        ElIcon: true,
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
  await flushPromises();
  const scrollTarget = wrapper.find(".character-session-artifacts");
  if (scrollTarget.exists()) scrollTarget.element.dispatchEvent(new Event("scroll"));
  await nextTick();
}

it("bounds mounted cards, reaches the final artifact and projects revisions from the original card", async () => {
  await mountArtifacts();
  expect(wrapper.findAll(".test-animation-card").length).toBeGreaterThan(0);
  expect(wrapper.findAll(".test-animation-card").length).toBeLessThan(10);
  viewport().scrollTop = 400 * 300 - 600;
  viewport().dispatchEvent(new Event("scroll"));
  await nextTick();
  expect(wrapper.find('[data-id="animation-399"]').exists()).toBe(true);
  animationRuntimeState.cards[399].revision = 2;
  await nextTick();
  expect(wrapper.find('[data-id="animation-399"]').attributes("data-revision")).toBe("2");
  await wrapper.setProps({ sessionId: "session-two" });
  await flushPromises();
  expect(readers[0].dispose).toHaveBeenCalledOnce();
  expect(readers[1].next).toHaveBeenCalledOnce();
  expect(wrapper.findAll(".test-animation-card")).toHaveLength(0);
  expect(wrapper.find(panelSelector).exists()).toBe(false);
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

it("retains a failed retirement until retry releases the old reader", async () => {
  await mountArtifacts();
  readers[0].dispose.mockRejectedValueOnce(new Error("release failed"));
  await wrapper.setProps({ sessionId: "session-two" });
  await flushPromises();
  expect(wrapper.get('[role="alert"]').text()).toContain("release failed");
  expect(readers).toHaveLength(1);
  expect(wrapper.get('[role="alert"]').classes()).toContain("noobot-error-surface");
  await wrapper.get("button.noobot-action-btn").trigger("click");
  await flushPromises();
  expect(readers[0].dispose).toHaveBeenCalledTimes(2);
  expect(readers).toHaveLength(2);
  expect(readers[1].next).toHaveBeenCalledOnce();
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);
});

it("merges delayed retained history with live revisions and releases its tail cursor", async () => {
  let complete;
  const readPage = vi.fn(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  const release = vi.fn().mockResolvedValue(undefined);
  await mountArtifacts((sessionId) =>
    createSessionArtifactReader({ sessionId, readPage, release }),
  );
  expect(applyAnimationRuntimeEvent(artifact(0).envelope).applied).toBe(true);
  expect(applyAnimationRuntimeEvent(artifact(0, { revision: 2 }).envelope).applied).toBe(true);
  applyAnimationRuntimeEvent(artifact(1).envelope);
  complete({ page: { events: [artifact(0)], nextCursor: "retained-tail" } });
  await flushPromises();
  expect(animationRuntimeState.cards).toHaveLength(2);
  expect(
    animationRuntimeState.cards.find((card) => card.animationId === "animation-0").revision,
  ).toBe(2);
  expect(readPage).toHaveBeenCalledOnce();
  wrapper.unmount();
  wrapper = null;
  await flushPromises();
  expect(release).toHaveBeenCalledExactlyOnceWith({
    sessionId: "session-one",
    cursor: "retained-tail",
  });
});

it("reopens retained artifact history when the same session generation changes", async () => {
  await mountArtifacts();
  expect(applyAnimationRuntimeEvent(artifact(0, { revision: 2 }).envelope).applied).toBe(true);
  generation.value = 2;
  await flushPromises();
  expect(readers).toHaveLength(2);
  expect(readers[0].dispose).toHaveBeenCalledOnce();
  expect(readers[1].next).toHaveBeenCalledOnce();
  expect(animationRuntimeState.cards[0].revision).toBe(2);
  await wrapper.get('[data-testid="session-artifact-panel-reset"]').trigger("click");
  expect(wrapper.get(".test-animation-card").attributes("data-resize-revision")).toBe("1");
  await flushPromises();
  expect(readers).toHaveLength(2);
});

it("releases retained artifact history while the host has no display snapshot", async () => {
  await mountArtifacts();
  generation.value = null;
  await flushPromises();
  expect(readers[0].dispose).toHaveBeenCalledOnce();
  expect(readers).toHaveLength(1);
  generation.value = 2;
  await flushPromises();
  expect(readers).toHaveLength(2);
});

it("preserves same-session live state when the artifact panel remounts", async () => {
  expect(applyAnimationRuntimeEvent(artifact(0).envelope).applied).toBe(true);
  expect(applyAnimationRuntimeEvent(artifact(0, { revision: 2 }).envelope).applied).toBe(true);
  await mountArtifacts();
  expect(
    animationRuntimeState.cards.find((card) => card.animationId === "animation-0").revision,
  ).toBe(2);
  wrapper.unmount();
  await flushPromises();
  await mountArtifacts();
  expect(
    animationRuntimeState.cards.find((card) => card.animationId === "animation-0").revision,
  ).toBe(2);
});

it("switches live ownership before retiring a pending reader and ignores late history", async () => {
  let complete;
  const release = vi.fn().mockResolvedValue(undefined);
  await mountArtifacts((sessionId) =>
    createSessionArtifactReader({
      sessionId,
      release,
      readPage: () =>
        sessionId === "session-one"
          ? new Promise((resolve) => {
              complete = resolve;
            })
          : Promise.resolve({ page: { events: [], nextCursor: null } }),
    }),
  );
  await wrapper.setProps({ sessionId: "session-two" });
  expect(animationRuntimeState.sessionId).toBe("session-two");
  applyAnimationRuntimeEvent(artifact(1, { sessionId: "session-two" }).envelope);
  complete({ page: { events: [artifact(0)], nextCursor: "old-tail" } });
  await flushPromises();
  expect(animationRuntimeState.cards.map((card) => card.animationId)).toEqual(["animation-1"]);
  expect(release).toHaveBeenCalledExactlyOnceWith({ sessionId: "session-one", cursor: "old-tail" });
});

it("keeps an empty session hidden and opens it for the first live artifact without rereading", async () => {
  const next = vi.fn().mockResolvedValue({ events: [], nextCursor: null });
  const createReader = vi.fn(() => ({ next, dispose: vi.fn().mockResolvedValue(undefined) }));
  await mountArtifacts(createReader);
  expect(next).toHaveBeenCalledOnce();
  expect(wrapper.find(panelSelector).exists()).toBe(false);
  const event = {
    envelope: artifact(0).envelope,
    descriptor: { family: EVENT_FAMILY.PLUGIN_ARTIFACT },
    context: { isCurrentActiveSession: (id) => id === "session-one" },
  };
  const [route] = provideExtensionValues(EXTENSION_POINTS.RUNTIME_STREAM_ROUTE, event);
  expect(route(event)).toBe(true);
  await nextTick();
  expect(wrapper.find(panelSelector).exists()).toBe(true);
  expect(createReader).toHaveBeenCalledOnce();
  expect(next).toHaveBeenCalledOnce();
});

it("discovers history past an empty page and does not reread when collapsed and reopened", async () => {
  const next = vi
    .fn()
    .mockResolvedValueOnce({ events: [], nextCursor: "discovery" })
    .mockResolvedValueOnce({ events: [artifact(0)], nextCursor: "tail" })
    .mockResolvedValueOnce({ events: [artifact(1)], nextCursor: null });
  const dispose = vi.fn().mockResolvedValue(undefined);
  await mountArtifacts(() => ({ next, dispose }));
  expect(next).toHaveBeenCalledTimes(2);
  const toggle = wrapper.get('[data-testid="session-artifact-panel-toggle"]');
  await toggle.trigger("click");
  expect(wrapper.findComponent(CharacterSessionArtifacts).exists()).toBe(false);
  expect(dispose).not.toHaveBeenCalled();
  await toggle.trigger("click");
  expect(next).toHaveBeenCalledTimes(2);
  await wrapper.get("button.noobot-action-btn").trigger("click");
  await flushPromises();
  expect(next).toHaveBeenCalledTimes(3);
  expect(animationRuntimeState.cards).toHaveLength(2);
});

it("offers a retry for a failed first read and hides after successful empty history", async () => {
  const next = vi
    .fn()
    .mockRejectedValueOnce(new Error("read failed"))
    .mockResolvedValueOnce({ events: [], nextCursor: null });
  const dispose = vi.fn().mockResolvedValue(undefined);
  await mountArtifacts(() => ({ next, dispose }));
  expect(wrapper.get('[role="alert"]').text()).toBe("read failed");
  await wrapper.get("button.noobot-action-btn").trigger("click");
  await flushPromises();
  expect(dispose).toHaveBeenCalledOnce();
  expect(next).toHaveBeenCalledTimes(2);
  expect(wrapper.find(panelSelector).exists()).toBe(false);
});
