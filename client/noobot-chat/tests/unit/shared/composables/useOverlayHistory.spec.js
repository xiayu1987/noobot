/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it, vi } from "vitest";
import { effectScope, nextTick, ref } from "vue";
import {
  OVERLAY_DEPTH_STATE_KEY,
  OVERLAY_ROUTE,
  OVERLAY_ROUTE_QUERY_KEY,
  trackOverlayPromise,
  useOverlayHistory,
} from "../../../../src/shared/composables/useOverlayHistory.js";

function waitForPopState() {
  return new Promise((resolve) => window.addEventListener("popstate", resolve, { once: true }));
}

function currentDepth() {
  return window.history.state?.[OVERLAY_DEPTH_STATE_KEY] || 0;
}

function bindOverlay(visible, options) {
  const scope = effectScope();
  scope.run(() => useOverlayHistory(visible, () => (visible.value = false), options));
  return scope;
}

describe("useOverlayHistory", () => {
  it("preserves the parent pseudo route when a file preview opens and closes", async () => {
    history.replaceState({}, "", "/?session=session-1&panel=workspace");
    const visible = ref(false);
    const scope = effectScope();
    scope.run(() =>
      useOverlayHistory(visible, () => (visible.value = false), {
        route: OVERLAY_ROUTE.FILE_PREVIEW,
      }),
    );
    visible.value = true;
    const params = new URLSearchParams(location.search);
    expect(params.get(OVERLAY_ROUTE_QUERY_KEY)).toBe(OVERLAY_ROUTE.FILE_PREVIEW);
    expect(params.get("session")).toBe("session-1");
    expect(params.get("panel")).toBe("workspace");
    expect(currentDepth()).toBe(1);

    const popped = waitForPopState();
    history.back();
    await popped;
    expect(visible.value).toBe(false);
    expect(location.search).toBe("?session=session-1&panel=workspace");
    scope.stop();
    history.replaceState({}, "", "/");
  });

  it("closes only the top-most overlay on back navigation", async () => {
    const parent = ref(false);
    const child = ref(false);
    const scopes = [bindOverlay(parent), bindOverlay(child)];

    parent.value = true;
    child.value = true;
    expect(currentDepth()).toBe(2);

    window.history.back();
    await waitForPopState();
    expect(child.value).toBe(false);
    expect(parent.value).toBe(true);

    window.history.back();
    await waitForPopState();
    expect(parent.value).toBe(false);
    expect(currentDepth()).toBe(0);
    scopes.forEach((scope) => scope.stop());
  });

  it("rewinds its own entry when the UI closes the overlay", async () => {
    const visible = ref(false);
    const scope = bindOverlay(visible);
    visible.value = true;
    expect(currentDepth()).toBe(1);

    const popped = waitForPopState();
    visible.value = false;
    await popped;
    expect(currentDepth()).toBe(0);
    scope.stop();
  });

  it.each(["back", "close"])("skips an inactive parent on %s", async (exit) => {
    const outer = ref(true);
    const parent = ref(true);
    const child = ref(true);
    const scopes = [bindOverlay(outer), bindOverlay(parent), bindOverlay(child)];
    try {
      parent.value = false;
      expect(currentDepth()).toBe(3);
      const popped = waitForPopState();
      if (exit === "back") history.back();
      else child.value = false;
      await popped;
      expect(child.value).toBe(false);
      await vi.waitFor(() => expect(currentDepth()).toBe(1));
      expect(outer.value).toBe(true);
    } finally {
      const popped = waitForPopState();
      if (currentDepth() === 1) outer.value = false;
      else history.go(-currentDepth());
      await popped;
      scopes.forEach((scope) => scope.stop());
    }
  });

  it("projects each queued overlay entry using the most recent routed overlay", async () => {
    const preview = ref(true);
    const dialog = ref(false);
    const help = ref(false);
    const scopes = [
      bindOverlay(preview, { route: OVERLAY_ROUTE.FILE_PREVIEW }),
      bindOverlay(dialog),
      bindOverlay(help),
    ];
    try {
      const rewound = waitForPopState();
      preview.value = false;
      dialog.value = true;
      preview.value = true;
      help.value = true;
      await rewound;

      for (const depth of [3, 2, 1]) {
        expect(currentDepth()).toBe(depth);
        expect(new URLSearchParams(location.search).get(OVERLAY_ROUTE_QUERY_KEY)).toBe(
          depth === 1 ? null : OVERLAY_ROUTE.FILE_PREVIEW,
        );
        const popped = waitForPopState();
        history.back();
        await popped;
      }
      expect(currentDepth()).toBe(0);
      expect([dialog.value, preview.value, help.value]).toEqual([false, false, false]);
    } finally {
      if (currentDepth() > 0) {
        const popped = waitForPopState();
        history.go(-currentDepth());
        await popped;
      }
      scopes.forEach((scope) => scope.stop());
    }
  });

  it("pushes a reopened overlay on the parent reached by the pending rewind", async () => {
    const visible = ref(true);
    const scope = bindOverlay(visible);
    const rewound = waitForPopState();
    visible.value = false;
    visible.value = true;
    await rewound;
    expect(visible.value).toBe(true);
    expect(currentDepth()).toBe(1);

    const popped = waitForPopState();
    history.back();
    await popped;
    expect(visible.value).toBe(false);
    expect(currentDepth()).toBe(0);
    scope.stop();
  });

  it("removes a closed lower preview from the URL without dismissing the upper overlay", async () => {
    const base = "/?session=session-2&panel=workspace";
    history.replaceState({}, "", base);
    const preview = ref(true);
    const dialog = ref(true);
    const previewScope = bindOverlay(preview, { route: OVERLAY_ROUTE.FILE_PREVIEW });
    const dialogScope = bindOverlay(dialog);
    expect(new URLSearchParams(location.search).get(OVERLAY_ROUTE_QUERY_KEY)).toBe(
      OVERLAY_ROUTE.FILE_PREVIEW,
    );

    preview.value = false;
    expect(dialog.value).toBe(true);
    expect(currentDepth()).toBe(2);
    expect(location.search).toBe(base.slice(1));

    const back = waitForPopState();
    history.back();
    await back;
    await vi.waitFor(() => expect(currentDepth()).toBe(0));
    expect(dialog.value).toBe(false);
    for (const depth of [1, 2]) {
      const forward = waitForPopState();
      history.forward();
      await forward;
      expect(currentDepth()).toBe(depth);
      expect(location.search).toBe(base.slice(1));
      expect(preview.value).toBe(false);
      expect(dialog.value).toBe(false);
    }
    const returned = waitForPopState();
    history.go(-2);
    await returned;
    previewScope.stop();
    dialogScope.stop();
    history.replaceState({}, "", "/");
  });

  it("does not push again while the overlay stays open", async () => {
    const pushSpy = vi.spyOn(window.history, "pushState");
    const visible = ref(true);
    const scope = bindOverlay(visible);
    visible.value = true;
    await nextTick();
    expect(pushSpy).toHaveBeenCalledTimes(1);
    expect(currentDepth()).toBe(1);
    pushSpy.mockRestore();

    const popped = waitForPopState();
    scope.stop();
    await popped;
    expect(currentDepth()).toBe(0);
  });

  it("rejects a tracked promise with cancel on back navigation", async () => {
    let dismissed = false;
    const tracked = trackOverlayPromise(new Promise(() => {}), () => (dismissed = true));
    expect(currentDepth()).toBe(1);

    window.history.back();
    await expect(tracked).rejects.toBe("cancel");
    expect(dismissed).toBe(true);
    expect(currentDepth()).toBe(0);
  });

  it("settles a tracked promise normally and rewinds its entry", async () => {
    const popped = waitForPopState();
    await expect(trackOverlayPromise(Promise.resolve("confirm"))).resolves.toBe("confirm");
    await popped;
    expect(currentDepth()).toBe(0);
  });
});
