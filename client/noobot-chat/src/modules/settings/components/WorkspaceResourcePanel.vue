<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed } from "vue";
import { ElMessage } from "element-plus";
import { WORKSPACE_DIRECTORY_TREE_PROPS } from "@noobot/workspace-protocol/directory-tree";
import { Document, Folder } from "@element-plus/icons-vue";
import BaseLoadingState from "../../../shared/ui/BaseLoadingState.vue";
import SettingsPanelHeader from "./SettingsPanelHeader.vue";
import SettingsWorkspacePanel from "./SettingsWorkspacePanel.vue";
import WorkspaceResourceToolbar from "./WorkspaceResourceToolbar.vue";
import WorkspaceParamTreeSection from "./WorkspaceParamTreeSection.vue";

const props = defineProps({
  activeResourceSection: { type: String, default: "directory" },
  tree: { type: Array, default: () => [] },
  loadTreeChildren: { type: Function, required: true },
  allWorkspaceTree: { type: Array, default: () => [] },
  systemParamTreeData: { type: Array, default: () => [] },
  userParamTreeData: { type: Array, default: () => [] },
  loadingTree: { type: Boolean, default: false },
  loadingAllTree: { type: Boolean, default: false },
  loadingSystemParamCatalog: { type: Boolean, default: false },
  loadingUserParamCatalog: { type: Boolean, default: false },
  loadingFile: { type: Boolean, default: false },
  saving: { type: Boolean, default: false },
  resetting: { type: Boolean, default: false },
  syncing: { type: Boolean, default: false },
  syncingAll: { type: Boolean, default: false },
  resettingAll: { type: Boolean, default: false },
  connected: { type: Boolean, default: false },
  isSuperAdmin: { type: Boolean, default: false },
  translate: { type: Function, required: true },
});

const emit = defineEmits([
  "update:activeResourceSection",
  "refresh",
  "sync-workspace",
  "reset-workspace",
  "sync-all-workspace",
  "reset-all-workspace",
  "open-file",
  "insert-param",
]);

const sectionValue = computed({
  get: () => props.activeResourceSection,
  set: (value) => emit("update:activeResourceSection", value),
});

const refreshLoading = computed(
  () =>
    props.loadingTree ||
    props.loadingAllTree ||
    props.loadingSystemParamCatalog ||
    props.loadingUserParamCatalog ||
    props.resetting ||
    props.syncingAll,
);

function sectionClass(name) {
  return {
    "resource-collapse-item--active": sectionValue.value === name,
    "resource-collapse-item--collapsed": !!sectionValue.value && sectionValue.value !== name,
  };
}
async function loadDirectoryNode(node, resolve, reject, source) {
  if (node.level === 0) {
    resolve(source === "all" ? props.allWorkspaceTree : props.tree);
    return;
  }
  try {
    resolve(await props.loadTreeChildren(node.data.path, source));
  } catch (error) {
    ElMessage.error(error.message);
    reject();
  }
}

const loadUserNode = (node, resolve, reject) => loadDirectoryNode(node, resolve, reject, "user");
const loadAllNode = (node, resolve, reject) => loadDirectoryNode(node, resolve, reject, "all");
</script>

<template>
  <SettingsWorkspacePanel panel-class="workspace-tree">
    <SettingsPanelHeader :title="translate('settings.resources')">
      <template #right>
        <WorkspaceResourceToolbar
          :refresh-loading="refreshLoading"
          :connected="connected"
          :resetting="resetting"
          :syncing="syncing"
          :syncing-all="syncingAll"
          :translate="translate"
          @refresh="$emit('refresh')"
        />
      </template>
    </SettingsPanelHeader>
    <div class="panel-body noobot-workspace-body">
      <el-collapse v-model="sectionValue" accordion class="resource-collapse">
        <el-collapse-item
          name="directory"
          :title="translate('settings.directory')"
          class="resource-collapse-item"
          :class="sectionClass('directory')"
        >
          <div class="dir-inner-actions">
            <el-button
              class="dark-btn noobot-action-btn noobot-flat-soft-btn"
              size="small"
              :loading="syncing"
              :disabled="loadingTree || loadingFile || saving || resetting"
              :title="translate('settings.syncConfig')"
              @click="$emit('sync-workspace')"
            >
              {{ translate("settings.syncConfig") }}
            </el-button>
            <el-button
              class="danger-btn noobot-action-btn"
              size="small"
              :loading="resetting"
              :disabled="loadingTree || loadingFile || saving || syncing"
              :title="translate('settings.resetWorkspaceTitle')"
              @click="$emit('reset-workspace')"
            >
              {{ translate("settings.reset") }}
            </el-button>
          </div>
          <el-scrollbar class="tree-scroll" :aria-busy="loadingTree">
            <BaseLoadingState v-if="loadingTree" />
            <el-tree
              v-else
              :data="tree"
              node-key="path"
              :props="WORKSPACE_DIRECTORY_TREE_PROPS"
              lazy
              :load="loadUserNode"
              highlight-current
              class="custom-tree"
              @node-click="(data) => $emit('open-file', data, 'user')"
            >
              <template #default="{ data }">
                <span class="tree-node">
                  <el-icon class="node-icon">
                    <Folder v-if="data.type === 'dir'" />
                    <Document v-else />
                  </el-icon>
                  <span class="node-label">{{ data.label }}</span>
                </span>
              </template>
            </el-tree>
          </el-scrollbar>
        </el-collapse-item>
        <el-collapse-item
          v-if="isSuperAdmin"
          name="all-workspace"
          :title="translate('settings.allWorkspace')"
          class="resource-collapse-item"
          :class="sectionClass('all-workspace')"
        >
          <div class="dir-inner-actions">
            <el-button
              class="dark-btn noobot-action-btn noobot-flat-soft-btn"
              size="small"
              :loading="syncingAll"
              :disabled="
                loadingAllTree || loadingFile || saving || resetting || syncing || resettingAll
              "
              :title="translate('settings.syncAllConfig')"
              @click="$emit('sync-all-workspace')"
            >
              {{ translate("settings.syncConfig") }}
            </el-button>
            <el-button
              class="danger-btn noobot-action-btn"
              size="small"
              :loading="resettingAll"
              :disabled="
                loadingAllTree || loadingFile || saving || resetting || syncing || syncingAll
              "
              :title="translate('settings.resetAllWorkspaceKeepRuntime')"
              @click="$emit('reset-all-workspace')"
            >
              {{ translate("settings.reset") }}
            </el-button>
          </div>
          <el-scrollbar class="tree-scroll" :aria-busy="loadingAllTree">
            <BaseLoadingState v-if="loadingAllTree" />
            <el-tree
              v-else-if="activeResourceSection === 'all-workspace'"
              :data="allWorkspaceTree"
              node-key="path"
              :props="WORKSPACE_DIRECTORY_TREE_PROPS"
              lazy
              :load="loadAllNode"
              highlight-current
              class="custom-tree"
              @node-click="(data) => $emit('open-file', data, 'all')"
            >
              <template #default="{ data }">
                <span class="tree-node">
                  <el-icon class="node-icon">
                    <Folder v-if="data.type === 'dir'" />
                    <Document v-else />
                  </el-icon>
                  <span class="node-label">{{ data.label }}</span>
                </span>
              </template>
            </el-tree>
          </el-scrollbar>
        </el-collapse-item>
        <WorkspaceParamTreeSection
          name="system-params"
          :title="translate('settings.systemParams')"
          :item-class="sectionClass('system-params')"
          :tree-data="systemParamTreeData"
          :loading="loadingSystemParamCatalog"
          :translate="translate"
          @insert-param="(key) => $emit('insert-param', key)"
        />
        <WorkspaceParamTreeSection
          name="user-params"
          :title="translate('settings.userParams')"
          :item-class="sectionClass('user-params')"
          :tree-data="userParamTreeData"
          :loading="loadingUserParamCatalog"
          :translate="translate"
          @insert-param="(key) => $emit('insert-param', key)"
        />
      </el-collapse>
    </div>
  </SettingsWorkspacePanel>
</template>

<style scoped>
.dir-inner-actions {
  display: flex;
  gap: var(--noobot-space-xs);
  padding: var(--noobot-space-xs) var(--noobot-space-sm) 0 var(--noobot-space-sm);
}

.resource-collapse {
  height: 100%;
  min-height: 0;
  border: none;
  display: flex;
  flex-direction: column;
  background: transparent;
}

.resource-collapse :deep(.el-collapse-item__header) {
  height: 40px;
  line-height: var(--noobot-line-height-none);
  padding: 0 var(--noobot-space-md);
  background: var(--noobot-panel-head-bg);
  color: var(--noobot-text-main);
  border-bottom: 1px solid var(--noobot-divider);
  font-size: var(--noobot-font-size-md);
  font-weight: var(--noobot-font-weight-semibold);
}

.resource-collapse :deep(.el-collapse-item__header:hover) {
  background: var(--noobot-panel-muted);
}

.resource-collapse :deep(.el-collapse-item__wrap) {
  border-bottom: 1px solid var(--noobot-divider);
  background: color-mix(in srgb, var(--noobot-panel-bg) 92%, var(--noobot-surface-sidebar));
}

.resource-collapse :deep(.el-collapse-item__content) {
  padding: 0;
}

.resource-collapse :deep(.resource-collapse-item) {
  display: flex;
  flex-direction: column;
  min-height: 0;
  flex: 0 0 auto;
}

/* The workspace panel owns the border; the accordion has no border to overlap. */
.resource-collapse > :deep(.resource-collapse-item:last-child) {
  margin-bottom: 0;
}

.resource-collapse :deep(.resource-collapse-item--active) {
  flex: 1;
}

.resource-collapse :deep(.resource-collapse-item--active .el-collapse-item__wrap) {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.resource-collapse :deep(.resource-collapse-item--active .el-collapse-item__content) {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.resource-collapse :deep(.resource-collapse-item--collapsed) {
  margin-top: auto;
}

@media (--noobot-mobile) {
  .resource-collapse {
    height: auto;
    min-height: auto;
  }

  .resource-collapse :deep(.resource-collapse-item--active .el-collapse-item__wrap),
  .resource-collapse :deep(.resource-collapse-item--active .el-collapse-item__content) {
    height: auto;
    min-height: auto;
    overflow: visible;
  }
}
</style>
