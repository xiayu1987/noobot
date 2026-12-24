/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { effectScope, nextTick, reactive } from "vue";
const detailServiceMock = vi.hoisted(() => ({ getPage: null }));
vi.mock("../../../../../src/infrastructure/api/thinking/thinkingDetailService.js", () => ({
  thinkingDetailService: {
    getPage: (...args) => detailServiceMock.getPage(...args),
  },
}));
import { useThinkingTimeline } from "../../../../../src/modules/chat/composables/thinkingPanelTimeline.js";
import { canonicalActivityFact } from "../helpers/messageEventFixture.js";
import { createUserInterjectionContentFact } from "@noobot/event-protocol/thinking-detail-content";
import { thinkingToolEvents } from "../../../helpers/toolTimelineFixture.js";

function interjectionFact(index) {
  return createUserInterjectionContentFact({
    messageUid: `interjection-${index}`,
    message: `interjection ${index}`,
    receivedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(),
    sequence: index,
    sessionId: "session-a",
    dialogProcessId: "process-a",
    turnScopeId: "turn-a",
    presentationMessageId: "presentation-a",
  });
}

function toolMessage(index) {
  const message = {
    role: "assistant",
    type: "tool_call",
    messageUid: `uid-${index}`,
    presentationMessageId: `message-${index}`,
    sessionId: "session-a",
    turnScopeId: "turn-a",
    dialogProcessId: "process-a",
    content: "",
    toolTimeline: [
      {
        key: `call:call-${index}`,
        toolCallId: `call-${index}`,
        tool: "read_file",
        args: { filePath: `file-${index}.txt` },
        result: {
          ok: true,
          path: { view: "workspace", path: `file-${index}.txt` },
          fileName: `file-${index}.txt`,
        },
        call: { eventId: `call-event-${index}`, sequence: index * 2 + 1 },
        success: true,
        resultEvent: { eventId: `result-event-${index}`, sequence: index * 2 + 2 },
      },
    ],
    activityTimeline: [],
  };
  message.toolEvents = thinkingToolEvents(message.toolTimeline);
  return message;
}

describe("thinking panel round timeline reactivity", () => {
  let scope = null;

  it("requires an explicit loading policy before initializing watchers or readers", () => {
    const fetchThinkingDetail = vi.fn();
    const props = { messageItem: toolMessage(0), fetchThinkingDetail };
    for (const options of [undefined, {}, { shouldLoadThinkingDetail: null }]) {
      expect(() => useThinkingTimeline(props, () => ({ running: false }), options)).toThrow(
        TypeError,
      );
    }
    expect(() =>
      useThinkingTimeline(props, null, { shouldLoadThinkingDetail: () => true }),
    ).toThrow(TypeError);
    expect(fetchThinkingDetail).not.toHaveBeenCalled();
  });

  it("releases an injected snapshot using its original reader and user", async () => {
    const messageItem = { ...toolMessage(0), pending: false };
    const cursor = { after: 1, scope: "original-snapshot" };
    const fetchThinkingDetail = vi.fn(async () => ({
      messageItem,
      page: { generation: 7, messageCount: 2, after: 0, count: 1, nextCursor: cursor },
    }));
    const releaseThinkingDetail = vi.fn(async () => ({ released: true }));
    const props = reactive({
      userId: "original-user",
      messageItem,
      allMessages: [],
      fetchThinkingDetail,
      releaseThinkingDetail,
    });
    scope = effectScope();
    const timeline = scope.run(() =>
      useThinkingTimeline(props, () => ({ running: false }), {
        shouldLoadThinkingDetail: () => false,
      }),
    );
    await timeline.detailPagination.restart();
    props.userId = "new-user";
    props.fetchThinkingDetail = vi.fn();
    props.releaseThinkingDetail = vi.fn();
    await timeline.detailPagination.invalidate();
    expect(fetchThinkingDetail).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "original-user" }),
    );
    expect(releaseThinkingDetail).toHaveBeenCalledTimes(1);
    expect(releaseThinkingDetail).toHaveBeenCalledWith({
      userId: "original-user",
      sessionId: messageItem.sessionId,
      dialogProcessId: messageItem.dialogProcessId,
      turnScopeId: messageItem.turnScopeId,
      cursor,
    });
    expect(props.releaseThinkingDetail).not.toHaveBeenCalled();
  });

  it("uses the supplied scoped reader for the first page and snapshot continuation", async () => {
    const messageItem = { ...toolMessage(0), pending: false };
    const cursor = { scope: "plugin-snapshot", after: 1 };
    const page = { generation: 7, messageCount: 2, after: 0, count: 1, nextCursor: cursor };
    const fetchThinkingDetail = vi
      .fn()
      .mockResolvedValueOnce({ messageItem, page })
      .mockResolvedValueOnce({
        messageItem,
        page: { ...page, after: 1, nextCursor: null },
      });
    detailServiceMock.getPage = vi.fn(() => {
      throw new Error("wrong authority");
    });
    const props = reactive({
      messageItem,
      allMessages: [],
      fetchThinkingDetail,
      releaseThinkingDetail: vi.fn(async () => ({ released: true })),
    });
    scope = effectScope();
    const timeline = scope.run(() =>
      useThinkingTimeline(props, () => ({ running: false }), {
        shouldLoadThinkingDetail: () => false,
      }),
    );
    await timeline.detailPagination.restart();
    await timeline.detailPagination.next();
    expect(fetchThinkingDetail).toHaveBeenCalledTimes(2);
    expect(fetchThinkingDetail.mock.calls[0][0]).toMatchObject({
      sessionId: messageItem.sessionId,
      cursor: null,
      snapshot: null,
    });
    expect(fetchThinkingDetail.mock.calls[1][0]).toMatchObject({
      sessionId: messageItem.sessionId,
      cursor,
      snapshot: page,
    });
    expect(detailServiceMock.getPage).not.toHaveBeenCalled();
    expect(timeline.detailPagination.error.value).toBeNull();
  });

  it.each(["user", "reader"])(
    "rejects stale in-flight results after a %s switch",
    async (change) => {
      let finishOld;
      const oldRequest = new Promise((resolve) => {
        finishOld = resolve;
      });
      const messageItem = { ...toolMessage(0), pending: false };
      const page = { generation: 7, messageCount: 1, after: 0, count: 1, nextCursor: null };
      const oldReader = vi.fn(() => oldRequest);
      const newReader = vi.fn(async () => ({
        messageItem: { ...messageItem, source: "new" },
        page,
      }));
      detailServiceMock.getPage = vi.fn(({ userId }) =>
        userId === "old-user" ? oldRequest : newReader(),
      );
      const props = reactive({
        messageItem,
        allMessages: [],
        userId: "old-user",
        fetchThinkingDetail: change === "reader" ? oldReader : undefined,
        releaseThinkingDetail: vi.fn(async () => ({ released: true })),
      });
      scope = effectScope();
      const timeline = scope.run(() =>
        useThinkingTimeline(props, () => ({ running: false }), {
          shouldLoadThinkingDetail: () => true,
        }),
      );
      if (change === "reader") props.fetchThinkingDetail = newReader;
      else props.userId = "new-user";
      await nextTick();
      await Promise.resolve();
      await nextTick();
      expect(newReader).toHaveBeenCalledTimes(1);
      expect(timeline.loadedThinkingDetail.value.messageItem.source).toBe("new");
      finishOld({ messageItem: { ...messageItem, source: "old" }, page });
      await nextTick();
      await Promise.resolve();
      expect(timeline.loadedThinkingDetail.value.messageItem.source).toBe("new");
      expect(timeline.detailPagination.error.value).toBeNull();
    },
  );

  it.each(["panel", "details"])(
    "discards a loaded %s snapshot when switching rounds while automatic loading is disabled",
    async (variant) => {
      const messageItem = { ...toolMessage(0), pending: false };
      const props = reactive({
        messageItem,
        allMessages: [],
        variant,
        fetchThinkingDetail: vi.fn(async () => ({
          messageItem: {
            ...messageItem,
            activityTimeline: [canonicalActivityFact({ text: "previous round analysis" })],
            thinkingContentTimeline: [interjectionFact(1)],
          },
          page: { generation: 7, messageCount: 1, after: 0, count: 1, nextCursor: null },
        })),
        releaseThinkingDetail: vi.fn(async () => ({ released: true })),
      });
      scope = effectScope();
      const timeline = scope.run(() =>
        useThinkingTimeline(props, () => ({ running: true }), {
          shouldLoadThinkingDetail: () => false,
        }),
      );
      await timeline.detailPagination.restart();
      expect(timeline.loadedThinkingDetail.value).not.toBeNull();
      props.messageItem = { ...toolMessage(1), turnScopeId: "turn-b", pending: true };
      await nextTick();
      expect(timeline.loadedThinkingDetail.value).toBeNull();
      expect(timeline.getAnalysisActivityTimeline(props.messageItem)).toEqual([]);
      expect(timeline.thinkingContentItems.value).toEqual([]);
      expect(props.fetchThinkingDetail).toHaveBeenCalledTimes(1);
    },
  );

  afterEach(() => {
    scope?.stop();
    scope = null;
    detailServiceMock.getPage = null;
  });

  function mountRound() {
    const live = {
      role: "assistant",
      messageUid: "uid-live",
      presentationMessageId: "message-live",
      sessionId: "session-a",
      turnScopeId: "turn-a",
      dialogProcessId: "process-a",
      content: "",
      pending: true,
      toolTimeline: [],
      activityTimeline: [],
    };
    const allMessages = reactive([toolMessage(0), toolMessage(1), live]);
    const props = reactive({ messageItem: allMessages[2], allMessages, variant: "panel" });
    scope = effectScope();
    const timeline = scope.run(() =>
      useThinkingTimeline(props, () => ({ running: true }), {
        shouldLoadThinkingDetail: () => true,
      }),
    );
    return { props, allMessages, live: allMessages[2], timeline };
  }

  it("keeps the round projection stable while only answer content streams", async () => {
    const { live, timeline } = mountRound();
    const before = timeline.currentExecutionLogs.value;
    expect(before.map((log) => log.toolCallId)).toEqual(["call-0", "call-0", "call-1", "call-1"]);

    live.content += "streamed answer";
    await nextTick();

    expect(timeline.currentExecutionLogs.value).toBe(before);
  });

  it("keeps the round tool projection stable while only analysis activity streams", async () => {
    const { live, timeline } = mountRound();
    const before = timeline.currentExecutionLogs.value;

    for (let index = 1; index <= 3; index += 1) {
      live.activityTimeline = [
        canonicalActivityFact({
          eventId: "activity-live",
          activityId: "activity-live",
          eventType: "model_analysis_delta",
          activityKind: "main_model_analysis",
          text: "a".repeat(index),
          sequence: 100 + index,
        }),
      ];
      await nextTick();
      expect(timeline.currentExecutionLogs.value).toBe(before);
    }
  });

  it("keeps completed round projections when another turn replaces the session list", async () => {
    const { props, allMessages, timeline } = mountRound();
    const before = timeline.currentExecutionLogs.value;
    const nextTurn = { ...toolMessage(2), turnScopeId: "turn-b" };
    props.allMessages = [...allMessages, nextTurn];
    await nextTick();
    expect(timeline.currentExecutionLogs.value).toBe(before);
    allMessages[1].toolEvents[1].result = {
      ...allMessages[1].toolEvents[1].result,
      fileName: "changed.txt",
    };
    await nextTick();
    expect(timeline.currentExecutionLogs.value).not.toBe(before);
    expect(timeline.currentExecutionLogs.value.at(-1).detailValue.fileName).toBe("changed.txt");
  });

  it("counts execution events without serializing tool results", () => {
    const { allMessages, live, timeline } = mountRound();
    const serialize = vi.fn(() => ({ ok: true }));
    allMessages[0].toolTimeline[0].result.toJSON = serialize;
    expect(timeline.getExecutionLogCount(live)).toBe(4);
    expect(serialize).not.toHaveBeenCalled();
  });

  it("uses the restored summary count when a terminal panel remounts without its snapshot", () => {
    const messageItem = { ...toolMessage(0), thinkingDetailCount: 5, thinkingDetailGeneration: 7 };
    delete messageItem.toolTimeline[0].call;
    const props = reactive({ messageItem, allMessages: [], variant: "panel" });
    scope = effectScope();
    const timeline = scope.run(() =>
      useThinkingTimeline(props, () => ({ running: false }), {
        shouldLoadThinkingDetail: () => false,
      }),
    );
    expect(timeline.getThinkingDetailCount(props.messageItem)).toBe(5);
    expect(timeline.loadedThinkingDetail.value).toBeNull();
  });

  it("reprojects the round when a sibling tool timeline changes", async () => {
    const { allMessages, timeline } = mountRound();
    const before = timeline.currentExecutionLogs.value;

    allMessages[1].toolEvents[1].result = {
      ok: true,
      path: { view: "workspace", path: "updated.txt" },
      fileName: "updated.txt",
    };
    await nextTick();

    const after = timeline.currentExecutionLogs.value;
    expect(after).not.toBe(before);
    expect(after.at(-1).detailValue).not.toEqual(before.at(-1).detailValue);
  });

  it("keeps replay facts when completion collapses the panel and releases its cursor", async () => {
    const snapshot = { ...toolMessage(0), thinkingDetailCount: 1, thinkingDetailGeneration: 7 };
    snapshot.toolTimeline[0].resultEvent = undefined;
    snapshot.toolEvents = thinkingToolEvents(snapshot.toolTimeline);
    const props = reactive({
      messageItem: { ...snapshot, toolTimeline: [], pending: false },
      allMessages: [],
      userId: "user-a",
      fetchThinkingDetail: vi.fn(async () => ({
        messageItem: snapshot,
        page: { generation: 7, messageCount: 2, after: 0, count: 1, nextCursor: { after: 1 } },
      })),
      releaseThinkingDetail: vi.fn(async () => ({ released: true })),
    });
    const state = reactive({ open: true });
    props.allMessages = [{ ...snapshot, role: "user", toolTimeline: [] }, props.messageItem];
    scope = effectScope();
    const timeline = scope.run(() =>
      useThinkingTimeline(props, () => ({ running: state.open }), {
        shouldLoadThinkingDetail: () => state.open,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(timeline.getThinkingDetailCount(props.messageItem)).toBe(1);
    const completed = toolMessage(0).toolTimeline[0];
    delete completed.call;
    props.messageItem.toolTimeline = [completed];
    expect(timeline.getThinkingDetailCount(props.messageItem)).toBe(1);
    props.messageItem = {
      ...props.messageItem,
      thinkingDetailCount: 2,
      thinkingDetailGeneration: 9,
    };
    expect(timeline.getThinkingDetailCount(props.messageItem)).toBe(2);
    props.messageItem = { ...props.messageItem, pending: false };
    props.allMessages = [props.allMessages[0], props.messageItem];
    state.open = false;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(props.releaseThinkingDetail).toHaveBeenCalledTimes(1);
    expect(timeline.getThinkingDetailCount(props.messageItem)).toBe(2);
    props.userId = "user-b";
    await nextTick();
    expect(timeline.loadedThinkingDetail.value).toBeNull();
  });

  it.each(["panel", "details"])(
    "refreshes the %s snapshot once the turn becomes terminal",
    async (variant) => {
      const snapshot = { ...toolMessage(0), thinkingDetailCount: 1, thinkingDetailGeneration: 7 };
      delete snapshot.toolTimeline[0].resultEvent;
      snapshot.toolEvents = thinkingToolEvents(snapshot.toolTimeline);
      const completed = { ...toolMessage(0), thinkingDetailCount: 2, thinkingDetailGeneration: 9 };
      const state = reactive({ terminal: null, open: true });
      const props = reactive({
        variant,
        messageItem: { ...snapshot, pending: false },
        allMessages: [],
        fetchThinkingDetail: vi.fn(async () => ({
          messageItem: state.terminal ? completed : snapshot,
          page: {
            generation: state.terminal ? 9 : 7,
            messageCount: 2,
            after: 0,
            count: 2,
            nextCursor: null,
          },
        })),
        releaseThinkingDetail: vi.fn(async () => ({ released: true })),
      });
      scope = effectScope();
      const timeline = scope.run(() =>
        useThinkingTimeline(
          props,
          () => ({
            running: !state.terminal,
            terminal: state.terminal,
          }),
          { shouldLoadThinkingDetail: () => state.open },
        ),
      );
      await vi.waitFor(() => expect(timeline.loadedThinkingDetail.value?.page.generation).toBe(7));
      props.messageItem.pending = true;
      await nextTick();
      expect(timeline.getThinkingDetailCount(props.messageItem)).toBe(1);
      props.messageItem.pending = false;
      state.terminal = "completed";
      await vi.waitFor(() => expect(timeline.loadedThinkingDetail.value?.page.generation).toBe(9));
      expect(timeline.getThinkingDetailCount(props.messageItem)).toBe(2);
      expect(props.fetchThinkingDetail).toHaveBeenCalledTimes(2);
      if (variant === "panel") {
        expect(timeline.currentExecutionLogs.value.map((log) => log.eventType)).toEqual([
          "tool_call_start",
        ]);
        props.messageItem = { ...completed, pending: false };
        await nextTick();
        expect(props.fetchThinkingDetail).toHaveBeenCalledTimes(2);
      }
      expect(timeline.currentExecutionLogs.value.map((log) => log.eventType)).toEqual([
        "tool_call_start",
        "tool_call_end",
      ]);
    },
  );

  it.each(["panel", "details"])(
    "does not refresh a closed %s panel on terminal and refreshes on reopen",
    async (variant) => {
      const state = reactive({ open: true, terminal: false });
      const messageItem = { ...toolMessage(0), pending: false };
      const props = reactive({
        variant,
        messageItem,
        allMessages: [],
        fetchThinkingDetail: vi.fn(async () => ({
          messageItem,
          page: {
            generation: state.terminal ? 9 : 7,
            messageCount: 2,
            after: 0,
            count: 1,
            nextCursor: "next-page",
          },
        })),
        releaseThinkingDetail: vi.fn(async () => ({ released: true })),
      });
      scope = effectScope();
      const timeline = scope.run(() =>
        useThinkingTimeline(props, () => ({ running: !state.terminal, terminal: state.terminal }), {
          shouldLoadThinkingDetail: () => state.open,
        }),
      );
      await vi.waitFor(() => expect(timeline.loadedThinkingDetail.value?.page.generation).toBe(7));
      state.open = false;
      await nextTick();
      state.terminal = true;
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(props.fetchThinkingDetail).toHaveBeenCalledTimes(1);
      expect(props.releaseThinkingDetail).toHaveBeenCalledTimes(1);
      state.open = true;
      await vi.waitFor(() => expect(timeline.loadedThinkingDetail.value?.page.generation).toBe(9));
      expect(props.fetchThinkingDetail).toHaveBeenCalledTimes(2);
    },
  );

  it("uses newer published facts without recounting snapshot or live events", async () => {
    const live = { ...toolMessage(0), pending: false };
    live.toolTimeline[0].resultEvent = undefined;
    live.toolEvents = thinkingToolEvents(live.toolTimeline);
    const activity = canonicalActivityFact({
      eventId: "activity-before-reconnect",
      activityId: "activity-before-reconnect",
      eventType: "model_analysis_delta",
      activityKind: "main_model_analysis",
      text: "analysis",
      sequence: 10,
    });
    const props = reactive({ messageItem: live, allMessages: [], variant: "panel" });
    scope = effectScope();
    const timeline = scope.run(() =>
      useThinkingTimeline(props, () => ({ running: true }), {
        shouldLoadThinkingDetail: () => false,
      }),
    );
    timeline.loadedThinkingDetail.value = {
      messageItem: {
        ...live,
        activityTimeline: [activity],
        thinkingDetailCount: 2,
        thinkingDetailGeneration: 7,
      },
    };
    expect(timeline.getThinkingDetailCount(props.messageItem)).toBe(2);
    props.messageItem.toolTimeline[0].resultEvent = toolMessage(0).toolTimeline[0].resultEvent;
    await nextTick();
    expect(timeline.getThinkingDetailCount(props.messageItem)).toBe(2);
    props.messageItem = { ...live, thinkingDetailCount: 3, thinkingDetailGeneration: 9 };
    props.messageItem.activityTimeline = [activity];
    expect(timeline.getThinkingDetailCount(props.messageItem)).toBe(3);
  });

  it.each(["panel", "details"])(
    "uses snapshot-only analysis in completed details and merges restored and live panel facts in %s",
    async (variant) => {
      const fact = (id, sequence, kind) =>
        canonicalActivityFact({
          eventId: id,
          activityId: id,
          authorityPosition: sequence,
          sequence: sequence === 1 ? 80 : 1,
          sequenceScopeId: id,
          eventType: kind === "guidance_analysis" ? "thinking" : "model_analysis_delta",
          activityKind: kind,
          text: id,
        });
      const previous = fact("previous-model", 1, "main_model_analysis");
      const restored = fact("restored-model", 3, "main_model_analysis");
      const guidance = fact("restored-guidance", 2, "guidance_analysis");
      const props = reactive({
        messageItem: { ...toolMessage(0), activityTimeline: [previous] },
        allMessages: [],
        variant,
      });
      scope = effectScope();
      const timeline = scope.run(() =>
        useThinkingTimeline(props, () => ({ running: true }), {
          shouldLoadThinkingDetail: () => false,
        }),
      );
      timeline.loadedThinkingDetail.value = {
        messageItem: { ...props.messageItem, activityTimeline: [guidance, restored] },
      };
      expect(timeline.getLatestModelAnalysisLog(props.messageItem).text).toBe("restored-model");
      expect(
        timeline.getAnalysisActivityTimeline(props.messageItem).map(({ text }) => text),
      ).toEqual(
        variant === "details"
          ? ["restored-guidance", "restored-model"]
          : ["previous-model", "restored-guidance", "restored-model"],
      );
      const live = fact("live-model", 4, "main_model_analysis");
      props.messageItem.activityTimeline = [previous, live];
      await nextTick();
      expect(timeline.getLatestModelAnalysisLog(props.messageItem).text).toBe(
        variant === "details" ? "restored-model" : "live-model",
      );
    },
  );

  it("renders live pending interjections and keeps completed detail pages isolated while loading", async () => {
    const settled = {
      role: "assistant",
      messageUid: "uid-settled",
      presentationMessageId: "message-settled",
      sessionId: "session-a",
      turnScopeId: "turn-a",
      dialogProcessId: "process-a",
      pending: false,
    };
    const firstPage = Promise.withResolvers();
    const secondPage = Promise.withResolvers();
    const pages = [0, 1, 2].map((after) => ({
      messageItem: {
        ...settled,
        thinkingContentTimeline: after === 2 ? [interjectionFact(3)] : [],
      },
      page: {
        generation: 3,
        messageCount: 3,
        after,
        count: 1,
        nextCursor: after < 2 ? { after: after + 1 } : null,
      },
    }));
    const fetchThinkingDetail = vi
      .fn()
      .mockReturnValueOnce(firstPage.promise)
      .mockReturnValueOnce(secondPage.promise)
      .mockResolvedValueOnce(pages[2]);
    const props = reactive({
      messageItem: { ...settled, pending: true, thinkingContentTimeline: [interjectionFact(3)] },
      userId: "user-a",
      variant: "details",
      fetchThinkingDetail,
      releaseThinkingDetail: vi.fn(),
    });
    scope = effectScope();
    const timeline = scope.run(() =>
      useThinkingTimeline(props, () => ({ running: props.messageItem.pending }), {
        shouldLoadThinkingDetail: () => false,
      }),
    );
    const texts = () => timeline.thinkingContentItems.value.map((item) => item.text);
    expect(texts()).toEqual(["interjection 3"]);
    expect(fetchThinkingDetail).not.toHaveBeenCalled();

    props.messageItem.pending = false;
    const initialLoad = timeline.detailPagination.restart();
    expect(timeline.detailPagination.loading.value).toBe(true);
    expect(texts()).toEqual([]);
    firstPage.resolve(pages[0]);
    await initialLoad;
    expect(texts()).toEqual([]);

    const nextLoad = timeline.detailPagination.next();
    props.messageItem.thinkingContentTimeline.push(interjectionFact(4));
    expect(texts()).toEqual([]);
    secondPage.resolve(pages[1]);
    await nextLoad;
    expect(texts()).toEqual([]);

    await timeline.detailPagination.next();
    expect(texts()).toEqual(["interjection 3"]);
  });
});
