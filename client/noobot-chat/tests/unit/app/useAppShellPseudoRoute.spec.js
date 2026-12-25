/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import {
  PSEUDO_PANEL,
  useAppShellPseudoRoute,
} from "../../../src/app/composables/useAppShellPseudoRoute.js";

function createRouteHarness() {
  const activeSessionId = ref("local-session");
  const activeSession = ref({ sessionId: "local-session", loaded: true });
  const selectSession = vi.fn(async (sessionId) => {
    activeSessionId.value = sessionId;
    activeSession.value = { sessionId, loaded: true };
  });
  const connectorVisible = ref(false);
  const quarantinedSessionsVisible = ref(false);
  const chatNavigatorVisible = ref(true);
  const routedTurnScopeId = ref("");
  const applyRoutedTurn = vi.fn(({ turnScopeId }) => {
    routedTurnScopeId.value = turnScopeId;
  });
  const requestSessionNavigation = vi.fn();
  const openConnectorsRaw = vi.fn(() => {
    connectorVisible.value = true;
  });
  const route = useAppShellPseudoRoute({
    activeSessionId,
    activeSession,
    routedTurnScopeId,
    applyRoutedTurn,
    requestSessionNavigation,
    workspaceVisible: ref(false),
    connectorVisible,
    userSettingsVisible: ref(false),
    configParamsVisible: ref(false),
    quarantinedSessionsVisible,
    mobileSidebarOpen: ref(false),
    isMobile: ref(false),
    composerMorePanelVisible: ref(false),
    thinkingDetailsVisible: ref(false),
    mobileChatNavigatorVisible: ref(false),
    chatNavigatorVisible,
    isSuperAdmin: ref(false),
    closeAllDrawers: () => {
      quarantinedSessionsVisible.value = false;
    },
    closeMobileSidebar: vi.fn(),
    closeComposerMorePanel: vi.fn(),
    closeThinkingDetailsPanel: vi.fn(),
    openConnectorsRaw,
    openWorkspaceRaw: vi.fn(),
    openUserSettingsRaw: vi.fn(),
    openConfigParamsRaw: vi.fn(),
    openQuarantinedSessionsRaw: () => {
      quarantinedSessionsVisible.value = true;
    },
    openMobileSidebar: vi.fn(),
    openThinkingDetailsPanel: vi.fn(),
    closeMobileSidebarOnSelect: vi.fn(),
    selectSession,
  });
  return {
    route,
    selectSession,
    activeSessionId,
    activeSession,
    connectorVisible,
    quarantinedSessionsVisible,
    chatNavigatorVisible,
    openConnectorsRaw,
    applyRoutedTurn,
    requestSessionNavigation,
  };
}

describe("useAppShellPseudoRoute initial Session activation", () => {
  it("pushes a session history entry without replacing its parent during selection", async () => {
    window.history.replaceState({}, "", "/?session=local-session");
    const { route } = createRouteHarness();
    await route.applyInitialPseudoRoute();
    const previousLength = window.history.length;

    await route.handleSelectSession("next-session");
    await nextTick();

    expect(window.history.length).toBe(previousLength + 1);
    expect(window.history.state.noobotPseudoRoute.sessionId).toBe("next-session");
    expect(window.history.state.noobotPseudoRouteParent.sessionId).toBe("local-session");
  });

  it("keeps the current URL until an asynchronous session selection completes", async () => {
    window.history.replaceState({}, "", "/?session=local-session");
    const { route, selectSession, activeSessionId, activeSession } = createRouteHarness();
    await route.applyInitialPseudoRoute();
    const loading = Promise.withResolvers();
    selectSession.mockImplementationOnce(async (sessionId) => {
      activeSessionId.value = sessionId;
      await loading.promise;
      activeSession.value = { sessionId, loaded: true };
    });

    const selecting = route.handleSelectSession("slow-session");
    await nextTick();
    expect(new URL(window.location.href).searchParams.get("session")).toBe("local-session");
    loading.resolve();
    await selecting;
    expect(window.history.state.noobotPseudoRouteParent.sessionId).toBe("local-session");
    expect(window.history.state.noobotPseudoRoute.sessionId).toBe("slow-session");
  });

  it("does not consume the requested Session before connection data is ready", async () => {
    window.history.replaceState({}, "", "/?session=requested-session");
    const { route, selectSession, activeSessionId, activeSession } = createRouteHarness();
    activeSessionId.value = "another-local-session";
    activeSession.value = { sessionId: "another-local-session", loaded: true };
    await nextTick();
    expect(selectSession).not.toHaveBeenCalled();
    expect(route.initialPseudoRouteApplied.value).toBe(false);
    expect(new URL(window.location.href).searchParams.get("session")).toBe("requested-session");
  });

  it("preserves an unapplied Session deep link when opening the mobile sidebar", () => {
    window.history.replaceState({}, "", "/?session=requested-session");
    const { route } = createRouteHarness();

    route.pushPanelVisibilityPseudoRoute({ visible: true, panel: "sidebar" });

    expect(new URL(window.location.href).searchParams.get("session")).toBe("requested-session");
    expect(new URL(window.location.href).searchParams.get("panel")).toBe("sidebar");
  });

  it("applies the initial Session route exactly once from the connected entrypoint", async () => {
    const { route, selectSession } = createRouteHarness();
    const requested = { sessionId: "persisted-session", panel: "", turn: "" };
    await expect(route.applyInitialPseudoRoute(requested)).resolves.toBe(true);
    await expect(route.applyInitialPseudoRoute(requested)).resolves.toBe(false);
    expect(selectSession).toHaveBeenCalledTimes(1);
    expect(selectSession).toHaveBeenCalledWith("persisted-session", {
      force: true,
      requireFresh: true,
      silent: true,
    });
  });

  it("does not publish a local unprovisioned Session as a recoverable URL", async () => {
    window.history.replaceState({}, "", "/?session=stale-local-session");
    const { route, activeSessionId, activeSession } = createRouteHarness();
    activeSessionId.value = "local-session";
    activeSession.value = { sessionId: "local-session", isLocal: true, loaded: true };

    await route.applyInitialPseudoRoute({ sessionId: "", panel: "", turn: "" });

    expect(new URL(window.location.href).searchParams.has("session")).toBe(false);
  });

  it("publishes the Session URL once the local Session is provisioned in place", async () => {
    window.history.replaceState({}, "", "/");
    const { route, activeSessionId, activeSession } = createRouteHarness();
    activeSessionId.value = "local-session";
    activeSession.value = { sessionId: "local-session", isLocal: true, loaded: true };
    await route.applyInitialPseudoRoute({ sessionId: "", panel: "", turn: "" });
    expect(new URL(window.location.href).searchParams.has("session")).toBe(false);

    activeSession.value.isLocal = false;
    await nextTick();

    expect(new URL(window.location.href).searchParams.get("session")).toBe("local-session");
  });

  it("collapses the default navigator when restoring the connector overview", async () => {
    const { route, connectorVisible, chatNavigatorVisible, openConnectorsRaw } =
      createRouteHarness();

    await route.applyInitialPseudoRoute({
      sessionId: "local-session",
      panel: "connectors",
      turn: "",
    });

    expect(chatNavigatorVisible.value).toBe(false);
    expect(connectorVisible.value).toBe(true);
    expect(openConnectorsRaw).toHaveBeenCalledTimes(1);
  });

  it("keeps the current panel visible until a slow routed session is ready", async () => {
    const {
      route,
      selectSession,
      connectorVisible,
      quarantinedSessionsVisible,
      activeSessionId,
      activeSession,
    } = createRouteHarness();
    await route.applyInitialPseudoRoute({
      sessionId: "local-session",
      panel: "connectors",
      turn: "",
    });
    let finishSelection;
    selectSession.mockImplementation(
      (sessionId) =>
        new Promise((resolve) => {
          finishSelection = () => {
            activeSessionId.value = sessionId;
            activeSession.value = { sessionId, loaded: true };
            resolve();
          };
        }),
    );

    const restoring = route.applyPseudoRoute({
      sessionId: "slow-session",
      panel: PSEUDO_PANEL.QUARANTINED_SESSIONS,
      turn: "",
    });

    expect(connectorVisible.value).toBe(true);
    expect(quarantinedSessionsVisible.value).toBe(false);
    finishSelection();
    await restoring;
    expect(connectorVisible.value).toBe(true);
    expect(quarantinedSessionsVisible.value).toBe(true);
    await route.applyPseudoRoute({ sessionId: "slow-session", panel: "" });
    expect(quarantinedSessionsVisible.value).toBe(false);
    expect(connectorVisible.value).toBe(true);
    expect(route.resolveActivePseudoPanel()).toBe("");
  });

  it("preserves chat position on same-session panel return", async () => {
    const { route, selectSession, requestSessionNavigation } = createRouteHarness();
    await route.applyInitialPseudoRoute({ sessionId: "local-session", panel: "connectors" });
    selectSession.mockClear();
    requestSessionNavigation.mockClear();
    await route.applyPseudoRoute({ sessionId: "local-session", panel: "" });
    expect(selectSession).not.toHaveBeenCalled();
    expect(requestSessionNavigation).not.toHaveBeenCalled();
  });

  it("ignores late panel restoration after a newer selection", async () => {
    const { route, selectSession, activeSessionId, connectorVisible, quarantinedSessionsVisible } =
      createRouteHarness();
    const slow = Promise.withResolvers();
    selectSession.mockImplementationOnce((sessionId) => {
      activeSessionId.value = sessionId;
      return slow.promise;
    });
    const stale = route.applyPseudoRoute({ sessionId: "slow-session", panel: "connectors" });
    await route.applyPseudoRoute({ sessionId: "local-session", panel: "quarantined-sessions" });
    slow.resolve();
    await stale;
    expect(activeSessionId.value).toBe("local-session");
    expect(connectorVisible.value).toBe(false);
    expect(quarantinedSessionsVisible.value).toBe(true);
  });

  it("registers the URL turn before selecting the routed Session", async () => {
    const { route, selectSession, applyRoutedTurn, requestSessionNavigation } =
      createRouteHarness();
    const turn = "client-turn:00000000-0000-4000-8000-000000000009";

    window.history.replaceState({}, "", `/?session=persisted-session&turn=${turn}`);
    await route.applyInitialPseudoRoute({ sessionId: "persisted-session", panel: "", turn });

    expect(applyRoutedTurn).toHaveBeenCalledWith({
      sessionId: "persisted-session",
      turnScopeId: turn,
    });
    expect(applyRoutedTurn).toHaveBeenCalledBefore(selectSession);

    expect(requestSessionNavigation).toHaveBeenCalledWith("persisted-session");
    expect(new URL(window.location.href).searchParams.get("turn")).toBe(turn);
  });

  it("reuses an active Session only when it has the requested turn window", async () => {
    const { route, activeSession, selectSession, requestSessionNavigation } = createRouteHarness();
    const turn = "client-turn:00000000-0000-4000-8000-000000000010";
    activeSession.value.displaySnapshot = {
      navigation: { rank: 0, olderCursor: null },
      messages: [{ turnScopeId: turn }],
    };

    await route.applyInitialPseudoRoute({ sessionId: "local-session", panel: "", turn });

    expect(selectSession).not.toHaveBeenCalled();
    expect(requestSessionNavigation).toHaveBeenCalledWith("local-session");
  });

  it("preserves a deep link when the requested turn window cannot be loaded", async () => {
    const { route, selectSession, requestSessionNavigation } = createRouteHarness();
    selectSession.mockResolvedValue(undefined);
    const target = "/?session=absent-session&turn=requested-turn";
    window.history.replaceState({}, "", target);

    await route.applyInitialPseudoRoute();

    expect(window.location.pathname + window.location.search).toBe(target);
    expect(requestSessionNavigation).not.toHaveBeenCalled();
  });

  it("restores the quarantine drawer from its URL and keeps the routed session and turn", async () => {
    window.history.replaceState(
      {},
      "",
      "/?session=persisted-session&panel=quarantined-sessions&turn=routed-turn",
    );
    const { route, quarantinedSessionsVisible } = createRouteHarness();

    await route.applyInitialPseudoRoute();
    expect(quarantinedSessionsVisible.value).toBe(true);
    expect(route.resolveActivePseudoPanel()).toBe(PSEUDO_PANEL.QUARANTINED_SESSIONS);

    quarantinedSessionsVisible.value = false;
    route.pushClosePseudoPanelRoute();
    const query = new URL(window.location.href).searchParams;
    expect(query.has("panel")).toBe(false);
    expect(query.get("session")).toBe("persisted-session");
    expect(query.get("turn")).toBe("routed-turn");
  });
});
