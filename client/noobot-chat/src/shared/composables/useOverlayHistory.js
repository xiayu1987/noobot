/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { getCurrentScope, onScopeDispose, watch } from "vue";

export const OVERLAY_DEPTH_STATE_KEY = "noobotOverlayDepth";
export const OVERLAY_ROUTE_QUERY_KEY = "overlay";
export const OVERLAY_ROUTE = Object.freeze({
  FILE_PREVIEW: "file-preview",
  BACKGROUND_TASK: "background-task",
});

const openOverlays = [];
const pendingOverlays = new Set();
const pendingRouteWrites = [];
const overlayRewindEvents = new WeakSet();
let reconcilingHistory = false;
let popStateListening = false;
let historyDepth = 0;

function readOverlayDepth(state) {
  const depth = Number(state && typeof state === "object" ? state[OVERLAY_DEPTH_STATE_KEY] : 0);
  return Number.isInteger(depth) && depth > 0 ? depth : 0;
}

function activeOverlayDepth() {
  return openOverlays.at(-1)?.depth ?? 0;
}

function currentOverlayRoute() {
  return openOverlays.findLast((entry) => entry.route)?.route;
}

function projectOverlayRoute(url, route) {
  if (route) url.searchParams.set(OVERLAY_ROUTE_QUERY_KEY, route);
  else url.searchParams.delete(OVERLAY_ROUTE_QUERY_KEY);
  return url;
}

function synchronizeOverlayRoute(route) {
  const url = projectOverlayRoute(new URL(window.location.href), route);
  if (url.href !== window.location.href) history.replaceState(history.state, "", url.href);
}

function reconcileOverlayHistory(mayRewind) {
  let route = currentOverlayRoute();
  synchronizeOverlayRoute(route);
  if (mayRewind && historyDepth > activeOverlayDepth()) {
    reconcilingHistory = true;
    history.back();
    return;
  }
  reconcilingHistory = false;
  for (const { write } of pendingRouteWrites.splice(0)) write(route);
  for (const entry of pendingOverlays) {
    route = entry.route || route;
    pushOverlayEntry(entry, route);
  }
  pendingOverlays.clear();
}

function closeOverlaysAbove(depth) {
  while (activeOverlayDepth() > depth) openOverlays.pop().close();
}

function handleOverlayPopState(event) {
  if (reconcilingHistory) overlayRewindEvents.add(event);
  const depth = readOverlayDepth(event.state);
  const mayRewind = reconcilingHistory || depth < historyDepth;
  historyDepth = depth;
  reconcilingHistory = true;
  closeOverlaysAbove(depth);
  reconcileOverlayHistory(mayRewind);
}

function ensureOverlayPopStateListener() {
  if (popStateListening) return;
  historyDepth = readOverlayDepth(history.state);
  synchronizeOverlayRoute(currentOverlayRoute());
  window.addEventListener("popstate", handleOverlayPopState, { capture: true });
  popStateListening = true;
}

export function isOverlayRewindEvent(event) {
  return overlayRewindEvents.has(event);
}

function discardQueuedReplacementsAndOverlays() {
  while (pendingRouteWrites.at(-1)?.mode === "replace") pendingRouteWrites.pop();
  for (const entry of pendingOverlays) entry.close();
  pendingOverlays.clear();
}

export function afterOverlayHistoryRewind(write) {
  discardQueuedReplacementsAndOverlays();
  pendingRouteWrites.push({ mode: "back", write });
  if (reconcilingHistory) {
    closeOverlaysAbove(0);
    return;
  }
  reconcilingHistory = true;
  closeOverlaysAbove(0);
  reconcileOverlayHistory(true);
}

export function writeOverlayAwareRouteHistory(mode, statePatch, buildUrl, { closeOverlays }) {
  const write = (route) => {
    const url = projectOverlayRoute(new URL(buildUrl(), window.location.href), route);
    const state = { ...history.state, ...statePatch };
    if (mode === "push") {
      delete state[OVERLAY_DEPTH_STATE_KEY];
      history.pushState(state, "", url.href);
      historyDepth = 0;
    } else {
      history.replaceState(state, "", url.href);
    }
  };
  if (mode === "push" || closeOverlays) discardQueuedReplacementsAndOverlays();
  if ((mode === "push" || closeOverlays) && !reconcilingHistory && openOverlays.length) {
    reconcilingHistory = true;
    closeOverlaysAbove(0);
    pendingRouteWrites.push({ mode, write });
    reconcileOverlayHistory(true);
    return;
  }
  if (reconcilingHistory) {
    if (closeOverlays) closeOverlaysAbove(0);
    pendingRouteWrites.push({ mode, write });
  } else write(currentOverlayRoute());
}

function pushOverlayEntry(entry, route) {
  const currentState = history.state && typeof history.state === "object" ? history.state : {};
  entry.depth = readOverlayDepth(currentState) + 1;
  openOverlays.push(entry);
  const url = projectOverlayRoute(new URL(window.location.href), route);
  history.pushState({ ...currentState, [OVERLAY_DEPTH_STATE_KEY]: entry.depth }, "", url.href);
  historyDepth = entry.depth;
}

function openOverlayEntry(close = () => {}, { route = "" } = {}) {
  if (typeof window === "undefined" || typeof history === "undefined") return () => {};
  ensureOverlayPopStateListener();
  const entry = { close, route };
  if (reconcilingHistory) pendingOverlays.add(entry);
  else pushOverlayEntry(entry, entry.route || currentOverlayRoute());
  return function releaseOverlayEntry() {
    if (pendingOverlays.delete(entry)) return;
    const index = openOverlays.indexOf(entry);
    if (index < 0) return;
    openOverlays.splice(index, 1);
    if (!reconcilingHistory) reconcileOverlayHistory(true);
  };
}

export function useOverlayHistory(visible, close, options) {
  if (typeof window !== "undefined") ensureOverlayPopStateListener();
  let release = null;
  const stop = watch(
    visible,
    (open) => {
      if (open && !release) {
        release = openOverlayEntry(() => {
          release = null;
          close();
        }, options);
        return;
      }
      if (!open && release) {
        const releaseEntry = release;
        release = null;
        releaseEntry();
      }
    },
    { immediate: true, flush: "sync" },
  );
  if (getCurrentScope()) {
    onScopeDispose(() => {
      stop();
      if (!release) return;
      const releaseEntry = release;
      release = null;
      releaseEntry();
    });
  }
}

export function trackOverlayPromise(promise, dismiss = () => {}) {
  return new Promise((resolve, reject) => {
    const release = openOverlayEntry(() => {
      dismiss();
      reject("cancel");
    });
    Promise.resolve(promise).then(
      (value) => {
        release();
        resolve(value);
      },
      (error) => {
        release();
        reject(error);
      },
    );
  });
}
