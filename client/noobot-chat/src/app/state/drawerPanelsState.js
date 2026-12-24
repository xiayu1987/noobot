/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export function buildAppShellDrawerPanels({
  translate,
  workspaceVisible,
  userSettingsVisible,
  thinkingDetailsVisible,
  configParamsVisible,
  quarantinedSessionsVisible,
  WorkspacePanel,
  UserSettingsPanel,
  ThinkingPanel,
  ConfigParamsPanel,
  QuarantinedSessionsPanel,
  userId,
  fetcher,
  connected,
  isSuperAdmin,
  thinkingDetailsMessageItem,
  thinkingDetailsAllMessages,
  thinkingDetailsRuntime,
  thinkingDetailsFetcher,
  thinkingDetailsReleaser,
  getThinkingDetailsTitle,
  handleWorkspaceReset,
}) {
  return [
    {
      key: "workspace",
      model: workspaceVisible,
      title: translate("common.workspace"),
      component: WorkspacePanel,
      props: {
        userId,
        fetcher,
        connected,
        active: Boolean(workspaceVisible?.value),
        isSuperAdmin,
      },
      listeners: { "workspace-reset": handleWorkspaceReset },
    },
    {
      key: "user-settings",
      model: userSettingsVisible,
      title: translate("common.userSettings"),
      component: UserSettingsPanel,
      props: {
        fetcher,
        connected,
        active: Boolean(userSettingsVisible?.value),
      },
      listeners: {},
    },
    {
      key: "thinking-details",
      model: thinkingDetailsVisible,
      destroyOnClose: true,
      title: getThinkingDetailsTitle(thinkingDetailsMessageItem),
      component: ThinkingPanel,
      props: {
        messageItem: thinkingDetailsMessageItem,
        allMessages: thinkingDetailsAllMessages,
        runtime: thinkingDetailsRuntime,
        fetchThinkingDetail: thinkingDetailsFetcher,
        releaseThinkingDetail: thinkingDetailsReleaser,
        variant: "details",
        userId,
      },
      listeners: {},
    },
    {
      key: "config-params",
      model: configParamsVisible,
      title: translate("common.configParams"),
      component: ConfigParamsPanel,
      props: {
        userId,
        isSuperAdmin,
        fetcher,
        connected,
        active: Boolean(configParamsVisible?.value),
      },
      listeners: {},
    },
    {
      key: "quarantined-sessions",
      model: quarantinedSessionsVisible,
      title: translate("quarantinedSessions.title"),
      component: QuarantinedSessionsPanel,
      props: { userId, fetcher, connected, active: quarantinedSessionsVisible.value },
      listeners: {},
    },
  ];
}
