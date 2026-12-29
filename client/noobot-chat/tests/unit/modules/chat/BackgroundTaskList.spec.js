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
  health: "healthy",
  operation: "idle",
  availableActions: ["stop", "reconcile"],
  revision: 1,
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
    props: { tasks: [task], directory: { detail, describe: () => "" }, manage },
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
  it("runs the elapsed clock only while tasks are running", async () => {
    vi.useFakeTimers();
    const before = vi.getTimerCount();
    const wrapper = view(false, vi.fn());
    try {
      expect(vi.getTimerCount()).toBe(before + 1);
      await wrapper.setProps({ tasks: [{ ...task, status: "succeeded", settledAt: 10 }] });
      expect(vi.getTimerCount()).toBe(before);
      await wrapper.setProps({ tasks: [task] });
      expect(vi.getTimerCount()).toBe(before + 1);
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });
  it("shows concurrent status dimensions and only the actions granted by the server", async () => {
    const row = {
      ...task,
      revision: 3,
      operation: "stop_failed",
      health: "overdue",
      availableActions: ["view_output", "retry_stop", "force_stop", "reconcile"],
      latestOutput: "worker running",
      progress: { completed: 3, total: 5 },
    };
    const detail = vi.fn(async () => row);
    const wrapper = view(true, detail);
    try {
      await wrapper.setProps({ tasks: [row] });
      const button = wrapper.get(".task-open");
      for (const status of ["stop_failed", "running", "overdue"])
        expect(button.text()).toContain("message.taskStates." + status);
      expect(button.text()).not.toContain(row.taskId);
      expect(button.text()).toContain("worker running");
      expect(button.get("progress").attributes("value")).toBe("3");
      await button.trigger("click");
      await flushPromises();
      expect(wrapper.findAll(".confirm")).toHaveLength(2);
      expect(wrapper.get(".task-actions").text()).toContain("force_stop");
      await wrapper.findAll(".confirm")[1].trigger("click");
      await flushPromises();
      expect(detail).toHaveBeenLastCalledWith(row, "force_stop");
      await wrapper.setProps({
        tasks: [{ ...row, revision: 4, availableActions: ["view_output"] }],
      });
      await flushPromises();
      expect(wrapper.find(".task-actions").exists()).toBe(false);
      const back = new Promise((resolve) =>
        window.addEventListener("popstate", resolve, { once: true }),
      );
      history.back();
      await back;
      await flushPromises();
    } finally {
      wrapper.unmount();
    }
  });
  it("shows the operation and distinguishes an unconfirmed stop", async () => {
    const row = {
      ...task,
      status: "unknown",
      operation: "stop_failed",
      health: "disconnected",
      reason: "missing",
      availableActions: ["reconcile"],
    };
    const wrapper = view(true, vi.fn());
    try {
      await wrapper.setProps({
        tasks: [row],
        directory: {
          describe: () => "npm run test",
          detail: async () => ({
            ...row,
            content: "npm run test",
            changes: [{ status: "stopping", revision: 2, occurredAt: 4 }],
          }),
        },
      });
      expect(wrapper.get("strong").text()).toBe("npm run test");
      await wrapper.get("button").trigger("click");
      await flushPromises();
      expect(wrapper.get("pre").text()).toBe("npm run test");
      expect(wrapper.get('[role="status"]').text()).toContain("missing");
      expect(wrapper.find(".confirm").exists()).toBe(false);
      const back = new Promise((resolve) =>
        window.addEventListener("popstate", resolve, { once: true }),
      );
      history.back();
      await back;
      await flushPromises();
    } finally {
      wrapper.unmount();
    }
  });

  it("source-turn artifacts expose details without a termination action", async () => {
    const detail = vi.fn(async () => ({ ...task, result: null }));
    const wrapper = view(false, detail);
    try {
      expect(wrapper.findAll("button")).toHaveLength(1);
      expect(detail).not.toHaveBeenCalled();
      await wrapper.get("button").trigger("click");
      await flushPromises();
      expect(detail).toHaveBeenCalledExactlyOnceWith(task);
      expect(wrapper.get(".task-technical").text()).toContain("source-turn");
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
      revision: 3,
      availableActions: ["archive"],
      settledAt: 4,
      output: { stdout: "late output" },
      result: { output: { ok: true } },
    };
    const detail = vi.fn(async (_task, terminate) =>
      terminate
        ? {
            ...task,
            revision: 2,
            operation: "stop_failed",
            availableActions: ["retry_stop"],
            result: {},
          }
        : { ..._task, output: { stdout: "late output" } },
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
      expect(wrapper.find(".confirm").exists()).toBe(false);
      await flushPromises();
      expect(wrapper.find(".confirm").exists()).toBe(false);
      expect(wrapper.get(".task-final").text()).toContain('"ok": true');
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
