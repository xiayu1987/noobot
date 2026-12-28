/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it, vi } from "vitest";

import { renderActiveSessionBeforeReplay } from "../../../../../../src/modules/chat/runtime/reconnect/hydrationReplay.js";
import { createReconnectReplayPublicApi } from "../../../../../../src/modules/chat/runtime/reconnect/publicApi.js";
import { availableDetailDocument } from "../../../../helpers/sessionDetailFixture.js";

function detailDocument(sessionId) {
  return availableDetailDocument({
    sessionId,
    title: sessionId,
    aggregateVersion: 1,
    messages: [],
    turnTimings: [],
  });
}

function hydrate(activeSession, chatList) {
  return renderActiveSessionBeforeReplay({
    activeSession,
    chatList,
    hydrationsBySession: new Map(),
  });
}

describe("reconnectReplay support modules", () => {
  it("exposes test internals only in test mode", () => {
    const internals = {
      replayCache: { "s-1": {} },
      appliedReconnectSequenceByTurnKey: { "__turn__s-1::turn-1": 1 },
    };

    const api = createReconnectReplayPublicApi({
      applyReconnectData: vi.fn(),
      applyReconnectEvent: vi.fn(),
      ...internals,
      isTestMode: true,
    });
    const productionApi = createReconnectReplayPublicApi({
      applyReconnectData: vi.fn(),
      applyReconnectEvent: vi.fn(),
      ...internals,
      isTestMode: false,
    });

    expect(api.__test).toEqual({ replayCache: internals.replayCache });
    expect(productionApi.__test).toBeUndefined();
  });

  it("fetches fresh session detail when hydrating active session before replay", async () => {
    const detail = detailDocument("s-1");
    const fetchSessionDetail = vi.fn(async () => detail);

    const result = await hydrate(
      { value: { id: "s-1", sessionId: "s-1", messages: [] } },
      { fetchSessionDetail },
    );

    expect(result).toBe(true);
    expect(fetchSessionDetail).toHaveBeenCalledExactlyOnceWith("s-1");
  });

  it("does not hydrate a local Session from its client identity", async () => {
    const fetchSessionDetail = vi.fn();
    const result = await hydrate(
      { value: { id: "local-1", sessionId: "", isLocal: true, messages: [] } },
      { fetchSessionDetail },
    );

    expect(result).toBe(false);
    expect(fetchSessionDetail).not.toHaveBeenCalled();
  });

  it("does not apply hydration after its request is retired", async () => {
    const result = await hydrate(
      { value: { id: "s-1", sessionId: "s-1", messages: [] } },
      {
        fetchSessionDetail: vi.fn(async () => null),
      },
    );

    expect(result).toBe(false);
  });

  it("does not apply hydration after the active session changes during the request", async () => {
    const activeSession = { value: { id: "s-1", sessionId: "s-1", messages: [] } };
    const result = await hydrate(activeSession, {
      fetchSessionDetail: vi.fn(async () => {
        activeSession.value = { id: "s-2", sessionId: "s-2", messages: [] };
        return detailDocument("s-1");
      }),
    });

    expect(result).toBe(false);
  });

  it("shares a detail request only within the same session and releases each independently", async () => {
    const first = Promise.withResolvers();
    const second = Promise.withResolvers();
    const activeSession = { value: { sessionId: "s-1", messages: [] } };
    const hydrationsBySession = new Map();
    const fetchSessionDetail = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const render = () =>
      renderActiveSessionBeforeReplay({
        activeSession,
        chatList: { fetchSessionDetail },
        hydrationsBySession,
      });
    const original = render();
    const duplicate = render();
    activeSession.value = { sessionId: "s-2", messages: [] };
    const next = render();
    expect(fetchSessionDetail.mock.calls).toEqual([["s-1"], ["s-2"]]);
    first.resolve(detailDocument("s-1"));
    expect(await Promise.all([original, duplicate])).toEqual([false, false]);
    expect([...hydrationsBySession.keys()]).toEqual(["s-2"]);
    second.resolve(detailDocument("s-2"));
    expect(await next).toBe(true);
    expect(hydrationsBySession.size).toBe(0);
  });

  it("propagates detail protocol violations and releases the hydration slot", async () => {
    const violation = new TypeError("message ts must be a canonical ISO timestamp: 4");
    const hydrationsBySession = new Map();
    const pending = renderActiveSessionBeforeReplay({
      activeSession: { value: { id: "s-1", sessionId: "s-1", messages: [] } },
      chatList: {
        fetchSessionDetail: vi.fn(async () => {
          throw violation;
        }),
      },
      hydrationsBySession,
    });

    await expect(pending).rejects.toBe(violation);
    expect(hydrationsBySession.size).toBe(0);
  });
});
