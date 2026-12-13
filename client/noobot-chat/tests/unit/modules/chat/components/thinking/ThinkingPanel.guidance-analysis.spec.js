/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import { flushPromises } from "@vue/test-utils";
import BaseNoteBlock from "../../../../../../src/shared/ui/BaseNoteBlock.vue";
import { projectThinkingTimeline } from "@noobot/event-protocol/thinking-detail-projection";
import { EXTENSION_POINTS } from "@noobot/plugin-protocol/frontend";
import { ACTIVITY_KIND } from "@noobot/event-protocol/message-event";
import {
  clearExtensionRegistry,
  contributeExtension,
} from "../../../../../../src/extensions/extension-registry.js";
import { activate as activateHarnessFrontend } from "../../../../../../../../plugin/noobot-plugin-harness/frontend/index.js";
import { canonicalActivityFact, mountThinkingPanel } from "./ThinkingPanel.test-helpers.js";

function activity(eventId, sequence, event, output, extra = {}) {
  const eventType = event === "model_analysis_delta" ? "model_analysis_delta" : "thinking";
  return canonicalActivityFact({
    eventId,
    sequence,
    eventType,
    activityKind: eventType === "thinking" ? event : "main_model_analysis",
    text: output,
    ...extra,
  });
}

async function registerGuidanceRenderer() {
  await activateHarnessFrontend({
    extensionPoints: EXTENSION_POINTS,
    contributeExtension: (point, contribution) =>
      contributeExtension(point, { ...contribution, pluginId: "harness" }),
  });
}

async function mountGuidanceDetails(messages) {
  const messageItem = { ...messages[0], dialogProcessId: "dialog-g" };
  const wrapper = mountThinkingPanel(messageItem, {
    variant: "details",
    allMessages: messages,
    fetchThinkingDetail: async () => ({
      messageItem: {
        ...messageItem,
        ...projectThinkingTimeline(messages, { turnScopeId: messageItem.turnScopeId }),
      },
      page: {
        generation: 1,
        messageCount: messages.length,
        after: 0,
        count: messages.length,
        nextCursor: null,
      },
    }),
    releaseThinkingDetail: async () => {},
  });
  await flushPromises();
  return wrapper;
}

describe("ThinkingPanel canonical analysis timeline", () => {
  beforeEach(async () => {
    localStorage.clear();
    await registerGuidanceRenderer();
  });
  afterEach(() => {
    vi.useRealTimers();
    clearExtensionRegistry();
  });

  it("shows another result while analysis playback is frozen and the draft is open", async () => {
    vi.useFakeTimers();
    const draft = activity("draft", 1, "guidance_analysis", "正文".repeat(10000), {
      activityId: "one",
      authorityPosition: null,
    });
    const result = activity("result", 2, "model_analysis_delta", "模型终稿", { activityId: "two" });
    const message = (...activityTimeline) => ({
      role: "assistant",
      pending: true,
      activityTimeline,
    });
    const wrapper = mountThinkingPanel(
      message(draft),
      { runtime: { running: true, terminal: false } },
      { stubs: { BaseNoteBlock } },
    );
    try {
      const contents = () => wrapper.findAll(".thinking-analysis-block pre").map((el) => el.text());
      await wrapper.setProps({ messageItem: message(draft, result) });
      expect(contents()).toEqual(["", result.text]);
      const final = activity("final", 3, "guidance_analysis", "引导终稿", { activityId: "one" });
      await wrapper.setProps({ messageItem: message(final, result) });
      expect(contents()).toEqual([final.text, result.text]);
      vi.advanceTimersByTime(500);
      expect(contents()).toEqual([final.text, result.text]);
    } finally {
      wrapper.unmount();
    }
  });

  it.each(["guidance_analysis", "model_analysis_delta"])(
    "commits %s and accepts the next activity without advancing the animation clock",
    async (kind) => {
      vi.useFakeTimers();
      const first = activity("first", 1, kind, "短", { activityId: "one" });
      const second = activity("second", 2, kind, "正文".repeat(10000), { activityId: "two" });
      const message = (...activityTimeline) => ({
        role: "assistant",
        pending: true,
        activityTimeline,
      });
      const wrapper = mountThinkingPanel(
        message({ ...first, authorityPosition: null }),
        { runtime: { running: true, terminal: false } },
        { stubs: { BaseNoteBlock } },
      );
      try {
        const content = () => wrapper.get(".thinking-analysis-block pre").element.textContent;
        expect(content()).toBe("");
        await wrapper.setProps({ messageItem: message(first) });
        expect(content()).toBe(first.text);
        await wrapper.setProps({
          messageItem: message(first, { ...second, authorityPosition: null }),
        });
        expect(content()).toBe("");
        await wrapper.setProps({ messageItem: message(first, second) });
        expect(content()).toBe(second.text);
        vi.advanceTimersByTime(500);
        expect(content()).toBe(second.text);
      } finally {
        wrapper.unmount();
      }
    },
  );

  it.each(["guidance_analysis", "model_analysis_delta"])(
    "paces %s deltas and flushes the committed activity while the turn is running",
    async (kind) => {
      vi.useFakeTimers();
      const message = (output, committed = false) => {
        const fact = activity("analysis", 1, kind, output, { activityId: "stream" });
        return {
          role: "assistant",
          pending: true,
          activityTimeline: [committed ? fact : { ...fact, authorityPosition: null }],
        };
      };
      const wrapper = mountThinkingPanel(
        message("初"),
        { runtime: { running: true, terminal: false } },
        { stubs: { BaseNoteBlock } },
      );
      try {
        const content = () => wrapper.get(".thinking-analysis-block pre").element.textContent;
        vi.advanceTimersByTime(64);
        expect(content()).toBe("");
        vi.advanceTimersByTime(160);
        expect(content()).toBe("初");
        await wrapper.setProps({ messageItem: message("初续") });
        vi.advanceTimersByTime(16);
        expect(content()).toBe("初续");
        const output = "初" + "连续增量".repeat(100);
        await wrapper.setProps({ messageItem: message(output) });
        vi.advanceTimersByTime(32);
        expect(content().length).toBeGreaterThan(1);
        expect(content().length).toBeLessThan(output.length);
        expect(output.startsWith(content())).toBe(true);
        const shown = content().length;
        const prefix = "改".repeat(shown - 1) + "😀";
        const revised = prefix + "后续".repeat(300);
        await wrapper.setProps({ messageItem: message(revised) });
        expect(content()).toBe(prefix);
        vi.advanceTimersByTime(32);
        expect(content().length).toBeGreaterThan(prefix.length);
        expect(content().length).toBeLessThan(revised.length);
        expect(revised.startsWith(content())).toBe(true);
        const final = "修正" + "全文".repeat(1200);
        await wrapper.setProps({ messageItem: message(final, true) });
        expect(content()).toBe(final);
        vi.advanceTimersByTime(400);
        expect(content()).toBe(final);
      } finally {
        wrapper.unmount();
      }
    },
  );

  it("renders model analysis without any content item renderer", () => {
    clearExtensionRegistry();
    const wrapper = mountThinkingPanel(
      {
        role: "assistant",
        pending: true,
        activityTimeline: [
          activity("guidance-1", 1, "guidance_analysis", "guidance text", {
            purpose: "guidance",
            pluginFlow: "analysis",
            chain: "auxiliary",
          }),
          activity("model-1", 2, "model_analysis_delta", "host model analysis"),
        ],
      },
      { runtime: { running: true, terminal: false } },
    );
    expect(wrapper.text()).not.toContain("Guidance Analysis");
    expect(wrapper.text()).not.toContain("guidance text");
    expect(wrapper.text()).toContain("host model analysis");
  });

  it("renders latest guidance and model analysis from one activity timeline", () => {
    const wrapper = mountThinkingPanel(
      {
        role: "assistant",
        pending: true,
        activityTimeline: [
          activity("guidance-1", 1, "guidance_analysis", "old guidance", {
            purpose: "guidance",
            pluginFlow: "analysis",
            chain: "auxiliary",
          }),
          activity("guidance-2", 2, "guidance_analysis", "latest guidance", {
            purpose: "guidance",
            pluginFlow: "analysis",
            chain: "auxiliary",
          }),
          activity("model-1", 3, "model_analysis_delta", "canonical model analysis"),
        ],
      },
      { runtime: { running: true, terminal: false } },
    );
    expect(wrapper.text()).toContain("Guidance Analysis");
    expect(wrapper.text()).toContain("latest guidance");
    expect(wrapper.text()).not.toContain("old guidance");
    expect(wrapper.text()).toContain("Model Analysis");
    expect(wrapper.text()).toContain("canonical model analysis");
  });

  it("reacts to activity increments after a running-session refresh", async () => {
    const messageItem = {
      role: "assistant",
      pending: true,
      activityTimeline: [
        activity("guidance-1", 1, "guidance_analysis", "before refresh", {
          purpose: "guidance",
          pluginFlow: "analysis",
          chain: "auxiliary",
        }),
      ],
    };
    const wrapper = mountThinkingPanel(messageItem, {
      runtime: { running: true, terminal: false },
    });
    await wrapper.setProps({
      messageItem: {
        ...messageItem,
        activityTimeline: [
          ...messageItem.activityTimeline,
          activity("guidance-2", 2, "guidance_analysis", "after refresh", {
            purpose: "guidance",
            pluginFlow: "analysis",
            chain: "auxiliary",
          }),
        ],
      },
    });
    expect(wrapper.text()).toContain("after refresh");
    expect(wrapper.text()).not.toContain("before refresh");
  });

  it("projects analysis independently from a large execution timeline", () => {
    const toolTimeline = Array.from({ length: 2000 }, (_, index) => ({
      key: `call:tool-${index}`,
      toolCallId: `tool-${index}`,
      tool: "read_file",
      args: { filePath: `docs/tool-${index}.md` },
      riskLevel: "",
      status: "running",
      call: {
        eventId: `tool-event-${index}`,
        sequence: index + 1,
        sequenceScopeId: "model-message-1",
        sequenceDomain: "message-event",
        authority: "authoritative",
        timestamp: `2026-07-25T01:00:00.${String(index % 1000).padStart(3, "0")}Z`,
      },
    }));
    const wrapper = mountThinkingPanel(
      {
        role: "assistant",
        pending: true,
        toolTimeline,
        activityTimeline: [
          activity(
            "guidance-fast",
            2001,
            "guidance_analysis",
            "analysis without tool-window dependency",
            {
              purpose: "guidance",
              pluginFlow: "analysis",
              chain: "auxiliary",
            },
          ),
        ],
      },
      { runtime: { running: true, terminal: false } },
    );

    expect(wrapper.text()).toContain("analysis without tool-window dependency");
  });

  it("does not infer guidance from plugin capability responses", () => {
    const wrapper = mountThinkingPanel({
      role: "assistant",
      pending: true,
      activityTimeline: [
        activity("plugin-1", 1, "plugin_capability_response", "must stay hidden", {
          purpose: "guidance",
          pluginFlow: "analysis",
          chain: "auxiliary",
        }),
      ],
    });
    expect(wrapper.text()).not.toContain("Guidance Analysis");
    expect(wrapper.findAll(".execution-log-line")).toHaveLength(0);
    expect(wrapper.text()).not.toContain("must stay hidden");
  });

  function roundMessages(activityTimeline) {
    const base = { role: "assistant", sessionId: "session-g", turnScopeId: "turn-g" };
    return [
      { ...base, messageUid: "assistant-g-1", activityTimeline },
      { ...base, messageUid: "assistant-g-2", activityTimeline: [] },
    ];
  }

  function contentKinds(wrapper) {
    return wrapper
      .findAll("[data-thinking-content-kind]")
      .map((node) => node.attributes("data-thinking-content-kind"));
  }

  it("interleaves guidance analyses with host content in the details timeline", async () => {
    const messages = roundMessages([
      activity("host-1", 1, ACTIVITY_KIND.MODEL_ANALYSIS, "host thinking text"),
      activity("guidance-1", 2, "guidance_analysis", "first guidance"),
      activity("host-2", 3, ACTIVITY_KIND.MODEL_ANALYSIS, "later host thinking"),
      activity("guidance-2", 4, "guidance_analysis", "second guidance"),
    ]);
    const wrapper = await mountGuidanceDetails(messages);
    expect(contentKinds(wrapper)).toEqual([
      "thinking",
      "guidance_analysis",
      "thinking",
      "guidance_analysis",
    ]);
    const guidance = wrapper.findAll('[data-thinking-content-kind="guidance_analysis"]');
    expect(guidance[0].text()).toContain("Guidance Analysis");
    expect(guidance[0].text()).toContain("first guidance");
    expect(guidance[1].text()).toContain("second guidance");
    const hostItems = wrapper.findAll('[data-thinking-content-kind="thinking"]');
    expect(hostItems[0].text()).not.toContain("Guidance Analysis");
  });

  it("shows only the injected message when guidance was relayed with the same correlation", async () => {
    const base = { sessionId: "session-g", turnScopeId: "turn-g" };
    const messages = [
      {
        ...base,
        role: "assistant",
        messageUid: "assistant-g-1",
        activityTimeline: [
          activity("guidance-relayed", 1, "guidance_analysis", "relayed guidance", {
            relayCorrelationId: "rc-1",
          }),
          activity("guidance-kept", 2, "guidance_analysis", "unrelayed guidance", {
            relayCorrelationId: "rc-2",
          }),
        ],
      },
      {
        ...base,
        role: "user",
        type: "message",
        messageUid: "injected-g-1",
        injectedMessage: true,
        injectedBy: "harness",
        relayCorrelationId: "rc-1",
        content: "relayed guidance",
      },
      { ...base, role: "assistant", messageUid: "assistant-g-2", activityTimeline: [] },
    ];
    const wrapper = await mountGuidanceDetails(messages);
    expect(contentKinds(wrapper).sort()).toEqual(["guidance_analysis", "injected_message"]);
    const guidance = wrapper.findAll('[data-thinking-content-kind="guidance_analysis"]');
    expect(guidance).toHaveLength(1);
    expect(guidance[0].text()).toContain("unrelayed guidance");
    expect(wrapper.find('[data-thinking-content-kind="injected_message"]').text()).toContain(
      "relayed guidance",
    );
  });

  it("hides plugin items and their count when no renderer is registered", async () => {
    clearExtensionRegistry();
    const messages = roundMessages([
      activity("host-1", 1, ACTIVITY_KIND.MODEL_ANALYSIS, "host thinking text"),
      activity("guidance-1", 2, "guidance_analysis", "hidden guidance"),
    ]);
    const wrapper = await mountGuidanceDetails(messages);
    expect(contentKinds(wrapper)).toEqual(["thinking"]);
    expect(wrapper.text()).toContain("host thinking text");
    expect(wrapper.text()).not.toContain("hidden guidance");
    expect(wrapper.find('[data-thinking-content-kind="guidance_analysis"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("Thinking Content (1)");
  });

  it("recomputes renderable items when the plugin registers after mount", async () => {
    clearExtensionRegistry();
    const messages = roundMessages([
      activity("host-1", 1, ACTIVITY_KIND.MODEL_ANALYSIS, "host thinking text"),
      activity("guidance-1", 2, "guidance_analysis", "late guidance"),
    ]);
    const wrapper = await mountGuidanceDetails(messages);
    expect(wrapper.text()).not.toContain("late guidance");
    await registerGuidanceRenderer();
    await nextTick();
    expect(contentKinds(wrapper)).toEqual(["thinking", "guidance_analysis"]);
    expect(wrapper.text()).toContain("late guidance");
  });
});
