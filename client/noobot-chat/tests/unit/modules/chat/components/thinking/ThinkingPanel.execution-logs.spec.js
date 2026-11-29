/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountThinkingPanel } from "./ThinkingPanel.test-helpers.js";
import {
  compactThinkingToolEvent,
  projectTaskCheckReceipt,
} from "@noobot/event-protocol/tool-timeline";
import {
  preferProjectedTaskCheck,
  selectLatestTaskCheckReceipt,
  selectTaskCheckReceipts,
} from "../../../../../../src/modules/chat/runtime/engine/toolTimeline.js";
import { clearTurnUiState } from "../../../../../../src/modules/chat/runtime/engine/turnUiStore.js";
import { thinkingToolEvents } from "../../../../helpers/toolTimelineFixture.js";

function toolTimeline(count = 1, prefix = "cmd") {
  return Array.from({ length: count }, (_, index) => {
    const sequence = index * 2 + 1;
    const toolCallId = `call-${index + 1}`;
    const timestamp = `2026-07-25T01:00:${String(index).padStart(2, "0")}.000Z`;
    return {
      key: `call:${toolCallId}`,
      toolCallId,
      tool: "execute",
      status: "completed",
      args: { command: `${prefix}-${index + 1}` },
      result: { ok: true, output: `output-${index + 1}` },
      call: {
        eventId: `call-event-${index + 1}`,
        sequence,
        sequenceScopeId: "message-1",
        sequenceDomain: "message-event",
        authority: "authoritative",
        timestamp,
      },
      success: true,
      resultEvent: {
        eventId: `result-event-${index + 1}`,
        sequence: sequence + 1,
        sequenceScopeId: "message-1",
        sequenceDomain: "message-event",
        authority: "authoritative",
        timestamp,
      },
    };
  });
}

function taskCheckTimeline(abstract = "目标未漂移") {
  const output = JSON.stringify({
    toolName: "task_check",
    ok: true,
    protocolVersion: 1,
    summary: {
      state: "CONTINUE",
      abstract,
      nextAction: "继续验证",
      contentHash: `sha256:${"a".repeat(64)}`,
    },
  });
  return [
    {
      key: "call:task-check-1",
      toolCallId: "task-check-1",
      tool: "task_check",
      status: "completed",
      success: true,
      args: { checkContent: "NOOBOT_TASK_CHECK/1" },
      result: output,
      call: {
        eventId: "task-check-call-event",
        sequence: 1,
        sequenceScopeId: "message-task-check",
        sequenceDomain: "message-event",
        authority: "authoritative",
      },
      resultEvent: {
        eventId: "task-check-result-event",
        sequence: 2,
        sequenceScopeId: "message-task-check",
        sequenceDomain: "message-event",
        authority: "authoritative",
        timestamp: "2026-08-07T06:16:13.004Z",
      },
    },
  ];
}

describe("ThinkingPanel canonical execution timeline", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => vi.useRealTimers());

  it("renders persisted canonical tool facts after reload", () => {
    const wrapper = mountThinkingPanel({
      role: "assistant",
      pending: false,
      toolTimeline: toolTimeline(1),
      toolEvents: thinkingToolEvents(toolTimeline(1)),
    });
    const rows = wrapper.findAll(".execution-log-line");
    expect(
      rows.map((line) => [line.text().split("{")[0], line.attributes("data-status-key")]),
    ).toEqual([
      ["execute · cmd-1", undefined],
      ["execute", "message.executionStatusCompleted"],
    ]);
    expect(wrapper.findAll(".execution-log-detail")).toHaveLength(0);
  });

  it("renders the latest strict task_check receipt as a dedicated thinking block", () => {
    const wrapper = mountThinkingPanel(
      {
        role: "assistant",
        pending: true,
        toolTimeline: taskCheckTimeline("当前目标清晰且没有偏移"),
      },
      { variant: "details" },
    );
    const block = wrapper.find('[data-thinking-block="task-check"]');
    expect(block.exists()).toBe(true);
    expect(block.text()).toContain("Task Check");
    expect(block.text()).toContain("1. Task Check · 2026-08-07T06:16:13.004Z");
    expect(block.text()).toContain("当前目标清晰且没有偏移");
    expect(block.text()).not.toContain("guidance_analysis_response");
  });

  it("rejects a successful task_check result that violates the canonical receipt", () => {
    const timeline = taskCheckTimeline();
    const payload = JSON.parse(timeline[0].result);
    payload.summary.details = "not allowed in receipt";
    timeline[0].result = JSON.stringify(payload);
    expect(() => selectTaskCheckReceipts({ toolTimeline: timeline })).toThrow(
      /NOOBOT_TASK_CHECK\/1 receipt/,
    );
  });

  it("reacts to canonical timeline increments after refresh", async () => {
    const messageItem = {
      role: "assistant",
      pending: true,
      toolTimeline: toolTimeline(1),
      toolEvents: thinkingToolEvents(toolTimeline(1)),
    };
    const wrapper = mountThinkingPanel(messageItem, {
      runtime: { running: true, terminal: false },
    });
    await wrapper.setProps({
      messageItem: {
        ...messageItem,
        toolTimeline: toolTimeline(2),
        toolEvents: thinkingToolEvents(toolTimeline(2)),
      },
    });
    const statusKeys = wrapper
      .findAll(".execution-log-line")
      .map((line) => line.attributes("data-status-key"));
    expect(statusKeys).toEqual(
      Array(2).fill([undefined, "message.executionStatusCompleted"]).flat(),
    );
  });

  it("keeps canonical tool detail expandable after a refreshed projection replaces the message", async () => {
    const initialMessage = {
      role: "assistant",
      sessionId: "session-detail-refresh",
      turnScopeId: "turn-detail-refresh",
      presentationMessageId: "presentation-detail-refresh",
      toolTimeline: toolTimeline(1, "canonical-detail"),
      toolEvents: thinkingToolEvents(toolTimeline(1, "canonical-detail")),
    };
    const wrapper = mountThinkingPanel(initialMessage);
    const firstToolRow = wrapper.findAll(".execution-log-line")[0];

    expect(firstToolRow.attributes("data-tool")).toBe("true");
    expect(firstToolRow.attributes("data-expandable")).toBe("true");
    expect(wrapper.findAll(".execution-log-detail")).toHaveLength(0);
    await firstToolRow.trigger("click");
    expect(wrapper.findAll(".execution-log-detail")).toHaveLength(1);
    expect(wrapper.find(".execution-log-detail").text()).toContain(
      '"command": "canonical-detail-1"',
    );

    await wrapper.setProps({
      messageItem: {
        ...initialMessage,
        toolTimeline: toolTimeline(1, "canonical-detail").map((entry) => ({
          ...entry,
          call: { ...entry.call, timestamp: "2026-08-01T12:00:00.000Z" },
        })),
      },
    });

    expect(wrapper.findAll(".execution-log-detail")).toHaveLength(1);

    clearTurnUiState(initialMessage);
    const refreshedWrapper = mountThinkingPanel({
      ...initialMessage,
      toolTimeline: toolTimeline(1, "canonical-detail"),
    });
    expect(refreshedWrapper.findAll(".execution-log-detail")).toHaveLength(0);
  });

  it("uses only canonical timelines even if removed legacy fields are present", async () => {
    const wrapper = mountThinkingPanel({
      role: "assistant",
      pending: false,
      sessionId: "canonical-session",
      turnScopeId: "canonical-turn",
      presentationMessageId: "canonical-presentation",
      toolTimeline: toolTimeline(1, "canonical"),
      toolEvents: thinkingToolEvents(toolTimeline(1, "canonical")),
      realtimeLogs: [{ event: "tool_call", text: "legacy-live" }],
      completedToolLogs: [{ event: "tool_result", text: "legacy-completed" }],
    });
    await wrapper.findAll(".execution-log-line")[0].trigger("click");
    expect(wrapper.find(".execution-log-detail").text()).toContain("canonical-1");
    expect(wrapper.text()).not.toContain("legacy-live");
    expect(wrapper.text()).not.toContain("legacy-completed");
  });

  it("selects the latest successful receipt by committed completion across scopes and snapshots", () => {
    const [earlier] = taskCheckTimeline("earlier completion");
    earlier.resultEvent = { ...earlier.resultEvent, authorityPosition: 20, sequence: 90 };
    const [latest] = taskCheckTimeline("latest completion");
    latest.call = { ...latest.call, authorityPosition: 10 };
    latest.resultEvent = {
      ...latest.resultEvent,
      authorityPosition: 21,
      eventId: "latest-result",
      sequenceScopeId: "next-message",
      sequence: 1,
    };
    const fact = (entry) => ({
      resultEvent: entry.resultEvent,
      receipt: projectTaskCheckReceipt(entry),
    });
    const latestTaskCheck = preferProjectedTaskCheck(fact(latest), fact(earlier));
    expect(selectLatestTaskCheckReceipt({ latestTaskCheck }).abstract).toBe("latest completion");
  });

  it("renders the latest ten tool events in message order, counting calls and results separately", async () => {
    const wrapper = mountThinkingPanel({
      role: "assistant",
      pending: false,
      sessionId: "window-session",
      turnScopeId: "window-turn",
      presentationMessageId: "window-presentation",
      toolTimeline: toolTimeline(12),
      toolEvents: thinkingToolEvents(toolTimeline(12)),
    });
    const rows = wrapper.findAll(".execution-log-line");
    expect(rows).toHaveLength(10);
    expect(
      wrapper.findAll("[data-tool-log-key]").map((row) => row.attributes("data-tool-log-key")),
    ).toEqual([
      "call-event-8",
      "result-event-8",
      "call-event-9",
      "result-event-9",
      "call-event-10",
      "result-event-10",
      "call-event-11",
      "result-event-11",
      "call-event-12",
      "result-event-12",
    ]);
    await rows[0].trigger("click");
    expect(wrapper.find(".execution-log-detail").text()).toContain('"command": "cmd-8"');
    await rows[1].trigger("click");
    expect(
      wrapper
        .findAll(".execution-log-detail")
        .map((detail) => detail.text())
        .join(" "),
    ).toContain('"output": "output-8"');
  });

  it("restores the same ten messages and a task check outside their window", () => {
    const [check] = taskCheckTimeline("最新检查摘要");
    check.call.authorityPosition = 1;
    check.resultEvent.authorityPosition = 2;
    const calls = toolTimeline(12);
    for (const [index, item] of calls.entries()) {
      item.call.authorityPosition = 2 * index + 3;
      item.resultEvent.authorityPosition = 2 * index + 4;
    }
    const message = {
      role: "assistant",
      latestTaskCheck: { resultEvent: check.resultEvent, receipt: projectTaskCheckReceipt(check) },
      toolTimeline: [check, ...calls],
      toolEvents: thinkingToolEvents([check, ...calls]),
    };
    const restored = {
      ...message,
      toolTimeline: [],
      toolEvents: message.toolEvents.map(compactThinkingToolEvent),
    };
    const expectedKeys = calls
      .slice(-5)
      .flatMap((item) => [item.call.eventId, item.resultEvent.eventId]);
    for (const item of [message, restored]) {
      const panel = mountThinkingPanel(item);
      expect(
        panel.findAll("[data-tool-log-key]").map((row) => row.attributes("data-tool-log-key")),
      ).toEqual(expectedKeys);
      expect(panel.get('[data-thinking-block="task-check"]').text()).toContain("最新检查摘要");
      panel.unmount();
    }
  });
});
