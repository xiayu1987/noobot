/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, it, expect, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { defineComponent } from "vue";
import BackgroundTaskList from "../../../../src/modules/chat/components/artifacts/BackgroundTaskList.vue";

vi.mock("../../../../src/shared/i18n/useLocale.js", () => ({
  useLocale: () => ({ translate: (key) => key }),
}));

const task = {
  taskId: "task-one",
  turnScopeId: "source-turn",
  toolName: "execute_script",
  status: "running",
  startedAt: 1,
  acceptedAt: 2,
  overdueAt: 3,
  settledAt: null,
};
const button = defineComponent({ template: "<button><slot /></button>" });
const confirm = defineComponent({
  emits: ["confirm"],
  template:
    '<div><slot name="reference" /><button class="confirm" @click="$emit(\'confirm\')">confirm</button></div>',
});
function view(manage, detail) {
  return mount(BackgroundTaskList, {
    props: { tasks: [task], directory: { detail }, manage },
    global: {
      stubs: {
        SideDrawer: { template: '<div role="dialog"><slot/><slot name="footer"/></div>' },
        ElButton: button,
        ElPopconfirm: confirm,
      },
    },
  });
}

describe("background task artifacts", () => {
  it("source-turn artifacts expose details without a termination action", async () => {
    const detail = vi.fn(async () => ({ ...task, result: null }));
    const wrapper = view(false, detail);
    try {
      expect(wrapper.findAll("button")).toHaveLength(1);
      expect(detail).not.toHaveBeenCalled();
      await wrapper.get("button").trigger("click");
      await flushPromises();
      expect(detail).toHaveBeenCalledExactlyOnceWith(task);
      expect(wrapper.get("section").text()).toContain("source-turn");
      expect(wrapper.find(".confirm").exists()).toBe(false);
      expect(new URL(location.href).searchParams.get("overlay")).toBe("background-task");
      const back = new Promise((resolve) =>
        window.addEventListener("popstate", resolve, { once: true }),
      );
      history.back();
      await back;
      await flushPromises();
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false);
      expect(new URL(location.href).searchParams.has("overlay")).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it("session artifacts terminate after confirmation and display late results", async () => {
    const succeeded = {
      ...task,
      status: "succeeded",
      settledAt: 4,
      result: { stdout: "late output" },
    };
    const detail = vi.fn(async (_task, terminate) =>
      terminate ? { ...task, status: "cancelled", result: {} } : succeeded,
    );
    const wrapper = view(true, detail);
    try {
      expect(detail).not.toHaveBeenCalled();
      await wrapper.get("button").trigger("click");
      await flushPromises();
      expect(detail).toHaveBeenCalledExactlyOnceWith(task);
      expect(wrapper.get("pre").text()).toContain("late output");
      await wrapper.get(".confirm").trigger("click");
      await flushPromises();
      expect(detail).toHaveBeenLastCalledWith(task, true);
      await wrapper.setProps({ tasks: [succeeded] });
      await flushPromises();
      expect(wrapper.find(".confirm").exists()).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it("surfaces detail errors and discards results for an unselected task", async () => {
    const pending = Promise.withResolvers();
    const detail = vi
      .fn()
      .mockRejectedValueOnce(new Error("detail unavailable"))
      .mockReturnValueOnce(pending.promise);
    const wrapper = view(false, detail);
    try {
      await wrapper.get("button").trigger("click");
      await flushPromises();
      expect(wrapper.get('[role="alert"]').text()).toBe("detail unavailable");
      await wrapper.get("button").trigger("click");
      await wrapper.get("button").trigger("click");
      await wrapper.setProps({ tasks: [] });
      pending.resolve({ ...task, result: { stdout: "stale" } });
      await flushPromises();
      expect(wrapper.find("section").exists()).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });
});
