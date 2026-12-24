/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { ref } from "vue";
import { text, isObjectLike } from "@noobot/shared/value";
import {
  afterOverlayHistoryRewind,
  isOverlayRewindEvent,
  OVERLAY_DEPTH_STATE_KEY,
  writeOverlayAwareRouteHistory,
} from "./useOverlayHistory.js";

const PSEUDO_ROUTE_SESSION_KEY = "session";
const PSEUDO_ROUTE_PANEL_KEY = "panel";
const PSEUDO_ROUTE_TURN_KEY = "turn";
const PSEUDO_ROUTE_PARENT_KEY = "noobotPseudoRouteParent";

export const PSEUDO_PANEL = Object.freeze({
  WORKSPACE: "workspace",
  CONNECTORS: "connectors",
  USER_SETTINGS: "user-settings",
  CONFIG_PARAMS: "config-params",
  QUARANTINED_SESSIONS: "quarantined-sessions",
  SIDEBAR: "sidebar",
  COMPOSER: "composer",
  THINKING_DETAILS: "thinking-details",
  CHAT_NAVIGATOR: "chat-navigator",
});

const DEFAULT_ALLOWED_PANELS = new Set(Object.values(PSEUDO_PANEL));

function hasOwn(object = {}, key = "") {
  return Object.prototype.hasOwnProperty.call(object || {}, key);
}

function getSafeWindow() {
  return typeof window === "undefined" ? null : window;
}

function getSafeHistory() {
  return typeof history === "undefined" ? null : history;
}

export function normalizePseudoPanel(panel = "", allowedPanels = DEFAULT_ALLOWED_PANELS) {
  const value = text(panel);
  const allowedSet = allowedPanels instanceof Set ? allowedPanels : new Set(allowedPanels || []);
  return allowedSet.has(value) ? value : "";
}

function normalizePseudoRoute(route = {}, { allowedPanels = DEFAULT_ALLOWED_PANELS } = {}) {
  return {
    sessionId: text(route?.sessionId),
    panel: normalizePseudoPanel(route?.panel || "", allowedPanels),
    turn: text(route?.turn),
  };
}

export function isSamePseudoRoute(left = {}, right = {}, options = {}) {
  const normalizedLeft = normalizePseudoRoute(left, options);
  const normalizedRight = normalizePseudoRoute(right, options);
  return (
    normalizedLeft.sessionId === normalizedRight.sessionId &&
    normalizedLeft.panel === normalizedRight.panel &&
    normalizedLeft.turn === normalizedRight.turn
  );
}

export function parsePseudoRouteFromLocation(
  locationObject = getSafeWindow()?.location,
  options = {},
) {
  const params = new URLSearchParams(locationObject?.search || "");
  return normalizePseudoRoute(
    {
      sessionId: params.get(PSEUDO_ROUTE_SESSION_KEY),
      panel: params.get(PSEUDO_ROUTE_PANEL_KEY),
      turn: params.get(PSEUDO_ROUTE_TURN_KEY),
    },
    options,
  );
}

function createPseudoRouteHistory({
  allowedPanelSet,
  initialPseudoRouteApplied,
  resolveCurrentSessionId,
  resolveCurrentPanel,
  resolveCurrentTurn,
  isClosingPanel,
  applyPseudoRoute,
}) {
  function normalizeRoute(route = {}) {
    return normalizePseudoRoute(route, { allowedPanels: allowedPanelSet });
  }

  function parseFromLocation(locationObject = getSafeWindow()?.location) {
    return parsePseudoRouteFromLocation(locationObject, { allowedPanels: allowedPanelSet });
  }

  function resolveActiveRoute() {
    return normalizeRoute({
      sessionId: resolveCurrentSessionId(),
      panel: resolveCurrentPanel(),
      turn: resolveCurrentTurn(),
    });
  }

  function buildRouteFromCurrentState(patch = {}) {
    const currentRoute = initialPseudoRouteApplied.value
      ? resolveActiveRoute()
      : parseFromLocation();
    return normalizeRoute({
      sessionId: hasOwn(patch, "sessionId") ? patch.sessionId : currentRoute.sessionId,
      panel: hasOwn(patch, "panel") ? patch.panel : currentRoute.panel,
      turn: hasOwn(patch, "turn") ? patch.turn : currentRoute.turn,
    });
  }

  function buildUrlForRoute(route = {}, locationObject = getSafeWindow()?.location) {
    const nextRoute = normalizeRoute(route);
    const params = new URLSearchParams(locationObject?.search || "");
    if (nextRoute.sessionId) {
      params.set(PSEUDO_ROUTE_SESSION_KEY, nextRoute.sessionId);
    } else {
      params.delete(PSEUDO_ROUTE_SESSION_KEY);
    }
    if (nextRoute.panel) {
      params.set(PSEUDO_ROUTE_PANEL_KEY, nextRoute.panel);
    } else {
      params.delete(PSEUDO_ROUTE_PANEL_KEY);
    }
    if (nextRoute.turn) {
      params.set(PSEUDO_ROUTE_TURN_KEY, nextRoute.turn);
    } else {
      params.delete(PSEUDO_ROUTE_TURN_KEY);
    }
    const query = params.toString();
    return `${locationObject?.pathname || "/"}${query ? `?${query}` : ""}${locationObject?.hash || ""}`;
  }

  function writePseudoRouteHistory(route = {}, { mode = "replace", closeOverlays = false } = {}) {
    if (isClosingPanel()) return;
    const windowObject = getSafeWindow();
    const historyObject = getSafeHistory();
    if (!windowObject || !historyObject) return;

    const nextRoute = buildRouteFromCurrentState(route);
    const nextUrl = buildUrlForRoute(nextRoute, windowObject.location);
    const currentUrl = `${windowObject.location.pathname}${windowObject.location.search || ""}${windowObject.location.hash || ""}`;
    const currentPseudoRoute =
      historyObject.state && typeof historyObject.state === "object"
        ? historyObject.state.noobotPseudoRoute
        : null;
    if (
      nextUrl === currentUrl &&
      isObjectLike(currentPseudoRoute) &&
      isSamePseudoRoute(currentPseudoRoute, nextRoute, { allowedPanels: allowedPanelSet })
    ) {
      return;
    }

    const statePatch = { noobotPseudoRoute: nextRoute };
    if (mode === "push" && nextUrl !== currentUrl) {
      statePatch[PSEUDO_ROUTE_PARENT_KEY] = isObjectLike(currentPseudoRoute)
        ? normalizeRoute(currentPseudoRoute)
        : parseFromLocation();
    }
    writeOverlayAwareRouteHistory(
      mode === "push" && nextUrl !== currentUrl ? "push" : "replace",
      statePatch,
      () => buildUrlForRoute(nextRoute, windowObject.location),
      { closeOverlays },
    );
  }

  function handleNativeBack(event) {
    const historyObject = getSafeHistory();
    const state = historyObject?.state;
    if (isClosingPanel()) {
      event.preventDefault();
    } else if (state?.[PSEUDO_ROUTE_PARENT_KEY] || Number(state?.[OVERLAY_DEPTH_STATE_KEY]) > 0) {
      event.preventDefault();
      historyObject.back();
    } else if (resolveActiveRoute().panel) {
      event.preventDefault();
      const route = { ...resolveActiveRoute(), panel: "" };
      writePseudoRouteHistory(route);
      void applyPseudoRoute(route);
    } else if (initialPseudoRouteApplied.value && isObjectLike(event.detail)) {
      event.detail.atRoot = true;
    }
  }

  return {
    normalizeRoute,
    parseFromLocation,
    resolveActiveRoute,
    buildRouteFromCurrentState,
    writePseudoRouteHistory,
    handleNativeBack,
  };
}

function createPseudoRouteListeners(handlePseudoRoutePopState, handleNativeBack) {
  return {
    addPseudoRoutePopStateListener() {
      getSafeWindow()?.addEventListener?.("popstate", handlePseudoRoutePopState);
      getSafeWindow()?.addEventListener?.("noobot:navigate-back", handleNativeBack);
    },
    removePseudoRoutePopStateListener() {
      getSafeWindow()?.removeEventListener?.("popstate", handlePseudoRoutePopState);
      getSafeWindow()?.removeEventListener?.("noobot:navigate-back", handleNativeBack);
    },
  };
}

export function usePseudoRoute({
  allowedPanels = DEFAULT_ALLOWED_PANELS,
  resolveCurrentSessionId = () => "",
  resolveCurrentPanel = () => "",
  resolveCurrentTurn = () => "",
  applyRoute = async () => {},
} = {}) {
  const allowedPanelSet =
    allowedPanels instanceof Set ? allowedPanels : new Set(allowedPanels || []);
  const applyingPseudoHistory = ref(false);
  let applyingPseudoRouteCount = 0;
  let closingPseudoRoutePanel = false;
  let pendingNavigation = null;
  const initialPseudoRouteApplied = ref(false);
  const {
    normalizeRoute,
    parseFromLocation,
    resolveActiveRoute,
    buildRouteFromCurrentState,
    writePseudoRouteHistory,
    handleNativeBack,
  } = createPseudoRouteHistory({
    allowedPanelSet,
    initialPseudoRouteApplied,
    resolveCurrentSessionId,
    resolveCurrentPanel,
    resolveCurrentTurn,
    isClosingPanel: () => closingPseudoRoutePanel,
    applyPseudoRoute,
  });

  async function applyPseudoRoute(route = {}) {
    const nextRoute = normalizeRoute(route);
    applyingPseudoRouteCount += 1;
    applyingPseudoHistory.value = true;
    try {
      await applyRoute(nextRoute);
    } finally {
      applyingPseudoRouteCount -= 1;
      applyingPseudoHistory.value = applyingPseudoRouteCount > 0;
    }
  }

  function pushPseudoRoute(route = {}) {
    const nextRoute = buildRouteFromCurrentState(route);
    if (closingPseudoRoutePanel) {
      pendingNavigation = { route: nextRoute, mode: "push" };
      return;
    }
    if (nextRoute.panel) {
      openPseudoRoutePanel(nextRoute);
      return;
    }
    const currentRoute = parseFromLocation();
    if (currentRoute.panel && currentRoute.sessionId === nextRoute.sessionId) {
      closePseudoRoutePanel(nextRoute);
      return;
    }
    writePseudoRouteHistory(nextRoute, { mode: "push" });
  }

  function replacePseudoRoute(route = {}) {
    if (applyingPseudoHistory.value) return;
    writePseudoRouteHistory(route, { mode: "replace" });
  }

  function closePseudoRoutePanel(route = {}) {
    pendingNavigation = {
      route: buildRouteFromCurrentState({ ...route, panel: "" }),
      mode: "replace",
    };
    if (closingPseudoRoutePanel) {
      return false;
    }
    const historyObject = getSafeHistory();
    const currentRoute = normalizeRoute(
      historyObject?.state?.noobotPseudoRoute || parseFromLocation(),
    );
    if (!historyObject) return false;
    closingPseudoRoutePanel = true;
    afterOverlayHistoryRewind(() => {
      const parentRoute = historyObject.state?.[PSEUDO_ROUTE_PARENT_KEY];
      if (currentRoute.panel && isObjectLike(parentRoute)) {
        historyObject.back();
      } else {
        void completePanelClose();
      }
    });
    return Boolean(historyObject);
  }

  async function completePanelClose() {
    closingPseudoRoutePanel = false;
    const navigation = pendingNavigation;
    pendingNavigation = null;
    if (navigation === null) return;
    if (navigation.mode === "push") pushPseudoRoute(navigation.route);
    else writePseudoRouteHistory(navigation.route);
    if (
      !isSamePseudoRoute(navigation.route, resolveActiveRoute(), { allowedPanels: allowedPanelSet })
    )
      await applyPseudoRoute(navigation.route);
  }

  async function handlePseudoRoutePopState(event) {
    if (isOverlayRewindEvent(event)) return;
    if (closingPseudoRoutePanel) {
      await completePanelClose();
      return;
    }
    const routeFromState =
      event?.state && typeof event.state === "object" ? event.state.noobotPseudoRoute : null;
    const route =
      routeFromState && typeof routeFromState === "object"
        ? normalizeRoute(routeFromState)
        : parseFromLocation();
    if (
      !applyingPseudoHistory.value &&
      isSamePseudoRoute(route, resolveActiveRoute(), { allowedPanels: allowedPanelSet })
    )
      return;
    await applyPseudoRoute(route);
  }

  function openPseudoRoutePanel(route = {}) {
    if (closingPseudoRoutePanel) {
      pendingNavigation = { route: buildRouteFromCurrentState(route), mode: "push" };
      return;
    }
    const historyObject = getSafeHistory();
    const currentRoute = normalizeRoute(
      historyObject?.state?.noobotPseudoRoute || parseFromLocation(),
    );
    writePseudoRouteHistory(route, {
      mode: currentRoute.panel ? "replace" : "push",
      closeOverlays: true,
    });
  }

  return {
    applyingPseudoHistory,
    initialPseudoRouteApplied,
    normalizeRoute,
    parsePseudoRouteFromLocation: parseFromLocation,
    buildRouteFromCurrentState,
    writePseudoRouteHistory,
    applyPseudoRoute,
    pushPseudoRoute,
    openPseudoRoutePanel,
    replacePseudoRoute,
    closePseudoRoutePanel,
    handlePseudoRoutePopState,
    ...createPseudoRouteListeners(handlePseudoRoutePopState, handleNativeBack),
  };
}
