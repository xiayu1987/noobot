/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it, vi, beforeEach } from "vitest";
import { effectScope, ref } from "vue";
import {
  PSEUDO_PANEL,
  isSamePseudoRoute,
  normalizePseudoPanel,
  parsePseudoRouteFromLocation,
  usePseudoRoute,
} from "../../../../src/shared/composables/usePseudoRoute.js";
import { useOverlayHistory } from "../../../../src/shared/composables/useOverlayHistory.js";

function resetUrl(url = "/chat") {
  window.history.replaceState({}, "", url);
}

describe("usePseudoRoute", () => {
  beforeEach(() => {
    resetUrl();
    vi.restoreAllMocks();
  });

  it("normalizes and parses pseudo route query", () => {
    resetUrl("/chat?session=s1&panel=workspace&keep=1#top");
    expect(parsePseudoRouteFromLocation()).toEqual({
      sessionId: "s1",
      panel: PSEUDO_PANEL.WORKSPACE,
      turn: "",
    });
    resetUrl("/chat?session=s1&panel=thinking-details");
    expect(parsePseudoRouteFromLocation().panel).toBe(PSEUDO_PANEL.THINKING_DETAILS);
    expect(normalizePseudoPanel("unknown")).toBe("");
    expect(
      isSamePseudoRoute(
        { sessionId: "s1", panel: "workspace" },
        { sessionId: "s1", panel: "workspace" },
      ),
    ).toBe(true);
  });

  it("pushes a new pseudo route and preserves unrelated query/hash", () => {
    resetUrl("/chat?keep=1#top");
    const router = usePseudoRoute({
      resolveCurrentSessionId: () => "s0",
      resolveCurrentPanel: () => "",
    });

    router.pushPseudoRoute({ sessionId: "s1", panel: PSEUDO_PANEL.THINKING_DETAILS });

    expect(window.location.pathname).toBe("/chat");
    expect(window.location.search).toBe("?keep=1&session=s1&panel=thinking-details");
    expect(window.location.hash).toBe("#top");
    expect(window.history.state.noobotPseudoRoute).toEqual({
      sessionId: "s1",
      panel: PSEUDO_PANEL.THINKING_DETAILS,
      turn: "",
    });
  });

  it("uses the location route until the initial deep link has been applied", () => {
    resetUrl("/chat?session=requested-session");
    const router = usePseudoRoute({
      resolveCurrentSessionId: () => "local-session",
      resolveCurrentPanel: () => "",
    });

    router.pushPseudoRoute({ panel: PSEUDO_PANEL.SIDEBAR });

    expect(window.location.search).toBe("?session=requested-session&panel=sidebar");
  });

  it("does not push duplicate pseudo route entries", () => {
    resetUrl("/chat?session=s1&panel=composer");
    window.history.replaceState(
      { noobotPseudoRoute: { sessionId: "s1", panel: PSEUDO_PANEL.COMPOSER } },
      "",
      window.location.href,
    );
    const pushSpy = vi.spyOn(window.history, "pushState");
    const replaceSpy = vi.spyOn(window.history, "replaceState");
    const router = usePseudoRoute({
      resolveCurrentSessionId: () => "s1",
      resolveCurrentPanel: () => PSEUDO_PANEL.COMPOSER,
    });

    router.pushPseudoRoute({ sessionId: "s1", panel: PSEUDO_PANEL.COMPOSER });

    expect(pushSpy).not.toHaveBeenCalled();
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  it("replaces instead of pushing when URL is same but state is missing", () => {
    resetUrl("/chat?session=s1&panel=composer");
    const pushSpy = vi.spyOn(window.history, "pushState");
    const replaceSpy = vi.spyOn(window.history, "replaceState");
    const router = usePseudoRoute({
      resolveCurrentSessionId: () => "s1",
      resolveCurrentPanel: () => PSEUDO_PANEL.COMPOSER,
    });

    router.pushPseudoRoute({ sessionId: "s1", panel: PSEUDO_PANEL.COMPOSER });

    expect(pushSpy).not.toHaveBeenCalled();
    expect(replaceSpy).toHaveBeenCalledOnce();
    expect(window.history.state.noobotPseudoRoute).toEqual({
      sessionId: "s1",
      panel: PSEUDO_PANEL.COMPOSER,
      turn: "",
    });
  });

  it("clears thinking details panel while preserving active session", () => {
    resetUrl("/chat?session=s1&panel=thinking-details&keep=1");
    const router = usePseudoRoute({
      resolveCurrentSessionId: () => "s1",
      resolveCurrentPanel: () => PSEUDO_PANEL.THINKING_DETAILS,
    });

    router.pushPseudoRoute({ panel: "" });

    expect(window.location.search).toBe("?session=s1&keep=1");
    expect(window.history.state.noobotPseudoRoute).toEqual({
      sessionId: "s1",
      panel: "",
      turn: "",
    });
  });

  it("applies route on popstate and suppresses writes while applying", async () => {
    const applyRoute = vi.fn(async () => {});
    const router = usePseudoRoute({ applyRoute });

    await router.handlePseudoRoutePopState({
      state: { noobotPseudoRoute: { sessionId: "s2", panel: PSEUDO_PANEL.WORKSPACE } },
    });

    expect(applyRoute).toHaveBeenCalledWith({
      sessionId: "s2",
      panel: PSEUDO_PANEL.WORKSPACE,
      turn: "",
    });
  });

  it("skips popstate entries that keep the active route, e.g. overlay-only history", async () => {
    const applyRoute = vi.fn(async () => {});
    const router = usePseudoRoute({
      resolveCurrentSessionId: () => "s1",
      resolveCurrentPanel: () => PSEUDO_PANEL.WORKSPACE,
      applyRoute,
    });
    router.initialPseudoRouteApplied.value = true;

    await router.handlePseudoRoutePopState({
      state: { noobotPseudoRoute: { sessionId: "s1", panel: PSEUDO_PANEL.WORKSPACE } },
    });

    expect(applyRoute).not.toHaveBeenCalled();
  });

  it("closes an already hidden panel through its recorded parent history", () => {
    resetUrl("/chat?session=s1&panel=workspace");
    const backSpy = vi.spyOn(window.history, "back").mockImplementation(() => {});
    window.history.replaceState(
      {
        noobotPseudoRoute: { sessionId: "s1", panel: PSEUDO_PANEL.WORKSPACE, turn: "" },
        noobotPseudoRouteParent: { sessionId: "s1", panel: "", turn: "" },
      },
      "",
      window.location.href,
    );
    const router = usePseudoRoute({ resolveCurrentPanel: () => "" });

    expect(router.closePseudoRoutePanel({ panel: "" })).toBe(true);
    expect(backSpy).toHaveBeenCalledOnce();
  });

  it("queues only one history traversal while a panel close is pending", () => {
    resetUrl("/chat?session=s1&panel=workspace");
    const backSpy = vi.spyOn(window.history, "back").mockImplementation(() => {});
    window.history.replaceState(
      {
        noobotPseudoRoute: { sessionId: "s1", panel: PSEUDO_PANEL.WORKSPACE, turn: "" },
        noobotPseudoRouteParent: { sessionId: "s1", panel: "", turn: "" },
      },
      "",
      window.location.href,
    );
    const router = usePseudoRoute();
    const replaceSpy = vi.spyOn(window.history, "replaceState");

    expect(router.closePseudoRoutePanel()).toBe(true);
    expect(router.closePseudoRoutePanel()).toBe(false);
    router.replacePseudoRoute({ panel: "" });
    expect(backSpy).toHaveBeenCalledOnce();
    expect(replaceSpy).not.toHaveBeenCalled();

    window.history.replaceState(
      { noobotPseudoRoute: { sessionId: "s1", panel: "", turn: "" } },
      "",
      "/chat?session=s1",
    );
    router.handlePseudoRoutePopState({ state: window.history.state });
    expect(router.closePseudoRoutePanel()).toBe(true);
    expect(backSpy).toHaveBeenCalledTimes(1);
  });

  it("replaces the active panel history entry when switching panels", () => {
    resetUrl("/chat?session=s1&panel=workspace");
    window.history.replaceState(
      { noobotPseudoRoute: { sessionId: "s1", panel: PSEUDO_PANEL.WORKSPACE, turn: "" } },
      "",
      window.location.href,
    );
    const pushSpy = vi.spyOn(window.history, "pushState");
    const replaceSpy = vi.spyOn(window.history, "replaceState");
    const router = usePseudoRoute();

    router.openPseudoRoutePanel({ panel: PSEUDO_PANEL.CONNECTORS });

    expect(pushSpy).not.toHaveBeenCalled();
    expect(replaceSpy).toHaveBeenCalledOnce();
    expect(window.history.state.noobotPseudoRoute.panel).toBe(PSEUDO_PANEL.CONNECTORS);
  });

  it("returns to the real parent history entry when a panel closes", async () => {
    resetUrl("/chat?session=s1");
    const router = usePseudoRoute({ resolveCurrentSessionId: () => "s1" });
    router.initialPseudoRouteApplied.value = true;
    router.replacePseudoRoute();
    router.pushPseudoRoute({ panel: PSEUDO_PANEL.WORKSPACE });
    router.addPseudoRoutePopStateListener();

    const returned = new Promise((resolve) => {
      window.addEventListener("popstate", resolve, { once: true });
    });
    expect(router.closePseudoRoutePanel()).toBe(true);
    await returned;

    expect(window.location.search).toBe("?session=s1");
    expect(window.history.state.noobotPseudoRoute).toEqual({
      sessionId: "s1",
      panel: "",
      turn: "",
    });
    router.removePseudoRoutePopStateListener();
  });

  it("closes an overlay before committing a pending panel close", async () => {
    resetUrl("/chat?session=s1");
    let activePanel = PSEUDO_PANEL.WORKSPACE;
    const router = usePseudoRoute({
      resolveCurrentSessionId: () => "s1",
      resolveCurrentPanel: () => activePanel,
      applyRoute: async (route) => {
        activePanel = route.panel;
      },
    });
    router.initialPseudoRouteApplied.value = true;
    router.pushPseudoRoute({ panel: PSEUDO_PANEL.WORKSPACE });
    router.addPseudoRoutePopStateListener();

    const visible = ref(false);
    const overlayScope = effectScope();
    overlayScope.run(() =>
      useOverlayHistory(visible, () => {
        visible.value = false;
      }),
    );
    visible.value = true;

    try {
      const overlayClosed = new Promise((resolve) =>
        window.addEventListener("popstate", resolve, { once: true }),
      );
      expect(router.closePseudoRoutePanel()).toBe(true);
      await overlayClosed;
      await vi.waitFor(() => expect(activePanel).toBe(""));

      expect(visible.value).toBe(false);
      expect(new URLSearchParams(window.location.search).get("panel")).toBeNull();
      expect(history.state.noobotPseudoRouteParent).toBeUndefined();
      history.forward();
      await vi.waitFor(() => expect(activePanel).toBe(PSEUDO_PANEL.WORKSPACE));
      history.back();
      await vi.waitFor(() => expect(activePanel).toBe(""));
    } finally {
      overlayScope.stop();
      router.removePseudoRoutePopStateListener();
    }
  });

  it("does not invent a parent when enriching an existing deep link", () => {
    resetUrl("/chat?session=s1&panel=workspace");
    usePseudoRoute().pushPseudoRoute({ panel: PSEUDO_PANEL.WORKSPACE });
    expect(history.state.noobotPseudoRouteParent).toBeUndefined();
  });

  it("handles native back from a deep link without leaving the application", async () => {
    resetUrl("/chat?session=s1&panel=workspace");
    let panel = PSEUDO_PANEL.WORKSPACE;
    const router = usePseudoRoute({
      resolveCurrentSessionId: () => "s1",
      resolveCurrentPanel: () => panel,
      applyRoute: async (route) => {
        panel = route.panel;
      },
    });
    router.initialPseudoRouteApplied.value = true;
    router.addPseudoRoutePopStateListener();
    try {
      const back = () =>
        window.dispatchEvent(new Event("noobot:navigate-back", { cancelable: true }));
      expect(back()).toBe(false);
      await vi.waitFor(() => expect(panel).toBe(""));
      expect(location.search).toBe("?session=s1");
      expect(back()).toBe(true);
      const rootBack = new CustomEvent("noobot:navigate-back", {
        cancelable: true,
        detail: { atRoot: false },
      });
      expect(window.dispatchEvent(rootBack)).toBe(true);
      expect(rootBack.detail.atRoot).toBe(true);
    } finally {
      router.removePseudoRoutePopStateListener();
    }
  });

  it("commits a newer panel open after the preceding close traversal", async () => {
    resetUrl("/chat?session=s1");
    let panel = "";
    const router = usePseudoRoute({
      resolveCurrentSessionId: () => "s1",
      resolveCurrentPanel: () => panel,
      applyRoute: async (route) => {
        panel = route.panel;
      },
    });
    router.initialPseudoRouteApplied.value = true;
    router.replacePseudoRoute();
    panel = PSEUDO_PANEL.WORKSPACE;
    router.openPseudoRoutePanel({ panel });
    router.addPseudoRoutePopStateListener();
    try {
      panel = "";
      router.closePseudoRoutePanel();
      panel = PSEUDO_PANEL.CONFIG_PARAMS;
      router.openPseudoRoutePanel({ panel });
      await vi.waitFor(() => expect(history.state.noobotPseudoRoute.panel).toBe(panel));
      expect(history.state.noobotPseudoRouteParent.panel).toBe("");
      history.back();
      await vi.waitFor(() => expect(panel).toBe(""));
    } finally {
      router.removePseudoRoutePopStateListener();
    }
  });

  it("preserves an explicit session selection during a pending panel close", async () => {
    resetUrl("/chat?session=s1");
    let active = { sessionId: "s1", panel: "", turn: "" };
    const router = usePseudoRoute({
      resolveCurrentSessionId: () => active.sessionId,
      resolveCurrentPanel: () => active.panel,
      resolveCurrentTurn: () => active.turn,
      applyRoute: async (route) => {
        active = route;
      },
    });
    router.initialPseudoRouteApplied.value = true;
    router.replacePseudoRoute();
    router.openPseudoRoutePanel({ panel: PSEUDO_PANEL.WORKSPACE });
    router.addPseudoRoutePopStateListener();
    try {
      router.closePseudoRoutePanel();
      active = { sessionId: "s2", panel: "", turn: "new-turn" };
      router.pushPseudoRoute(active);
      await vi.waitFor(() => expect(history.state.noobotPseudoRoute).toEqual(active));
      history.back();
      await vi.waitFor(() => expect(active.sessionId).toBe("s1"));
      expect(active.panel).toBe("");
    } finally {
      router.removePseudoRoutePopStateListener();
    }
  });

  it("commits a newer open after closing an overlay on a panel deep link", async () => {
    resetUrl("/chat?session=s1&panel=workspace");
    let panel = PSEUDO_PANEL.WORKSPACE;
    const router = usePseudoRoute({
      resolveCurrentSessionId: () => "s1",
      resolveCurrentPanel: () => panel,
      applyRoute: async (route) => {
        panel = route.panel;
      },
    });
    router.initialPseudoRouteApplied.value = true;
    router.replacePseudoRoute();
    router.addPseudoRoutePopStateListener();
    const visible = ref(true);
    const scope = effectScope();
    scope.run(() =>
      useOverlayHistory(visible, () => {
        visible.value = false;
      }),
    );
    try {
      router.closePseudoRoutePanel();
      panel = PSEUDO_PANEL.CONFIG_PARAMS;
      router.openPseudoRoutePanel({ panel });
      await vi.waitFor(() =>
        expect(history.state.noobotPseudoRoute.panel).toBe(PSEUDO_PANEL.CONFIG_PARAMS),
      );
      expect(visible.value).toBe(false);
      router.closePseudoRoutePanel();
      expect(new URLSearchParams(location.search).has("panel")).toBe(false);
    } finally {
      scope.stop();
      router.removePseudoRoutePopStateListener();
    }
  });

  it("retains a newly selected turn after consuming the panel history entry", async () => {
    resetUrl("/chat?session=s1&turn=old-turn");
    let active = { sessionId: "s1", panel: "", turn: "old-turn" };
    const router = usePseudoRoute({
      resolveCurrentSessionId: () => active.sessionId,
      resolveCurrentPanel: () => active.panel,
      resolveCurrentTurn: () => active.turn,
      applyRoute: async (route) => {
        active = route;
      },
    });
    router.initialPseudoRouteApplied.value = true;
    router.replacePseudoRoute();
    router.openPseudoRoutePanel({ panel: PSEUDO_PANEL.CHAT_NAVIGATOR });
    router.addPseudoRoutePopStateListener();
    try {
      active = { sessionId: "s1", panel: "", turn: "new-turn" };
      router.pushPseudoRoute(active);
      await vi.waitFor(() => expect(history.state.noobotPseudoRoute).toEqual(active));
      expect(history.state.noobotPseudoRouteParent).toBeUndefined();
      expect(new URLSearchParams(location.search).get("turn")).toBe("new-turn");
    } finally {
      router.removePseudoRoutePopStateListener();
    }
  });

  it("accepts an explicit panel open while suppressing reactive restore writes", async () => {
    resetUrl("/chat?session=s1");
    const gate = Promise.withResolvers();
    const router = usePseudoRoute({ applyRoute: () => gate.promise });
    const restoring = router.applyPseudoRoute({ sessionId: "s1" });
    router.replacePseudoRoute({ panel: PSEUDO_PANEL.WORKSPACE });
    expect(location.search).toBe("?session=s1");
    router.openPseudoRoutePanel({ panel: PSEUDO_PANEL.CONFIG_PARAMS });
    expect(history.state.noobotPseudoRoute.panel).toBe(PSEUDO_PANEL.CONFIG_PARAMS);
    gate.resolve();
    await restoring;
  });

  it("keeps history-write suppression active until all route restores settle", async () => {
    const resolvers = [];
    const router = usePseudoRoute({
      applyRoute: () => new Promise((resolve) => resolvers.push(resolve)),
    });

    const first = router.applyPseudoRoute({ sessionId: "s1" });
    const second = router.applyPseudoRoute({ sessionId: "s2" });
    resolvers[0]();
    await first;
    expect(router.applyingPseudoHistory.value).toBe(true);
    resolvers[1]();
    await second;
    expect(router.applyingPseudoHistory.value).toBe(false);
  });
});
