<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { ref } from "vue";
import { useViewportDismiss } from "../../shared/composables/useViewportDismiss.js";
import { Menu, MoreFilled, Refresh, Setting } from "@element-plus/icons-vue";
import { useLocale } from "../../shared/i18n/useLocale.js";
import { useTheme } from "@noobot/client-shared/theme";

defineProps({
  title: { type: String, default: "" },
  userId: { type: String, default: "" },
  isSuperAdmin: { type: Boolean, default: false },
  canUseIde: { type: Boolean, default: false },
});

const emit = defineEmits([
  "toggle-sidebar",
  "open-openvscode",
  "open-workspace",
  "open-user-settings",
  "open-config-params",
]);
const { translate, locale, setLocale } = useLocale();
const { theme, applyTheme } = useTheme();
const settingsDropdown = ref(null);
const mobileDropdown = ref(null);
useViewportDismiss(() => {
  settingsDropdown.value?.handleClose();
  mobileDropdown.value?.handleClose();
});

function reloadPage() {
  const desktopReload = window.noobotDesktop?.reload;
  if (typeof desktopReload === "function") {
    return desktopReload().catch(() => window.location.reload());
  }
  window.location.reload();
}

function handleHeaderAction(command = "") {
  if (command === "reload") return reloadPage();
  if (command === "openvscode") return emit("open-openvscode");
  if (command === "workspace") return emit("open-workspace");
  if (command === "user-settings") return emit("open-user-settings");
  if (command === "config-params") return emit("open-config-params");
  if (command === "lang_zh") return setLocale("zh-CN");
  if (command === "lang_en") return setLocale("en-US");
  if (command === "theme_system") return applyTheme("system");
  if (command === "theme_dark") return applyTheme("dark");
  if (command === "theme_light") return applyTheme("light");
}
</script>

<template>
  <header class="chat-header">
    <div class="chat-header-main">
      <button
        class="mobile-menu-btn noobot-action-btn noobot-icon-button noobot-flat-soft-btn"
        type="button"
        @click="emit('toggle-sidebar')"
        :title="translate('common.openSidebar')"
      >
        <el-icon><Menu /></el-icon>
      </button>
      <div class="header-info">
        <h2 class="head-title">{{ title || translate("common.session") }}</h2>
        <span class="head-sub">{{ translate("common.currentUser", { userId }) }}</span>
      </div>
      <div class="header-spacer"></div>
      <div class="desktop-header-actions">
        <el-button
          v-if="canUseIde || isSuperAdmin"
          class="workspace-btn noobot-action-btn noobot-flat-soft-btn"
          @click="emit('open-openvscode')"
        >
          {{ translate("common.openVSCode") }}
        </el-button>
        <el-button
          class="workspace-btn noobot-action-btn noobot-flat-soft-btn"
          @click="emit('open-workspace')"
        >
          {{ translate("common.workspace") }}
        </el-button>
        <el-button
          v-if="isSuperAdmin"
          class="workspace-btn noobot-action-btn noobot-flat-soft-btn"
          @click="emit('open-user-settings')"
        >
          {{ translate("common.userSettings") }}
        </el-button>
        <el-button
          class="workspace-btn noobot-action-btn noobot-flat-soft-btn"
          @click="emit('open-config-params')"
        >
          {{ translate("common.configParams") }}
        </el-button>
        <el-button
          class="workspace-btn settings-btn noobot-action-btn noobot-icon-button noobot-flat-soft-btn"
          native-type="button"
          :icon="Refresh"
          :title="translate('common.refresh')"
          @click="reloadPage"
        />
        <el-dropdown
          ref="settingsDropdown"
          class="settings-dropdown"
          trigger="click"
          popper-class="noobot-dropdown-popper noobot-settings-dropdown"
          @command="handleHeaderAction"
        >
          <el-button
            class="workspace-btn settings-btn noobot-action-btn noobot-icon-button noobot-flat-soft-btn"
            native-type="button"
            :icon="Setting"
            :title="translate('common.moreActions')"
          />
          <template #dropdown>
            <el-dropdown-menu>
              <el-dropdown-item disabled
                >{{ translate("common.english") }} /
                {{ translate("common.chinese") }}</el-dropdown-item
              >
              <el-dropdown-item
                :command="'lang_zh'"
                :class="{ 'is-selected': locale === 'zh-CN' }"
                >{{ translate("common.chinese") }}</el-dropdown-item
              >
              <el-dropdown-item
                :command="'lang_en'"
                :class="{ 'is-selected': locale === 'en-US' }"
                >{{ translate("common.english") }}</el-dropdown-item
              >
              <el-dropdown-item divided disabled
                >{{ translate("common.themeSystem") }} / {{ translate("common.themeDark") }} /
                {{ translate("common.themeLight") }}</el-dropdown-item
              >
              <el-dropdown-item
                :command="'theme_system'"
                :class="{ 'is-selected': theme === 'system' }"
                >{{ translate("common.themeSystem") }}</el-dropdown-item
              >
              <el-dropdown-item
                :command="'theme_dark'"
                :class="{ 'is-selected': theme === 'dark' }"
                >{{ translate("common.themeDark") }}</el-dropdown-item
              >
              <el-dropdown-item
                :command="'theme_light'"
                :class="{ 'is-selected': theme === 'light' }"
                >{{ translate("common.themeLight") }}</el-dropdown-item
              >
            </el-dropdown-menu>
          </template>
        </el-dropdown>
      </div>
      <el-dropdown
        ref="mobileDropdown"
        class="mobile-header-actions"
        trigger="click"
        popper-class="noobot-dropdown-popper noobot-settings-dropdown"
        @command="handleHeaderAction"
      >
        <el-button
          class="mobile-menu-btn noobot-action-btn noobot-icon-button noobot-flat-soft-btn"
          native-type="button"
          :icon="MoreFilled"
          :title="translate('common.moreActions')"
        />
        <template #dropdown>
          <el-dropdown-menu>
            <el-dropdown-item v-if="canUseIde || isSuperAdmin" command="openvscode">{{
              translate("common.openVSCode")
            }}</el-dropdown-item>
            <el-dropdown-item command="workspace">{{
              translate("common.workspace")
            }}</el-dropdown-item>
            <el-dropdown-item v-if="isSuperAdmin" command="user-settings">{{
              translate("common.userSettings")
            }}</el-dropdown-item>
            <el-dropdown-item command="config-params">{{
              translate("common.configParams")
            }}</el-dropdown-item>
            <el-dropdown-item divided command="reload">{{
              translate("common.refresh")
            }}</el-dropdown-item>
            <el-dropdown-item divided command="lang_zh">{{
              translate("common.chinese")
            }}</el-dropdown-item>
            <el-dropdown-item command="lang_en">{{ translate("common.english") }}</el-dropdown-item>
            <el-dropdown-item divided command="theme_system">{{
              translate("common.themeSystem")
            }}</el-dropdown-item>
            <el-dropdown-item command="theme_dark">{{
              translate("common.themeDark")
            }}</el-dropdown-item>
            <el-dropdown-item command="theme_light">{{
              translate("common.themeLight")
            }}</el-dropdown-item>
          </el-dropdown-menu>
        </template>
      </el-dropdown>
    </div>
  </header>
</template>

<style scoped>
.chat-header {
  min-height: var(--noobot-header-height);
  flex-shrink: 0;
  box-sizing: border-box;
  padding: var(--noobot-space-sm) var(--noobot-space-2xl);
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: var(--noobot-space-xs);
  background: var(--noobot-panel-bg);
  border-bottom: 1px solid var(--noobot-border-weak);
  z-index: 10;
}

.chat-header-main {
  min-height: var(--noobot-panel-header-height);
  display: flex;
  align-items: center;
  gap: var(--noobot-space-lg);
}

.mobile-menu-btn {
  display: none;
  width: var(--noobot-control-height-md);
  height: var(--noobot-control-height-md);
  min-width: var(--noobot-control-height-md);
  min-height: var(--noobot-control-height-md);
  max-width: var(--noobot-control-height-md);
  max-height: var(--noobot-control-height-md);
  flex: 0 0 var(--noobot-control-height-md);
  line-height: var(--noobot-line-height-none);
}

.mobile-menu-btn :deep(.el-icon) {
  margin: 0;
}

.header-info {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  justify-content: center;
}

.header-spacer {
  display: none;
}

.workspace-btn {
  height: var(--noobot-control-height-sm);
  margin-left: 0;
}

.workspace-btn:not(.noobot-icon-button) {
  border-radius: var(--noobot-radius-sm);
  padding: 0 var(--noobot-space-md);
}

.desktop-header-actions {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: var(--noobot-space-sm);
}

.settings-btn {
  width: var(--noobot-control-icon-size);
  height: var(--noobot-control-icon-size);
  min-width: var(--noobot-control-icon-size);
}

.mobile-header-actions {
  display: none;
}

.head-title {
  margin: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--noobot-font-size-md);
  font-weight: var(--noobot-font-weight-semibold);
  color: var(--noobot-text-strong);
}

.head-sub {
  font-size: var(--noobot-font-size-sm);
  line-height: var(--noobot-line-height-comfortable);
  color: var(--noobot-text-secondary);
  margin-top: var(--noobot-space-3xs);
  overflow-wrap: anywhere;
}

@media (--noobot-mobile) {
  .mobile-menu-btn {
    display: inline-flex;
  }

  .head-sub {
    display: none;
  }

  .chat-header {
    min-height: var(--noobot-header-height-mobile);
    padding: 0 max(var(--noobot-space-xl), env(safe-area-inset-left)) 0
      max(var(--noobot-space-xl), env(safe-area-inset-right));
    gap: var(--noobot-space-2xs);
  }

  .chat-header-main {
    min-height: 38px;
  }
}

@media (--noobot-header-narrow) {
  .desktop-header-actions {
    display: none;
  }

  .mobile-header-actions {
    display: inline-flex;
  }
}
</style>
