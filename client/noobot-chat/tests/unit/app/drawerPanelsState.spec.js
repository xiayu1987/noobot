/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it, vi } from "vitest";
import { buildAppShellDrawerPanels } from "../../../src/app/state/drawerPanelsState.js";

describe("drawerPanelsState", () => {
  it("builds AppShell drawer panel descriptors with existing keys, models, components and props", () => {
    const workspaceVisible = { value: true };
    const userSettingsVisible = { value: false };
    const thinkingDetailsVisible = { value: true };
    const configParamsVisible = { value: false };
    const quarantinedSessionsVisible = { value: true };
    const handleWorkspaceReset = vi.fn();
    const fetcher = vi.fn();
    const components = {
      WorkspacePanel: { name: "WorkspacePanel" },
      UserSettingsPanel: { name: "UserSettingsPanel" },
      ThinkingPanel: { name: "ThinkingPanel" },
      ConfigParamsPanel: { name: "ConfigParamsPanel" },
      QuarantinedSessionsPanel: { name: "QuarantinedSessionsPanel" },
    };

    const panels = buildAppShellDrawerPanels({
      translate: (key) => `t:${key}`,
      workspaceVisible,
      userSettingsVisible,
      thinkingDetailsVisible,
      configParamsVisible,
      quarantinedSessionsVisible,
      ...components,
      userId: "u1",
      fetcher,
      connected: true,
      isSuperAdmin: true,
      thinkingDetailsMessageItem: { id: "m1" },
      thinkingDetailsAllMessages: [{ id: "m1" }],
      thinkingDetailsRuntime: { startedAt: "start", finishedAt: "finish", terminal: true },
      getThinkingDetailsTitle: () => "Thinking Details",
      handleWorkspaceReset,
    });

    expect(panels.map((panel) => panel.key)).toEqual([
      "workspace",
      "user-settings",
      "thinking-details",
      "config-params",
      "quarantined-sessions",
    ]);
    expect(panels.map((panel) => panel.destroyOnClose === true)).toEqual([
      false,
      false,
      true,
      false,
      false,
    ]);

    expect(panels[0]).toMatchObject({
      model: workspaceVisible,
      title: "t:common.workspace",
      component: components.WorkspacePanel,
      props: {
        userId: "u1",
        fetcher,
        connected: true,
        active: true,
        isSuperAdmin: true,
      },
    });
    expect(panels[0].listeners["workspace-reset"]).toBe(handleWorkspaceReset);
    expect(panels.slice(1).map((panel) => panel.listeners)).toEqual([{}, {}, {}, {}]);
    expect(panels[1]).toMatchObject({
      model: userSettingsVisible,
      title: "t:common.userSettings",
      component: components.UserSettingsPanel,
      props: { fetcher, connected: true, active: false },
    });
    expect(panels[2]).toMatchObject({
      model: thinkingDetailsVisible,
      title: "Thinking Details",
      component: components.ThinkingPanel,
      props: {
        messageItem: { id: "m1" },
        allMessages: [{ id: "m1" }],
        runtime: { startedAt: "start", finishedAt: "finish", terminal: true },
        variant: "details",
      },
    });
    expect(panels[3]).toMatchObject({
      model: configParamsVisible,
      title: "t:common.configParams",
      component: components.ConfigParamsPanel,
      props: {
        userId: "u1",
        isSuperAdmin: true,
        fetcher,
        connected: true,
        active: false,
      },
    });
    expect(panels[4]).toMatchObject({
      model: quarantinedSessionsVisible,
      title: "t:quarantinedSessions.title",
      component: components.QuarantinedSessionsPanel,
      props: { userId: "u1", fetcher, connected: true, active: true },
    });
  });
});
