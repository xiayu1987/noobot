/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { h, nextTick, ref } from "vue";
import { flushPromises, mount } from "@vue/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createPluginArtifactEnvelope } from "@noobot/event-protocol/plugin-artifact-event";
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
import { notifySessionArtifactChange } from "../../../src/modules/session/model/list/sessionArtifactChanges.js";
import { createSessionArtifactReader } from "../../../src/modules/session/model/list/sessionArtifactReader.js";
import { SESSION_DISPLAY_CONTROLLER } from "../../../src/modules/session/model/list/sessionDisplayController.js";
import SessionArtifactPanel from "../../../src/modules/chat/components/artifacts/SessionArtifactPanel.vue";
import { installElementPlusComponents } from "../../../src/app/entrypoints.js";
import {
  clearExtensionRegistry,
  contributeExtension,
} from "../../../src/extensions/extension-registry.js";

let wrapper;
let readers;
let generation;
let ownerId;
let reportRetirementFailure;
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
  readers = [];
  generation = ref(1);
  ownerId = ref("account-one");
  reportRetirementFailure = vi.fn();
});
afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  clearExtensionRegistry();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function mountArtifacts(
  readerFactory = createArtifactReader,
  downloadArtifactFile,
  tasks = { list: () => [], describe: () => "" },
) {
  const unbindFiles = vi.fn();
  clearExtensionRegistry();
  const host = {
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
  };
  await activate(host, {}, { id: CHARACTER_PLUGIN_ID });
  wrapper = mount(SessionArtifactPanel, {
    attachTo: document.body,
    props: {
      sessionId: "session-one",
    },
    global: {
      plugins: [installElementPlusComponents],
      provide: {
        [SESSION_DISPLAY_CONTROLLER]: {
          bindArtifactFiles: () => unbindFiles,
          backgroundTasks: tasks,
          getArtifactDirectoryScope: (sessionId) =>
            ownerId.value === null
              ? null
              : { sessionId, ownerId: ownerId.value, generation: generation.value },
          createArtifactReader: readerFactory,
          reportArtifactRetirementFailure: reportRetirementFailure,
          downloadArtifactFile,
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
  return unbindFiles;
}

it("releases the file index once when the panel unmounts", async () => {
  const unbindFiles = await mountArtifacts();
  expect(unbindFiles).not.toHaveBeenCalled();
  wrapper.unmount();
  wrapper = null;
  expect(unbindFiles).toHaveBeenCalledOnce();
});

it("reveals a new running task before settlement without fetching its detail", async () => {
  const rows = ref([]);
  const detail = vi.fn();
  await mountArtifacts(
    () => ({ next: async () => ({ events: [], nextCursor: null }), dispose: async () => {} }),
    undefined,
    { list: () => rows.value, describe: (task) => task.title, detail },
  );
  const task = {
    taskId: "live-task",
    title: "Check project files",
    toolName: "execute_script",
    startedAt: 1,
    status: "running",
    settledAt: null,
  };
  rows.value = [task];
  await flushPromises();
  const group = wrapper.get("details");
  expect(group.element.open).toBe(true);
  const button = group.get(".task-open");
  expect(button.attributes("data-task-id")).toBe(task.taskId);
  expect(button.get("strong").text()).toBe(task.title);
  await group.get("summary").trigger("click");
  rows.value = [{ ...task, status: "succeeded", settledAt: 100 }];
  await flushPromises();
  expect(group.element.open).toBe(false);
  expect(detail).not.toHaveBeenCalled();
});

it("opens the task directory without loading results until a task is selected", async () => {
  const task = {
    taskId: "3327e586-cd43-4467-855a-60ef84ff493c",
    toolName: "execute_script",
    turnScopeId: "source-turn",
    status: "succeeded",
    startedAt: 1,
    acceptedAt: 2,
    overdueAt: 5,
    settledAt: 4,
  };
  const detail = vi.fn(async () => ({ ...task, result: { stdout: "done" } }));
  await mountArtifacts(
    () => ({ next: async () => ({ events: [], nextCursor: null }), dispose: async () => {} }),
    undefined,
    { list: () => [task], describe: () => "", detail },
  );
  const directory = wrapper.get("details");
  expect(directory.element.open).toBe(false);
  await directory.get("summary").trigger("click");
  expect(directory.element.open).toBe(true);
  expect(detail).not.toHaveBeenCalled();
  await directory.get("button").trigger("click");
  await flushPromises();
  expect(detail).toHaveBeenCalledExactlyOnceWith(task);
  expect(directory.find("pre").exists()).toBe(false);
  expect(document.body.querySelector(".noobot-side-drawer pre")?.textContent).toContain("done");
});

it("renders a file-only directory and reports denied downloads without losing the card", async () => {
  const attachmentId = "21ff6f86-8838-45bf-bc18-bd37bb9322c4";
  const download = vi.fn().mockRejectedValueOnce(new Error("Artifact no longer available"));
  const next = vi.fn().mockResolvedValue({
    events: [
      {
        envelope: {
          protocol: { family: "session.file-artifact" },
          identity: { sessionId: "session-one", turnScopeId: "source-turn" },
          payload: {
            attachment: { sessionId: "session-one", attachmentId, attachmentSource: "model" },
          },
        },
        file: { name: "report.txt", mimeType: "text/plain", size: 6 },
      },
    ],
    nextCursor: null,
  });
  await mountArtifacts(() => ({ next, dispose: vi.fn().mockResolvedValue(undefined) }), download);
  expect(wrapper.get(panelSelector).text()).toContain("report.txt");
  await wrapper.get(".attachment-download-btn").trigger("click");
  await flushPromises();
  expect(download).toHaveBeenCalledWith({
    sessionId: "session-one",
    artifactKey: `file/model/${attachmentId}`,
    name: "report.txt",
  });
  expect(wrapper.get(panelSelector).text()).toContain("Artifact no longer available");
  expect(wrapper.get(panelSelector).text()).toContain("report.txt");
  expect(next).toHaveBeenCalledOnce();
});

it("bounds mounted cards and reaches the final artifact", async () => {
  await mountArtifacts();
  expect(wrapper.findAll(".test-animation-card").length).toBeGreaterThan(0);
  expect(wrapper.findAll(".test-animation-card").length).toBeLessThan(10);
  viewport().scrollTop = 400 * 300 - 600;
  viewport().dispatchEvent(new Event("scroll"));
  await nextTick();
  expect(wrapper.find('[data-id="animation-399"]').exists()).toBe(true);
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

it("loads the new session before the old release settles and reports a release 429 separately", async () => {
  await mountArtifacts();
  const failure = Object.assign(new Error("Too Many Requests"), { status: 429 });
  const release = Promise.withResolvers();
  readers[0].dispose.mockReturnValueOnce(release.promise);
  await wrapper.setProps({ sessionId: "session-two" });
  await flushPromises();
  expect(readers[0].dispose).toHaveBeenCalledOnce();
  expect(readers).toHaveLength(2);
  expect(readers[1].next).toHaveBeenCalledOnce();
  expect(reportRetirementFailure).not.toHaveBeenCalled();
  release.reject(failure);
  await flushPromises();
  expect(reportRetirementFailure).toHaveBeenCalledExactlyOnceWith(failure);
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);
});

it("stops loading after directory admission fails and waits for explicit retry", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const next = vi
    .fn()
    .mockRejectedValueOnce(Object.assign(new Error("Too Many Requests"), { status: 429 }))
    .mockResolvedValueOnce({ events: [artifact(0)], nextCursor: null });
  await mountArtifacts(() => ({ next, dispose: vi.fn().mockResolvedValue(undefined) }));
  expect(wrapper.get('[role="alert"]').text()).toContain("Too Many Requests");
  const retry = wrapper.get("button.noobot-action-btn");
  expect(retry.element.disabled).toBe(false);
  notifySessionArtifactChange("session-one");
  await vi.runOnlyPendingTimersAsync();
  expect(next).toHaveBeenCalledOnce();
  await retry.trigger("click");
  await flushPromises();
  expect(next).toHaveBeenCalledTimes(2);
  expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  expect(wrapper.find('[data-id="animation-0"]').exists()).toBe(true);
});

it("coalesces a burst of live commits and renders only the current retained directory", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const readPage = vi
    .fn()
    .mockResolvedValueOnce({ page: { events: [artifact(0), artifact(1)], nextCursor: "old-tail" } })
    .mockResolvedValueOnce({ page: { events: [artifact(0, { revision: 2 })], nextCursor: null } });
  const release = vi.fn().mockResolvedValue(undefined);
  await mountArtifacts((sessionId) =>
    createSessionArtifactReader({ sessionId, readPage, release }),
  );
  expect(wrapper.get('[data-id="animation-1"]').exists()).toBe(true);
  for (let index = 0; index < 100; index++) notifySessionArtifactChange("session-one");
  expect(readPage).toHaveBeenCalledOnce();
  await vi.runOnlyPendingTimersAsync();
  await flushPromises();
  expect(readPage).toHaveBeenCalledTimes(2);
  expect(wrapper.find('[data-id="animation-1"]').exists()).toBe(false);
  expect(wrapper.get('[data-id="animation-0"]').attributes("data-revision")).toBe("2");
  expect(release).toHaveBeenCalledExactlyOnceWith({ sessionId: "session-one", cursor: "old-tail" });
});

it("bounds refreshes during sustained commits and reads the final state after they stop", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  const next = vi.fn().mockResolvedValue({ events: [], nextCursor: "tail" });
  const dispose = vi.fn().mockResolvedValue(undefined);
  await mountArtifacts(() => ({ next, dispose }));
  for (let index = 0; index < 99; index++) {
    notifySessionArtifactChange("session-one");
    await vi.advanceTimersByTimeAsync(100);
  }
  expect(next).toHaveBeenCalledTimes(2);
  expect(dispose).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(next).toHaveBeenCalledTimes(3);
  expect(dispose).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(10000);
  expect(next).toHaveBeenCalledTimes(3);
});

it("reopens retained artifact history when the same session generation changes", async () => {
  await mountArtifacts();
  generation.value = 2;
  await flushPromises();
  expect(readers).toHaveLength(2);
  expect(readers[0].dispose).toHaveBeenCalledOnce();
  expect(readers[1].next).toHaveBeenCalledOnce();
  await wrapper.get('[data-testid="session-artifact-panel-reset"]').trigger("click");
  expect(wrapper.get(".test-animation-card").attributes("data-resize-revision")).toBe("1");
  await flushPromises();
  expect(readers).toHaveLength(2);
});

it("opens a newly persisted session directory without a history generation and retires it on logout", async () => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  ownerId.value = null;
  generation.value = null;
  await mountArtifacts();
  expect(readers).toHaveLength(0);
  ownerId.value = "account-one";
  await flushPromises();
  expect(readers).toHaveLength(1);
  expect(wrapper.find('[data-id="animation-0"]').exists()).toBe(true);
  notifySessionArtifactChange("session-one");
  await vi.runOnlyPendingTimersAsync();
  expect(readers).toHaveLength(2);
  ownerId.value = null;
  await flushPromises();
  expect(readers[0].dispose).toHaveBeenCalledOnce();
  expect(readers[1].dispose).toHaveBeenCalledOnce();
  expect(readers).toHaveLength(2);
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
  notifySessionArtifactChange("session-one");
  complete({ page: { events: [artifact(0)], nextCursor: "old-tail" } });
  await flushPromises();
  expect(wrapper.find(panelSelector).exists()).toBe(false);
  expect(release).toHaveBeenCalledExactlyOnceWith({ sessionId: "session-one", cursor: "old-tail" });
});

it("opens an empty session panel when a committed artifact becomes available", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const next = vi
    .fn()
    .mockResolvedValueOnce({ events: [], nextCursor: null })
    .mockResolvedValueOnce({ events: [artifact(0)], nextCursor: null });
  const createReader = vi.fn(() => ({ next, dispose: vi.fn().mockResolvedValue(undefined) }));
  await mountArtifacts(createReader);
  expect(wrapper.find(panelSelector).exists()).toBe(false);
  notifySessionArtifactChange("session-one");
  await vi.runOnlyPendingTimersAsync();
  await flushPromises();
  expect(wrapper.find(panelSelector).exists()).toBe(true);
  expect(next).toHaveBeenCalledTimes(2);
});

it("reads one page on open and continues sparse history only on explicit request", async () => {
  const next = vi
    .fn()
    .mockResolvedValueOnce({ events: [], nextCursor: "discovery" })
    .mockResolvedValueOnce({ events: [], nextCursor: "still-discovering" })
    .mockResolvedValueOnce({ events: [artifact(0)], nextCursor: "tail" })
    .mockResolvedValueOnce({ events: [artifact(1)], nextCursor: null });
  const dispose = vi.fn().mockResolvedValue(undefined);
  await mountArtifacts(() => ({ next, dispose }));
  expect(next).toHaveBeenCalledOnce();
  const toggle = wrapper.get('[data-testid="session-artifact-panel-toggle"]');
  await toggle.trigger("click");
  expect(wrapper.findComponent(CharacterSessionArtifacts).exists()).toBe(false);
  expect(dispose).not.toHaveBeenCalled();
  await toggle.trigger("click");
  expect(next).toHaveBeenCalledOnce();
  await wrapper.get("button.noobot-action-btn").trigger("click");
  await flushPromises();
  expect(next).toHaveBeenCalledTimes(2);
  expect(wrapper.findAll(".test-animation-card")).toHaveLength(0);
  await wrapper.get("button.noobot-action-btn").trigger("click");
  await flushPromises();
  expect(next).toHaveBeenCalledTimes(3);
  expect(wrapper.findAll(".test-animation-card")).toHaveLength(1);
  await wrapper.get("button.noobot-action-btn").trigger("click");
  await flushPromises();
  expect(next).toHaveBeenCalledTimes(4);
  expect(wrapper.findAll(".test-animation-card")).toHaveLength(2);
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
