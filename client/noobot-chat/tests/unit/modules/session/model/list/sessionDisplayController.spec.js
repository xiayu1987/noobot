/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it, vi } from "vitest";
import { computed, reactive, ref, watchEffect, nextTick } from "vue";
import { createSessionDisplayController } from "../../../../../../src/modules/session/model/list/sessionDisplayController.js";
import { selectTurnPresentations } from "../../../../../../src/modules/chat/runtime/engine/turnPresentation.js";
import { createTurnRuntimeRegistryState } from "../../../../../../src/modules/chat/runtime/run-state-machine/turnRuntimeRegistry.js";
import { createWorkflowNodeStateRegistry } from "../../../../../../src/modules/chat/stores/workflowEventOperations.js";

function fixture(row = { role: "user", messageUid: "uid", contentReference: "ref" }) {
  const start = { sessionId: "s1", replayPresentations: [] };
  let current = { start, messages: [row], page: { nextCursor: "older" } };
  const message = reactive({ ...row, sessionId: "s1", contentState: "unloaded", content: "" });
  const sessions = ref([{ sessionId: "s1", displaySnapshot: start, messages: [message] }]);
  const activeSessionId = ref("s1");
  const content = Promise.withResolvers();
  const displayWindow = {
    getCurrent: () => current,
    readMessageContent: vi.fn(() => content.promise),
    loadOlder: vi.fn(async () => current),
  };
  const controller = createSessionDisplayController({
    displayWindow,
    sessions,
    activeSessionId,
    makeViewMessage: (row) => ({ ...row }),
  });
  return {
    row,
    start,
    message,
    sessions,
    activeSessionId,
    content,
    displayWindow,
    controller,
    setCurrent: (value) => {
      current = value;
    },
  };
}
describe("session display controller", () => {
  it("does not read an old row while switching or before the replacement snapshot is applied", async () => {
    const f = fixture();
    f.activeSessionId.value = "s2";
    expect(await f.controller.readMessageContent(f.message)).toBe(false);
    expect(await f.controller.readResources(f.message, "user")).toBeNull();
    f.activeSessionId.value = "s1";
    const replacement = { ...f.start };
    f.setCurrent({ start: replacement, messages: [f.row] });
    expect(f.controller.getMessageSnapshot(f.message)).toBeNull();
    expect(await f.controller.readMessageContent(f.message)).toBe(false);
    expect(await f.controller.readResources(f.message, "user")).toBeNull();
    expect(f.displayWindow.readMessageContent).not.toHaveBeenCalled();
    f.sessions.value[0].displaySnapshot = replacement;
    expect(f.controller.getMessageSnapshot(f.message)).toBe(replacement);
    f.content.resolve("new body");
    expect(await f.controller.readMessageContent(f.message)).toBe(true);
  });
  it("uses the committed message protocol rather than session locality", () => {
    const f = fixture();
    f.sessions.value[0].isLocal = false;
    expect(f.controller.isPersistedMessage(f.message)).toBe(false);
    const draft = { role: "assistant", presentationMessageId: "p", turnPlaceholder: true };
    expect(f.controller.isPersistedMessage(draft)).toBe(false);
    Object.assign(draft, { ts: "2026-12-04T00:00:00.000Z" });
    expect(f.controller.isPersistedMessage(draft)).toBe(true);
    f.sessions.value[0].isLocal = true;
    expect(f.controller.isPersistedMessage(draft)).toBe(true);
    expect(() => f.controller.isPersistedMessage({ ...draft, ts: "invalid" })).toThrow(
      "canonical ISO",
    );
  });

  it("observes a commit added to the same reactive message", () => {
    const f = fixture();
    const committed = computed(() => f.controller.isPersistedMessage(f.message));
    expect(committed.value).toBe(false);
    f.message.ts = "2026-12-04T00:00:00.000Z";
    expect(committed.value).toBe(true);
    delete f.message.ts;
    expect(committed.value).toBe(false);
  });

  it("does not open a live snapshot for a user message without resource references", async () => {
    const f = fixture();
    delete f.message.contentReference;
    f.message.content = "plain text";
    const withLiveResourceSnapshot = vi.fn();
    const readResourcePage = vi.fn();
    const controller = createSessionDisplayController({
      displayWindow: f.displayWindow,
      sessions: f.sessions,
      activeSessionId: f.activeSessionId,
      withLiveResourceSnapshot,
      readResourcePage,
    });
    const result = await controller.readResources(f.message, "user");
    expect(result.attachmentRefIndex.size).toBe(0);
    expect(withLiveResourceSnapshot).not.toHaveBeenCalled();
    expect(readResourcePage).not.toHaveBeenCalled();
  });

  it.each(["switch", "remove", "replace"])(
    "rejects live resource reads after %s and releases their snapshot",
    async (change) => {
      const f = fixture();
      const message = reactive({
        role: "assistant",
        presentationMessageId: "p",
        messageUid: "m",
        sessionId: "s1",
        turnScopeId: "turn",
        content: "",
        ts: "2026-12-04T00:00:00.000Z",
      });
      f.sessions.value[0].messages = [message];
      const pending = Promise.withResolvers();
      const release = vi.fn();
      const readResourcePage = vi.fn(() => pending.promise);
      const controller = createSessionDisplayController({
        displayWindow: f.displayWindow,
        sessions: f.sessions,
        activeSessionId: f.activeSessionId,
        readResourcePage,
        withLiveResourceSnapshot: async (_sessionId, _userId, read) => {
          try {
            return await read({ sessionId: "s1", snapshotCursor: "cursor", generation: 1 });
          } finally {
            release();
          }
        },
      });
      const result = controller.readResources(message, "user");
      const rejected = expect(result).rejects.toThrow("Resource session has retired");
      expect(readResourcePage).toHaveBeenCalledTimes(1);
      if (change === "switch") f.activeSessionId.value = "s2";
      if (change === "remove") f.sessions.value[0].messages = [];
      if (change === "replace") f.sessions.value = [{ sessionId: "s1", messages: [message] }];
      pending.resolve({ generation: 1, position: "position", records: [], nextCursor: null });
      await rejected;
      expect(release).toHaveBeenCalledTimes(1);
    },
  );

  it.each(["", "text", []])(
    "publishes a loaded body reactively including legal empty content (%#)",
    async (body) => {
      const f = fixture();
      const observed = [];
      const stop = watchEffect(() => observed.push([f.message.contentState, f.message.content]));
      const first = f.controller.readMessageContent(f.message);
      expect(f.controller.readMessageContent(f.sessions.value[0].messages[0])).toBe(first);
      await nextTick();
      f.content.resolve(body);
      expect(await first).toBe(true);
      await nextTick();
      expect(observed.at(-1)).toEqual(["loaded", body]);
      expect(f.displayWindow.readMessageContent).toHaveBeenCalledExactlyOnceWith(f.row);
      stop();
    },
  );
  it("publishes retained content to the source of a terminal presentation, not to its copy", async () => {
    const history = fixture({
      role: "assistant",
      presentationMessageId: "assistant",
      turnScopeId: "turn",
      contentReference: "ref",
    });
    const turnRuntimeRegistry = createTurnRuntimeRegistryState();
    turnRuntimeRegistry.sessions.s1 = {
      turns: { turn: { turnScopeId: "turn", terminal: "error", failure: { message: "stopped" } } },
    };
    const workflowRegistry = createWorkflowNodeStateRegistry();
    const presented = computed(() =>
      selectTurnPresentations({
        activeSession: history.sessions.value[0],
        workflowRegistry,
        turnRuntimeRegistry,
      }),
    );
    const initial = presented.value[0];
    const read = history.controller.readMessageContent(initial);
    expect(presented.value[0].contentState).toBe("loading");
    expect(history.controller.readMessageContent(presented.value[0])).toBe(read);
    history.content.resolve("partial answer");
    expect(await read).toBe(true);
    expect(history.message).toMatchObject({ contentState: "loaded", content: "partial answer" });
    expect(initial.contentState).toBe("unloaded");
    expect(presented.value[0]).toMatchObject({
      contentState: "loaded",
      content: "partial answer",
      turnStatus: { failureMessage: "stopped" },
    });
    expect(history.displayWindow.readMessageContent).toHaveBeenCalledExactlyOnceWith(history.row);
  });

  it.each(["snapshot", "version", "live"])("does not overwrite a newer %s", async (change) => {
    const f = fixture();
    const pending = f.controller.readMessageContent(f.message);
    if (change === "snapshot") f.setCurrent(null);
    if (change === "version") f.message.contentReference = "new";
    if (change === "live")
      Object.assign(f.message, { contentState: "loaded", content: "live terminal" });
    f.content.resolve("old body");
    expect(await pending).toBe(false);
    expect(f.message.content).not.toBe("old body");
  });
  it("surfaces body failures and permits explicit retry", async () => {
    const f = fixture();
    const pending = f.controller.readMessageContent(f.message);
    const failure = expect(pending).rejects.toThrow("failed");
    f.content.reject(new Error("failed"));
    await failure;
    expect(f.message.contentState).toBe("error");
    f.displayWindow.readMessageContent.mockResolvedValue("retried");
    expect(await f.controller.readMessageContent(f.message)).toBe(true);
    expect(f.message.content).toBe("retried");
  });
  it("does not coalesce replacement snapshot body reads with a retired job", async () => {
    const f = fixture();
    const previous = f.controller.readMessageContent(f.message);
    await Promise.resolve();
    const start = { ...f.start };
    const row = { ...f.row };
    const replacement = Promise.withResolvers();
    f.displayWindow.readMessageContent.mockReturnValue(replacement.promise);
    f.setCurrent({ start, messages: [row] });
    f.sessions.value[0].displaySnapshot = start;
    const current = f.controller.readMessageContent(f.message);
    expect(current).not.toBe(previous);
    f.content.resolve("retired body");
    expect(await previous).toBe(false);
    expect(f.message.contentState).toBe("loading");
    expect(f.controller.readMessageContent(f.message)).toBe(current);
    replacement.resolve("current body");
    expect(await current).toBe(true);
    expect(f.message.content).toBe("current body");
    expect(f.displayWindow.readMessageContent).toHaveBeenCalledTimes(2);
  });
  it("prepends history without duplicating replay rows or replacing live objects", async () => {
    const f = fixture();
    f.setCurrent({
      start: f.start,
      messages: [{ role: "user", messageUid: "older" }, f.row],
      page: { nextCursor: null },
      newerPage: null,
    });
    expect(await f.controller.loadOlder()).toBe(true);
    expect(f.sessions.value[0].messages.map((row) => row.messageUid)).toEqual(["older", "uid"]);
    expect(f.sessions.value[0].messages[1]).toBe(f.message);
    expect(f.sessions.value[0].hasOlderMessages).toBe(false);
  });
  it("does not prepend history into a different or replaced session", async () => {
    const f = fixture();
    f.activeSessionId.value = "other";
    expect(await f.controller.loadOlder()).toBe(false);
    f.activeSessionId.value = "s1";
    f.sessions.value[0].displaySnapshot = { ...f.start };
    expect(await f.controller.loadOlder()).toBe(false);
    expect(f.sessions.value[0].messages).toHaveLength(1);
  });
});
