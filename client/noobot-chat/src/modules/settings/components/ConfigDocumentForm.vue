<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed, nextTick, onBeforeUnmount, onWatcherCleanup, reactive, ref, watch } from "vue";
import { ArrowDown, InfoFilled, Warning } from "@element-plus/icons-vue";
import { MOBILE_MEDIA_QUERY } from "@noobot/client-shared/styles/responsive-breakpoints";
import ConfigIssueList from "./ConfigIssueList.vue";
import {
  CONFIG_PATH_REPRESENTATION,
  CONFIG_DOCUMENT_SCOPE,
  normalizeKnownConfigKeys,
  diagnoseConfigDocument,
  resolveConfigReferenceDocument,
} from "@noobot/agent-config-protocol";
import { useLocale } from "../../../shared/i18n/useLocale.js";
import {
  buildConfigNavTree,
  ensureConfigNavContainer,
  findConfigNavTrail,
  firstConfigNavPath,
  indexConfigIssues,
  isConfigGroupNode,
  resolveConfigNavContainer,
} from "../state/configNavigation.js";
import { resolveConfigFieldLabel } from "../state/configLabels.js";
import ConfigSectionEditor from "./ConfigSectionEditor.vue";
import ConfigValueEditor from "./ConfigValueEditor.vue";
import { CONFIG_FORM_NODE_KIND, isPlainObject } from "../state/configStructureContract.js";
import SettingsActionGroup from "./SettingsActionGroup.vue";
import SettingsTreeWorkspace from "./SettingsTreeWorkspace.vue";

const props = defineProps({
  document: { type: Object, required: true },
  scope: { type: String, default: CONFIG_DOCUMENT_SCOPE.USER },
  disabled: { type: Boolean, default: false },
  declarations: { type: Object, default: null },
  activePath: { type: String, default: "" },
  loading: { type: Boolean, default: false },
  saving: { type: Boolean, default: false },
  filePath: { type: String, default: "" },
  notice: { type: String, default: "" },
});

const emit = defineEmits(["select-path", "save"]);
const { translate } = useLocale();

const navTree = computed(() => buildConfigNavTree(props.document, props.scope));
const referenceDocument = computed(() =>
  props.scope === CONFIG_DOCUMENT_SCOPE.GLOBAL
    ? normalizeKnownConfigKeys(props.document)
    : resolveConfigReferenceDocument(props.document, props.declarations),
);
const diagnostics = computed(() =>
  diagnoseConfigDocument(referenceDocument.value, {
    representation: CONFIG_PATH_REPRESENTATION.RUNTIME,
    pathRepresentation: CONFIG_PATH_REPRESENTATION.PERSISTED,
  }),
);
const issueIndex = computed(() => indexConfigIssues(navTree.value, diagnostics.value));
const activeIssues = computed(() => {
  const fields = new Map();
  for (const issue of issueIndex.value.entries) {
    if (issue.section !== props.activePath) continue;
    if (!fields.has(issue.field)) fields.set(issue.field, []);
    fields.get(issue.field).push(issue);
  }
  return fields;
});
const sectionBody = ref(null);
const viewport = window.matchMedia?.(MOBILE_MEDIA_QUERY);
const mobile = ref(viewport?.matches ?? false);
const expanded = ref(false);
const issueRows = computed(() =>
  issueIndex.value.entries.map((issue) => ({ ...issue, label: issueLabel(issue) })),
);

function changeViewport(event) {
  mobile.value = event.matches;
  expanded.value = false;
}
viewport?.addEventListener("change", changeViewport);
onBeforeUnmount(() => viewport?.removeEventListener("change", changeViewport));
watch([() => props.activePath, () => diagnostics.value.length === 0], () => {
  expanded.value = false;
});

function issueLabel(issue) {
  return translate(`configDiagnostics.${issue.code}`, { requirement: issue.requirement });
}

async function openIssue(issue) {
  if (blocked.value || !issue.section) return;
  expanded.value = false;
  emit("select-path", issue.section);
  await nextTick();
  if (blocked.value || props.activePath !== issue.section || !sectionBody.value) return;
  const target = sectionBody.value.querySelector(`[data-issue="${CSS.escape(issue.id)}"]`);
  if (!target) throw new Error(`Missing config diagnostic target: ${issue.path}`);
  const row = target.closest(".config-field") || target;
  row?.scrollIntoView?.({ block: "center" });
  const focusTarget = mobile.value ? target : row?.querySelector("input, button") || target;
  focusTarget?.focus({ preventScroll: true });
}
const trail = computed(() => findConfigNavTrail(navTree.value, props.activePath));
const activeNav = computed(() => trail.value[trail.value.length - 1] || null);
const activeContainer = computed(() => {
  if (!activeNav.value) return undefined;
  const container = resolveConfigNavContainer(props.document, trail.value);
  if (container !== undefined) return container;
  return reactive(activeNav.value.node.kind === CONFIG_FORM_NODE_KIND.ARRAY ? [] : {});
});
const activeDeclaration = computed(() => {
  if (!activeNav.value) return undefined;
  const source = props.scope === CONFIG_DOCUMENT_SCOPE.GLOBAL ? props.document : props.declarations;
  if (source === null) return undefined;
  return resolveConfigNavContainer(source, trail.value);
});
const blocked = computed(() => props.disabled || props.loading || props.saving);
const invalidContainer = computed(() => {
  if (!activeNav.value || !isConfigGroupNode(activeNav.value.node)) return false;
  return activeNav.value.node.kind === CONFIG_FORM_NODE_KIND.ARRAY
    ? !Array.isArray(activeContainer.value)
    : !isPlainObject(activeContainer.value);
});
function replaceContainer(value) {
  if (blocked.value) return;
  const parent = resolveConfigNavContainer(props.document, trail.value.slice(0, -1));
  if (isPlainObject(parent) || Array.isArray(parent)) {
    if (value === undefined) delete parent[activeNav.value.key];
    else parent[activeNav.value.key] = value;
  }
}
const breadcrumb = computed(() =>
  trail.value.map((navNode) => resolveConfigFieldLabel(translate, navNode.key)),
);
const editorActions = computed(() => [
  {
    command: "save",
    label: translate("settings.save"),
    type: "primary",
    loading: props.saving,
    disabled: blocked.value,
  },
]);

function treeLabel(navNode) {
  return resolveConfigFieldLabel(translate, navNode.key);
}

function handleNodeClick(navNode) {
  if (blocked.value) return;
  emit("select-path", navNode.path);
}

function openEntry(entryKey) {
  if (blocked.value || !activeNav.value) return;
  const entry = activeNav.value.children.find(({ key }) => key === entryKey);
  if (!entry) throw new Error(`Missing config entry: ${entryKey}`);
  handleNodeClick(entry);
}

function handleBreadcrumb(index) {
  if (blocked.value) return;
  const navNode = trail.value[index];
  if (navNode) emit("select-path", navNode.path);
}

watch(
  [() => props.activePath, navTree],
  () => {
    if (!navTree.value.length) return;
    if (!trail.value.length) {
      emit("select-path", firstConfigNavPath(navTree.value));
      return;
    }
  },
  { immediate: true },
);

watch(
  activeContainer,
  function attachMissingSectionOnFirstWrite(container) {
    const path = trail.value;
    const document = props.document;
    if (!path.length || resolveConfigNavContainer(document, path) !== undefined) return;
    const stop = watch(
      () => Object.keys(container),
      () => {
        const parent = ensureConfigNavContainer(document, path.slice(0, -1));
        if (!isPlainObject(parent) && !Array.isArray(parent)) {
          throw new TypeError(`Invalid parent for ${path.at(-1).path}`);
        }
        parent[path.at(-1).key] = container;
      },
      { flush: "sync", once: true },
    );
    onWatcherCleanup(stop);
  },
  { immediate: true },
);
</script>

<template>
  <SettingsTreeWorkspace
    class="config-workspace"
    :loading="loading"
    :tree-title="translate('settings.configSections')"
    :nodes="navTree"
    label-key="key"
    :current-node-key="activePath"
    :expand-on-click-node="false"
    body-class="editor-body"
    @node-click="handleNodeClick"
  >
    <template #node="{ node }">
      <span class="node-label">{{ treeLabel(node) }}</span>
      <el-tag
        v-if="issueIndex.counts.has(node.path)"
        type="warning"
        size="small"
        class="issue-count"
        :aria-label="
          translate('configDiagnostics.count', { count: issueIndex.counts.get(node.path) })
        "
      >
        <el-icon><Warning /></el-icon> {{ issueIndex.counts.get(node.path) }}
      </el-tag>
      <span v-else-if="node.exists" class="node-dot" />
    </template>
    <template #editor-left>
      <el-breadcrumb class="config-breadcrumb" separator="/">
        <el-breadcrumb-item v-for="(text, index) in breadcrumb" :key="index">
          <span class="crumb-link" @click="handleBreadcrumb(index)">{{ text }}</span>
        </el-breadcrumb-item>
      </el-breadcrumb>
    </template>
    <template #editor-right>
      <el-tooltip v-if="notice && !mobile" :content="notice" placement="bottom">
        <el-icon role="status" tabindex="0" :aria-label="notice"><InfoFilled /></el-icon>
      </el-tooltip>
      <el-button
        v-if="diagnostics.length"
        type="warning"
        plain
        :icon="Warning"
        :disabled="blocked"
        :aria-expanded="expanded"
        class="noobot-action-btn noobot-flat-soft-btn issue-toggle"
        @click="expanded = !expanded"
      >
        {{ translate("configDiagnostics.count", { count: diagnostics.length }) }}
        <el-icon class="issue-chevron"><ArrowDown /></el-icon>
      </el-button>
      <SettingsActionGroup :actions="editorActions" @command="emit('save')" />
    </template>
    <ConfigIssueList
      v-if="expanded && diagnostics.length"
      class="inline-issues"
      :issues="issueRows"
      :inert="blocked"
      @select="openIssue"
    />
    <div v-if="mobile && notice" role="status" class="inline-notice">
      <el-icon class="notice-icon"><InfoFilled /></el-icon>
      <span>{{ notice }}</span>
    </div>
    <el-scrollbar v-if="activeNav" class="section-scroll">
      <div ref="sectionBody" class="section-body" :inert="blocked">
        <p v-if="filePath" class="section-file">{{ filePath }}</p>
        <el-alert
          v-for="issue in activeIssues.get(null)"
          :key="issue.id"
          class="config-alert"
          type="warning"
          show-icon
          :closable="false"
          :title="issueLabel(issue)"
          :description="issue.path"
          :data-issue="issue.id"
          tabindex="-1"
        />
        <template v-if="invalidContainer">
          <el-alert
            class="config-alert"
            type="error"
            show-icon
            :closable="false"
            :title="translate('settings.configInvalidContainer')"
          />
          <ConfigValueEditor
            :key="activeNav.path"
            :model-value="activeContainer"
            @update:model-value="replaceContainer"
          />
        </template>
        <ConfigSectionEditor
          v-else
          :key="activeNav.path"
          :node="activeNav.node"
          :container="activeContainer"
          :document="referenceDocument"
          :declaration="activeDeclaration"
          :declarations="declarations"
          @open-entry="openEntry"
        >
          <template #issues="{ field }">
            <div
              v-for="issue in activeIssues.get(field)"
              :key="issue.id"
              :data-issue="issue.id"
              role="alert"
              class="field-issue"
              tabindex="-1"
            >
              <el-icon class="issue-icon"><Warning /></el-icon>
              <span>{{ issueLabel(issue) }}</span>
              <code v-if="issue.alias">{{ issue.alias }}</code>
            </div>
          </template>
        </ConfigSectionEditor>
      </div>
    </el-scrollbar>
    <div v-else class="empty-tip">
      <p>{{ translate("settings.selectConfigSection") }}</p>
    </div>
  </SettingsTreeWorkspace>
</template>

<style scoped>
.config-alert {
  margin-bottom: var(--noobot-space-md);
  align-items: flex-start;
  overflow-wrap: anywhere;
}

.config-workspace :deep(.tree-node) {
  min-width: 0;
}

.issue-count {
  flex-shrink: 0;
}

.field-issue,
.inline-notice {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--noobot-space-2xs) var(--noobot-space-sm);
  padding: var(--noobot-space-sm) var(--noobot-space-md);
  overflow-wrap: anywhere;
  font-size: var(--noobot-font-size-sm);
  color: var(--noobot-text-secondary);
  line-height: var(--noobot-line-height-comfortable);
}

.field-issue {
  color: var(--noobot-text-main);
  background: color-mix(in srgb, var(--noobot-status-warning) 9%, transparent);
  border-radius: var(--noobot-radius-md);
  border-inline-start: 2px solid var(--noobot-status-warning);
}

.issue-icon,
.notice-icon {
  margin-top: var(--noobot-space-2xs);
}

.issue-icon {
  color: var(--noobot-status-warning);
}

.field-issue code {
  grid-column: 2;
  font-family: var(--noobot-font-mono);
  color: var(--noobot-text-secondary);
}

.inline-issues {
  flex: 0 1 auto;
  min-height: 0;
  max-height: 50%;
  overflow-y: auto;
  padding: var(--noobot-space-xs);
  border-bottom: 1px solid var(--noobot-border-weak);
}

.issue-toggle[aria-expanded="true"] .issue-chevron {
  transform: rotate(180deg);
}

.node-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--noobot-radius-pill);
  background: var(--noobot-accent);
  flex-shrink: 0;
}

.config-breadcrumb {
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
}

.crumb-link {
  cursor: pointer;
  color: var(--noobot-text-secondary);
  font-size: var(--noobot-font-size-md);
}

.crumb-link:hover {
  color: var(--noobot-text-accent);
}

.section-scroll {
  flex: 1;
  min-height: 0;
}

.section-body {
  padding: var(--noobot-space-lg) var(--noobot-space-xl);
}

.section-file {
  overflow-wrap: anywhere;
  margin: 0 0 var(--noobot-space-md);
  font-family: var(--noobot-font-mono);
  font-size: var(--noobot-font-size-xs);
  color: var(--noobot-text-secondary);
}
@media (--noobot-mobile) {
  .config-workspace :deep(.panel-head) {
    flex-wrap: wrap;
    gap: var(--noobot-space-xs);
  }

  .config-workspace :deep(.file-info) {
    flex: 1 0 100%;
    margin: 0;
  }

  .config-workspace :deep(.editor-actions) {
    margin-inline-start: auto;
  }

  .config-workspace .issue-toggle,
  .config-workspace :deep(.mobile-actions button) {
    min-height: 44px;
    min-width: 44px;
  }

  .config-breadcrumb {
    white-space: normal;
    overflow-wrap: anywhere;
    line-height: var(--noobot-line-height-comfortable);
  }

  .section-body {
    padding: var(--noobot-space-md);
  }
}
</style>
