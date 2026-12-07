/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, disposePinia, setActivePinia } from "pinia";
import { nextTick, toRaw } from "vue";
import { useChatStore } from "../../../../../src/modules/chat/stores/useChatStore.js";
import { setWorkflowDiagnosticsLogSink } from "../../../../../src/modules/debug/loggers/workflowDiagnosticsLogger.js";
import { commitPresentation } from "./useChatStoreTestFixture.js";

const snapshotEvent = "frontend.workflowSubSession.registrySnapshot";

function collectSnapshots(enabled) {
  const snapshots = [];
  setWorkflowDiagnosticsLogSink({
    isEnabled: () => enabled,
    debug: (_type, buildRecord) => {
      const record = buildRecord();
      if (record.event === snapshotEvent) snapshots.push(record.data);
    },
  });
  return snapshots;
}

function observeMessageContent(store) {
  const message = toRaw(store.subSessionMessageRegistry.sessions["sub-session-1"].messages[0]);
  const readContent = vi.fn(() => "question");
  Object.defineProperty(message, "content", { get: readContent });
  return readContent;
}

describe("sub-session registry diagnostics", () => {
  let pinia;
  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
  });
  afterEach(() => {
    disposePinia(pinia);
    setWorkflowDiagnosticsLogSink(null);
  });

  it("publishes one snapshot of the latest version for batched commits without a message card", async () => {
    const snapshots = collectSnapshots(true);
    const store = useChatStore();
    expect(commitPresentation(store).applied).toBe(true);
    expect(
      commitPresentation(store, {
        sessionId: "sub-session-2",
        turnScopeId: "turn-2",
        presentationMessageId: "msg-assistant-2",
      }).applied,
    ).toBe(true);
    const readContent = observeMessageContent(store);
    const committedVersion = store.subSessionMessageRegistryVersion;

    await nextTick();
    expect(readContent).toHaveBeenCalledTimes(1);
    expect(snapshots).toEqual([
      expect.objectContaining({
        subSessionMessageRegistryVersion: committedVersion,
        subSessions: [
          {
            sessionId: "sub-session-1",
            parentSessionId: "main-session-1",
            messages: [
              { messageViewKey: "turn-1:user", role: "user", contentLength: "question".length },
              { messageViewKey: "msg-assistant-1", role: "assistant", contentLength: 0 },
            ],
          },
          expect.objectContaining({ sessionId: "sub-session-2" }),
        ],
      }),
    ]);

    store.input = "unrelated change";
    await nextTick();
    expect(readContent).toHaveBeenCalledTimes(1);
    expect(snapshots).toHaveLength(1);

    store.resetChatStore();
    await nextTick();
    expect(snapshots).toHaveLength(2);
    expect(snapshots[1]).toMatchObject({
      subSessionMessageRegistryVersion: committedVersion + 1,
      subSessions: [],
    });
  });

  it("does not read message contents for the snapshot when diagnostics are disabled", async () => {
    const snapshots = collectSnapshots(false);
    const store = useChatStore();
    expect(commitPresentation(store).applied).toBe(true);
    const readContent = observeMessageContent(store);

    await nextTick();
    expect(readContent).not.toHaveBeenCalled();
    expect(snapshots).toEqual([]);
  });
});
