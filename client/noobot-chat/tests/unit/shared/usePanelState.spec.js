/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { defineComponent, h } from "vue";
import { mount } from "@vue/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MOBILE_MEDIA_QUERY } from "@noobot/client-shared/styles/responsive-breakpoints";
import { usePanelState } from "../../../src/shared/composables/usePanelState.js";

let wrapper = null;

function mountPanelState(matches) {
  const viewport = Object.assign(new EventTarget(), { matches });
  const matchMedia = vi.fn(() => viewport);
  vi.stubGlobal("matchMedia", matchMedia);
  let panelState;
  wrapper = mount(
    defineComponent({
      setup() {
        panelState = usePanelState();
        return () => h("div");
      },
    }),
  );
  expect(matchMedia).toHaveBeenCalledExactlyOnceWith(MOBILE_MEDIA_QUERY);
  return { state: panelState, viewport };
}

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  vi.unstubAllGlobals();
});

describe("usePanelState", () => {
  it("preserves the desktop connector tool when opening a drawer", () => {
    const { state } = mountPanelState(false);

    state.openConnectors();
    state.openWorkspace();

    expect(state.workspaceVisible.value).toBe(true);
    expect(state.connectorVisible.value).toBe(true);
  });

  it("keeps mobile drawers mutually exclusive", () => {
    const { state } = mountPanelState(true);

    state.openConnectors();
    state.openWorkspace();

    expect(state.workspaceVisible.value).toBe(true);
    expect(state.connectorVisible.value).toBe(false);
  });

  it("preserves the desktop connector through quarantine drawer open and close", () => {
    const { state } = mountPanelState(false);

    state.openConnectors();
    state.openQuarantinedSessions();
    state.closeAllDrawers();

    expect(state.connectorVisible.value).toBe(true);
  });

  it("replaces the mobile sidebar with the quarantine drawer", () => {
    const { state } = mountPanelState(true);
    state.openMobileSidebar();
    state.openQuarantinedSessions();

    expect(state.mobileSidebarOpen.value).toBe(false);
    expect(state.quarantinedSessionsVisible.value).toBe(true);
    state.openWorkspace();
    expect(state.quarantinedSessionsVisible.value).toBe(false);
  });

  it("updates immediately at the media boundary and detaches when unmounted", () => {
    const { state, viewport } = mountPanelState(true);
    state.openMobileSidebar();
    expect(state.mobileSidebarOpen.value).toBe(true);

    viewport.dispatchEvent(Object.assign(new Event("change"), { matches: false }));
    expect(state.isMobile.value).toBe(false);
    expect(state.mobileSidebarOpen.value).toBe(false);

    wrapper.unmount();
    wrapper = null;
    viewport.dispatchEvent(Object.assign(new Event("change"), { matches: true }));
    expect(state.isMobile.value).toBe(false);
  });
});
