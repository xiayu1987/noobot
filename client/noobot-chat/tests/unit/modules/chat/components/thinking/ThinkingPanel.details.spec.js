/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import {
  compactThinkingTimeline,
  projectTaskCheckReceipt,
} from "@noobot/event-protocol/tool-timeline";
import { clearExtensionRegistry } from "../../../../../../src/extensions/extension-registry.js";
import { canonicalActivityFact, mountThinkingPanel } from "./ThinkingPanel.test-helpers.js";
import { projectThinkingTimeline } from "@noobot/event-protocol/thinking-detail-projection";

async function mountSnapshotPanel(messageItem, props = {}) {
  const identity = {
    sessionId: "session-details",
    dialogProcessId: "dialog-details",
    turnScopeId: "client-turn:details",
    ...messageItem,
  };
  const wrapper = mountThinkingPanel(identity, {
    variant: "details",
    userId: "user-1",
    fetchThinkingDetail: vi.fn(async (target) => ({
      messageItem: {
        ...identity,
        ...(props.allMessages === undefined
          ? {}
          : projectThinkingTimeline(props.allMessages, { turnScopeId: identity.turnScopeId })),
        sessionId: target.sessionId,
        dialogProcessId: target.dialogProcessId,
        turnScopeId: target.turnScopeId,
      },
      page: { generation: 1, messageCount: 1, after: 0, count: 1, nextCursor: null },
    })),
    releaseThinkingDetail: vi.fn(),
    ...props,
  });
  await flushPromises();
  return wrapper;
}

function toolTimeline() {
  return [
    {
      key: "call:call-1",
      toolCallId: "call-1",
      tool: "read_file",
      status: "completed",
      success: true,
      args: { filePath: "README.md" },
      result: JSON.stringify({
        ok: true,
        path: { view: "workspace", path: "README.md" },
        fileName: "README.md",
      }),
      call: {
        eventId: "call-1",
        sequence: 1,
        sequenceScopeId: "message-1",
        sequenceDomain: "message-event",
        authority: "authoritative",
        timestamp: "2026-07-29T01:00:00.000Z",
      },
      resultEvent: {
        eventId: "result-1",
        sequence: 2,
        sequenceScopeId: "message-1",
        sequenceDomain: "message-event",
        authority: "authoritative",
        timestamp: "2026-07-29T01:00:01.000Z",
      },
    },
  ];
}

function taskCheckTimeline(abstract = "verified current step") {
  return [
    {
      key: "call:task-check-1",
      toolCallId: "task-check-1",
      tool: "task_check",
      status: "completed",
      success: true,
      args: { checkContent: "NOOBOT_TASK_CHECK/1" },
      result: JSON.stringify({
        toolName: "task_check",
        ok: true,
        protocolVersion: 1,
        summary: {
          state: "CONTINUE",
          abstract,
          nextAction: "continue verification",
          contentHash: `sha256:${"a".repeat(64)}`,
        },
      }),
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
        timestamp: "2026-08-01T10:00:01.000Z",
      },
    },
  ];
}

function thinkingActivity(eventId, sequence, output) {
  return canonicalActivityFact({
    eventId,
    sequence,
    text: output,
  });
}

describe("ThinkingPanel canonical details", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => clearExtensionRegistry());

  it("opens restored details from a compact tool preview and renders history once the page arrives", async () => {
    const [check] = taskCheckTimeline();
    const identity = {
      role: "assistant",
      sessionId: "session-restored-check",
      dialogProcessId: "dialog-restored-check",
      turnScopeId: "client-turn:restored-check",
    };
    const { promise, resolve } = Promise.withResolvers();
    const fetchThinkingDetail = vi.fn(() => promise);
    const wrapper = mountThinkingPanel(
      {
        ...identity,
        hasThinkingDetails: true,
        latestTaskCheck: {
          resultEvent: check.resultEvent,
          receipt: projectTaskCheckReceipt(check),
        },
        toolTimeline: compactThinkingTimeline([check]),
      },
      { variant: "details", userId: "user-1", fetchThinkingDetail, releaseThinkingDetail: vi.fn() },
    );
    const block = '[data-thinking-block="task-check"]';
    expect(wrapper.find(block).exists()).toBe(false);
    await flushPromises();
    expect(fetchThinkingDetail).toHaveBeenCalledTimes(1);
    resolve({
      messageItem: { ...identity, toolTimeline: [check] },
      page: { generation: 1, messageCount: 1, after: 0, count: 1, nextCursor: null },
    });
    await flushPromises();
    expect(wrapper.get(block).text()).toContain("verified current step");
  });

  it("opens details from the published summary before loading the timeline", async () => {
    const wrapper = mountThinkingPanel({
      role: "assistant",
      turnScopeId: "turn-summary",
      hasThinkingDetails: true,
    });
    const button = wrapper.find("button");
    expect(button.exists()).toBe(true);
    await button.trigger("click");
    expect(wrapper.emitted("open-thinking-details")).toHaveLength(1);
    expect(wrapper.emitted("open-thinking-details")[0][0].messageItem).toBe(
      wrapper.props("messageItem"),
    );
  });

  it("uses the published total with a partial timeline", () => {
    const messageItem = {
      role: "assistant",
      turnScopeId: "turn-count",
      thinkingDetailCount: 20,
      thinkingDetailGeneration: 3,
      toolTimeline: toolTimeline(),
    };
    const wrapper = mountThinkingPanel(messageItem);

    expect(wrapper.vm.getThinkingDetailCount(messageItem)).toBe(20);
  });

  it("keeps the published detail total separate from the loaded execution count", async () => {
    const messageItem = {
      role: "assistant",
      turnScopeId: "turn-execution-count",
      thinkingDetailCount: 20,
      thinkingDetailGeneration: 1,
      toolTimeline: toolTimeline(),
    };
    const wrapper = await mountSnapshotPanel(messageItem);

    expect(wrapper.vm.getThinkingDetailCount(messageItem)).toBe(20);
    expect(wrapper.find(".tab-pane").attributes("data-label")).toBe("Execution Records (2)");
  });

  it("renders canonical call and result in details mode", async () => {
    const wrapper = await mountSnapshotPanel(
      { role: "assistant", toolTimeline: toolTimeline() },
      { variant: "details" },
    );
    expect(wrapper.findAll(".execution-log-line")).toHaveLength(2);
    expect(wrapper.findAll(".execution-log-detail")).toHaveLength(0);
    expect(
      wrapper.vm
        .groupExecutionLogs(wrapper.props("messageItem"))[0]
        .items.map((item) => item.detailValue),
    ).toEqual([toolTimeline()[0].args, toolTimeline()[0].result]);
    expect(wrapper.find(".thinking-detail-drawer").exists()).toBe(false);
  });

  it("uses the error presentation for failed tool results in details mode", async () => {
    const failedTimeline = toolTimeline();
    failedTimeline[0] = {
      ...failedTimeline[0],
      status: "failed",
      success: false,
      result: JSON.stringify({
        ok: false,
        error: "access denied",
        code: "RECOVERABLE_ACCESS_DENIED",
      }),
    };
    const wrapper = await mountSnapshotPanel(
      {
        role: "assistant",
        toolTimeline: failedTimeline,
      },
      { variant: "details" },
    );

    expect(wrapper.findAll(".execution-log-line.is-tool-result-failed")).toHaveLength(1);
  });

  it("renders available canonical details while the turn is running", () => {
    const wrapper = mountThinkingPanel(
      {
        role: "assistant",
        sessionId: "session-running-details",
        turnScopeId: "turn-running-details",
        pending: true,
        toolTimeline: toolTimeline(),
      },
      {
        variant: "details",
        runtime: { running: true, terminal: false },
      },
    );
    expect(wrapper.findAll(".execution-log-line")).toHaveLength(2);
  });

  it("keeps the mounted detail rows bounded for a long tool timeline", async () => {
    const entries = Array.from({ length: 1000 }, (_, index) => {
      const sequence = index * 2 + 1;
      const toolCallId = `long-call-${index}`;
      return {
        key: `call:${toolCallId}`,
        toolCallId,
        tool: "read_file",
        args: { filePath: `file-${index}.txt` },
        result: {
          ok: true,
          path: { view: "workspace", path: `file-${index}.txt` },
          fileName: `file-${index}.txt`,
        },
        call: {
          eventId: `long-call-event-${index}`,
          sequence,
          sequenceScopeId: "message-long",
          sequenceDomain: "message-event",
          authority: "authoritative",
        },
        success: true,
        resultEvent: {
          eventId: `long-result-event-${index}`,
          sequence: sequence + 1,
          sequenceScopeId: "message-long",
          sequenceDomain: "message-event",
          authority: "authoritative",
        },
      };
    });
    const messageItem = {
      role: "assistant",
      sessionId: "session-long-details",
      turnScopeId: "turn-long-details",
      toolTimeline: entries,
    };

    const wrapper = await mountSnapshotPanel(messageItem);
    const projectedCount = wrapper.vm.groupExecutionLogs(messageItem)[0].items.length;
    const mountedCount = wrapper.findAll(".execution-log-line").length;

    expect(projectedCount).toBe(2000);
    expect(mountedCount).toBeGreaterThan(0);
    expect(mountedCount).toBeLessThan(projectedCount);
  });

  it("resets the virtual scroll coordinate when the drawer switches turns", async () => {
    const firstMessage = {
      role: "assistant",
      sessionId: "session-scroll-reset",
      turnScopeId: "turn-scroll-first",
      toolTimeline: toolTimeline(),
    };
    const wrapper = await mountSnapshotPanel(firstMessage);
    const scrollBody = wrapper.find(".thinking-details-log-body").element;
    scrollBody.scrollTop = 320;

    await wrapper.setProps({
      messageItem: {
        ...wrapper.props("messageItem"),
        turnScopeId: "turn-scroll-second",
      },
    });
    await wrapper.vm.$nextTick();
    await flushPromises();

    expect(scrollBody.scrollTop).toBe(0);
    expect(wrapper.findAll(".execution-log-line")).toHaveLength(2);
  });

  it("synchronizes the virtual viewport when execution records become visible again", async () => {
    const entries = Array.from({ length: 100 }, (_, index) => {
      const timeline = toolTimeline()[0];
      return {
        ...timeline,
        key: `call:tab-call-${index}`,
        toolCallId: `tab-call-${index}`,
        call: {
          ...timeline.call,
          eventId: `tab-call-event-${index}`,
          sequence: index * 2 + 1,
          toolCallId: `tab-call-${index}`,
          log: { ...timeline.call.log, toolCallId: `tab-call-${index}` },
        },
        resultEvent: {
          ...timeline.resultEvent,
          eventId: `tab-result-event-${index}`,
          sequence: index * 2 + 2,
          toolCallId: `tab-call-${index}`,
          log: { ...timeline.resultEvent.log, toolCallId: `tab-call-${index}` },
        },
      };
    });
    const wrapper = await mountSnapshotPanel(
      {
        role: "assistant",
        sessionId: "session-tab-viewport",
        turnScopeId: "turn-tab-viewport",
        toolTimeline: entries,
        activityTimeline: [thinkingActivity("tab-thinking", 201, "thinking")],
      },
      { variant: "details" },
    );
    const scrollBody = wrapper.find(".thinking-details-log-body").element;
    Object.defineProperties(scrollBody, {
      clientHeight: { configurable: true, value: 360 },
      clientWidth: { configurable: true, value: 720 },
    });
    scrollBody.scrollTop = 640;
    await wrapper.find('.tab-button[data-name="thinking"]').trigger("click");
    scrollBody.scrollTop = 0;
    await wrapper.find('.tab-button[data-name="execution"]').trigger("click");
    await wrapper.vm.$nextTick();
    await wrapper.vm.$nextTick();

    const details = wrapper.findComponent({ name: "ThinkingPanelDetails" });
    expect(scrollBody.scrollTop).toBe(0);
    expect(details.vm.$.setupState.toolVirtualizer.getScrollOffset()).toBe(0);
    expect(wrapper.find('.tab-pane[data-name="execution"]').isVisible()).toBe(true);
    expect(wrapper.findAll(".execution-log-line").length).toBeGreaterThan(0);
  });

  it("toggles detail expansion using the stable session and turn identity", async () => {
    const messageItem = {
      role: "assistant",
      sessionId: "session-expand",
      turnScopeId: "turn-expand",
      toolTimeline: toolTimeline(),
    };
    const wrapper = await mountSnapshotPanel(messageItem);
    const group = wrapper.vm.groupExecutionLogs(wrapper.props("messageItem"))[0];
    const item = group.items[0];
    const key = wrapper.vm.getThinkingDetailItemKey(item);

    expect(wrapper.vm.isThinkingDetailExpanded(messageItem, key)).toBe(false);
    wrapper.vm.toggleThinkingDetailExpanded(messageItem, key);
    await wrapper.vm.$nextTick();
    expect(wrapper.vm.isThinkingDetailExpanded(messageItem, key)).toBe(true);
  });

  it("keeps expansion identity stable across refresh ordering and timestamp changes", async () => {
    const messageItem = {
      role: "assistant",
      sessionId: "session-expand-refresh",
      turnScopeId: "turn-expand-refresh",
      toolTimeline: toolTimeline(),
    };
    const wrapper = await mountSnapshotPanel(messageItem);
    const group = wrapper.vm.groupExecutionLogs(wrapper.props("messageItem"))[0];
    const item = group.items[0];
    const beforeRefreshKey = wrapper.vm.getThinkingDetailItemKey(item);
    const afterRefreshKey = wrapper.vm.getThinkingDetailItemKey({
      ...item,
      eventId: "replayed-result-id",
      ts: "2026-08-01T12:00:00.000Z",
    });

    expect(beforeRefreshKey).toBe("tool:call-1:call");
    expect(afterRefreshKey).toBe(beforeRefreshKey);
  });

  it("keeps a running tool detail expandable when replay assigns a new event id", async () => {
    const messageItem = {
      role: "assistant",
      sessionId: "session-running-refresh",
      turnScopeId: "turn-running-refresh",
      toolTimeline: toolTimeline(),
    };
    const wrapper = await mountSnapshotPanel(messageItem, {
      runtime: { running: true, terminal: false },
    });
    const group = wrapper.vm.groupExecutionLogs(wrapper.props("messageItem"))[0];
    const item = group.items[0];
    const beforeRefreshKey = wrapper.vm.getThinkingDetailItemKey(item);
    wrapper.vm.toggleThinkingDetailExpanded(messageItem, beforeRefreshKey);
    await wrapper.vm.$nextTick();
    const replayedItem = { ...item, eventId: "replayed-call-id" };
    const replayedKey = wrapper.vm.getThinkingDetailItemKey(replayedItem);
    expect(replayedKey).toBe(beforeRefreshKey);
    expect(wrapper.vm.isThinkingDetailExpanded(messageItem, replayedKey)).toBe(true);
  });

  it("uses the protocol tool identity when eventId is missing", () => {
    const wrapper = mountThinkingPanel(
      {
        role: "assistant",
        sessionId: "session-missing-event",
        turnScopeId: "turn-missing-event",
        toolTimeline: toolTimeline(),
      },
      { variant: "details" },
    );

    expect(
      wrapper.vm.getThinkingDetailItemKey({
        toolCallId: "call-without-event",
        event: "tool_call",
        ts: "now",
      }),
    ).toBe("tool:call-without-event:call");
  });

  it("renders canonical thinking detail content alongside canonical tool details", async () => {
    const messageItem = {
      role: "assistant",
      sessionId: "session-activity",
      turnScopeId: "turn-activity",
      toolTimeline: toolTimeline(),
      thinkingContentTimeline: [
        {
          contentId: "message:guidance-1",
          contentKind: "injected_message",
          sourceMessageUid: "guidance-1",
          text: "scoped guidance analysis",
          sequence: 1,
        },
      ],
    };
    const wrapper = await mountSnapshotPanel(messageItem, {
      variant: "details",
    });

    expect(wrapper.text()).toContain("scoped guidance analysis");
  });

  it("shows only the latest user interjection after the task check block", () => {
    const [check] = taskCheckTimeline();
    const wrapper = mountThinkingPanel({
      role: "assistant",
      sessionId: "session-interjection-panel",
      turnScopeId: "turn-interjection-panel",
      latestTaskCheck: { resultEvent: check.resultEvent, receipt: projectTaskCheckReceipt(check) },
      toolTimeline: [check],
      thinkingContentTimeline: [
        {
          contentId: "message:interjection-1",
          contentKind: "user_interjection",
          sourceMessageUid: "interjection-1",
          text: "first user interjection",
          timestamp: "2026-08-01T10:00:02.000Z",
          sequence: 1,
        },
        {
          contentId: "message:interjection-2",
          contentKind: "user_interjection",
          sourceMessageUid: "interjection-2",
          text: "latest user interjection",
          timestamp: "2026-08-01T10:00:03.000Z",
          sequence: 2,
        },
      ],
    });

    const taskCheck = wrapper.find('[data-thinking-block="task-check"]');
    const interjection = wrapper.find('[data-thinking-block="user-interjection"]');
    expect(taskCheck.exists()).toBe(true);
    expect(interjection.exists()).toBe(true);
    expect(interjection.text()).toContain("latest user interjection");
    expect(interjection.text()).not.toContain("first user interjection");
    expect(taskCheck.element.compareDocumentPosition(interjection.element)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("keeps an authoritative user interjection event in the projected round timeline", () => {
    const assistant = {
      role: "assistant",
      sessionId: "session-live-interjection",
      turnScopeId: "turn-live-interjection",
      pending: true,
      thinkingContentTimeline: [
        {
          contentId: "message:interjection-uid-command-live",
          contentKind: "user_interjection",
          sourceMessageUid: "interjection-uid-command-live",
          text: "display this accepted interjection immediately",
          timestamp: "2026-09-18T01:00:00.000Z",
          sequence: 1,
          sessionId: "session-live-interjection",
          dialogProcessId: "dialog-live-interjection",
          turnScopeId: "turn-live-interjection",
          presentationMessageId: "assistant-live-interjection",
        },
      ],
    };
    const wrapper = mountThinkingPanel(assistant, {
      allMessages: [
        {
          role: "user",
          sessionId: "session-live-interjection",
          turnScopeId: "turn-live-interjection",
          content: "original question",
        },
        assistant,
      ],
      runtime: { running: true, terminal: false },
    });

    const interjection = wrapper.find('[data-thinking-block="user-interjection"]');
    expect(interjection.exists()).toBe(true);
    expect(interjection.text()).toContain("display this accepted interjection immediately");
  });

  it("renders every user interjection in canonical timeline order in thinking details", async () => {
    const wrapper = await mountSnapshotPanel(
      {
        role: "assistant",
        sessionId: "session-interjection-details",
        turnScopeId: "turn-interjection-details",
        toolTimeline: toolTimeline(),
        thinkingContentTimeline: [
          {
            contentId: "event:analysis-before",
            contentKind: "thinking",
            sourceEventId: "analysis-before",
            text: "analysis before interjection",
            timestamp: "2026-08-01T10:00:01.000Z",
            sequence: 1,
          },
          {
            contentId: "message:interjection-first",
            contentKind: "user_interjection",
            sourceMessageUid: "interjection-first",
            text: "first ordered interjection",
            timestamp: "2026-08-01T10:00:02.000Z",
            sequence: 2,
          },
          {
            contentId: "event:analysis-after",
            contentKind: "model_analysis",
            sourceEventId: "analysis-after",
            text: "analysis after first interjection",
            timestamp: "2026-08-01T10:00:03.000Z",
            sequence: 3,
          },
          {
            contentId: "message:interjection-second",
            contentKind: "user_interjection",
            sourceMessageUid: "interjection-second",
            text: "second ordered interjection",
            timestamp: "2026-08-01T10:00:04.000Z",
            sequence: 4,
          },
        ],
      },
      { variant: "details" },
    );
    await wrapper.find('.tab-button[data-name="thinking"]').trigger("click");

    const detailText = wrapper.find('.tab-pane[data-name="thinking"]').text();
    const orderedContent = [
      "analysis before interjection",
      "first ordered interjection",
      "analysis after first interjection",
      "second ordered interjection",
    ];
    expect(orderedContent.every((content) => detailText.includes(content))).toBe(true);
    expect(orderedContent.map((content) => detailText.indexOf(content))).toEqual(
      [...orderedContent]
        .map((content) => detailText.indexOf(content))
        .sort((left, right) => left - right),
    );
    expect(detailText.match(/User Interjection/g)).toHaveLength(2);
  });

  it("renders persisted assistant content once without deriving detail content from activities", async () => {
    const content = "先确认当前真实状态。";
    const rootMessage = {
      messageUid: "final-source",
      presentationMessageId: "presentation-authoritative",
      role: "assistant",
      type: "message",
      sessionId: "session-authoritative-activity",
      turnScopeId: "turn-authoritative-activity",
    };
    const wrapper = await mountSnapshotPanel(rootMessage, {
      variant: "details",
      allMessages: [
        {
          messageUid: "assistant-tool-source",
          presentationMessageId: "presentation-authoritative",
          role: "assistant",
          type: "tool_call",
          sessionId: "session-authoritative-activity",
          turnScopeId: "turn-authoritative-activity",
          content,
          activityTimeline: [
            canonicalActivityFact({
              eventId: "evt-authoritative",
              eventType: "model_analysis_delta",
              text: content,
            }),
          ],
        },
        rootMessage,
      ],
    });

    expect(wrapper.findAll("article")).toHaveLength(1);
    expect(wrapper.findAll(".execution-log-line")).toHaveLength(0);
    expect(wrapper.text().match(new RegExp(content, "g"))).toHaveLength(1);
    expect(wrapper.text()).toContain("1. Model Analysis");
  });

  it("renders new non-control injected messages while a detail turn is running", async () => {
    const messageItem = {
      messageUid: "live-root",
      role: "assistant",
      type: "message",
      sessionId: "session-live-activity",
      turnScopeId: "turn-live-activity",
      pending: true,
      hasFirstStreamEvent: true,
      toolTimeline: toolTimeline(),
    };
    const firstInjected = {
      messageUid: "guidance-live-1",
      role: "user",
      type: "message",
      sessionId: "session-live-activity",
      turnScopeId: "turn-live-activity",
      injectedMessage: true,
      content: "first realtime guidance",
    };
    const wrapper = mountThinkingPanel(messageItem, {
      variant: "details",
      runtime: { running: true, terminal: false },
      allMessages: [firstInjected, messageItem],
    });

    expect(wrapper.findAll("article")).toHaveLength(1);

    await wrapper.setProps({
      messageItem: {
        ...messageItem,
      },
      allMessages: [
        firstInjected,
        {
          messageUid: "guidance-live-2",
          role: "user",
          type: "message",
          sessionId: "session-live-activity",
          turnScopeId: "turn-live-activity",
          injectedMessage: true,
          content: "second realtime guidance",
        },
        messageItem,
      ],
    });

    expect(wrapper.findAll("article")).toHaveLength(2);
    expect(wrapper.text()).toContain("second realtime guidance");
  });

  it("does not derive details from historical tool messages", () => {
    const wrapper = mountThinkingPanel(
      { role: "assistant" },
      {
        variant: "details",
        allMessages: [{ role: "tool", content: "legacy tool result" }],
      },
    );
    expect(wrapper.findAll(".execution-log-line")).toHaveLength(0);
    expect(wrapper.text()).not.toContain("legacy tool result");
  });
});
