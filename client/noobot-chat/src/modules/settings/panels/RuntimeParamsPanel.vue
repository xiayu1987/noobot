<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { RUNTIME_PARAMS_API, runtimeParamEffectiveRanges } from "@noobot/shared/runtime-params";
import { useLocale } from "../../../shared/i18n/useLocale.js";
import { SettingsActionGroup, SettingsTreeWorkspace } from "../public-api.js";

const props = defineProps({
  fetcher: { type: Function, required: true },
  active: { type: Boolean, required: true },
  connected: { type: Boolean, required: true },
});
const { locale, translate } = useLocale();
const state = ref(null);
const draft = ref({});
const search = ref("");
const scope = ref("");
const busy = ref(false);

const catalog = computed(() => state.value?.catalog || []);
const effectiveRanges = computed(() =>
  state.value ? runtimeParamEffectiveRanges(catalog.value, draft.value) : new Map(),
);
const invalidKeys = computed(
  () =>
    new Set(
      catalog.value
        .filter(({ key, editable }) => {
          if (!editable) return false;
          const { minimum, maximum } = effectiveRanges.value.get(key);
          const value = draft.value[key];
          return !Number.isSafeInteger(value) || value < minimum || value > maximum;
        })
        .map(({ key }) => key),
    ),
);
const paramName = (item) =>
  item.messages ? item.messages[locale.value].name : translate(item.nameKey);
const paramDescription = (item) =>
  item.messages ? item.messages[locale.value].description : translate(item.descriptionKey);
const changes = computed(() =>
  catalog.value.filter((item) => draft.value[item.key] !== item.savedValue),
);
const navTree = computed(() => {
  const categories = new Map();
  for (const item of catalog.value) {
    if (!categories.has(item.category)) categories.set(item.category, new Map());
    const modules = categories.get(item.category);
    if (!modules.has(item.module)) {
      modules.set(item.module, {
        label: item.moduleLabel ?? translate(`runtimeParams.modules.${item.module}`),
        count: 0,
      });
    }
    modules.get(item.module).count++;
  }
  return [...categories].map(([category, modules]) => ({
    path: category,
    label: translate(`runtimeParams.categories.${category}`),
    count: [...modules.values()].reduce((sum, { count }) => sum + count, 0),
    children: [...modules].map(([module, item]) => ({
      path: `${category}.${module}`,
      ...item,
    })),
  }));
});
const scopeLabel = computed(() => {
  if (!scope.value) return translate("runtimeParams.allParameters");
  const group = navTree.value.find(({ path }) => path === scope.value.split(".")[0]);
  const module = group?.children.find(({ path }) => path === scope.value);
  if (!group) return translate("runtimeParams.allParameters");
  return module ? `${group.label} / ${module.label}` : group.label;
});
const rows = computed(() => {
  const keyword = search.value.trim().toLowerCase();
  return catalog.value.filter(
    (item) =>
      (!scope.value ||
        scope.value === item.category ||
        scope.value === `${item.category}.${item.module}`) &&
      `${item.key} ${paramName(item)} ${paramDescription(item)}`.toLowerCase().includes(keyword),
  );
});
const actions = computed(() => [
  {
    command: "reload",
    label: translate("runtimeParams.reload"),
    type: "default",
    disabled: busy.value,
  },
  {
    command: "restoreAll",
    type: "default",
    label: translate("runtimeParams.restoreAll"),
    disabled: busy.value || !state.value,
  },
  {
    command: "save",
    label: translate("runtimeParams.save", { count: changes.value.length }),
    type: "primary",
    loading: busy.value,
    disabled: !changes.value.length || invalidKeys.value.size > 0 || !props.connected,
  },
]);

function overridesFromDraft() {
  return Object.fromEntries(
    catalog.value
      .filter((item) => item.editable && draft.value[item.key] !== item.defaultValue)
      .map((item) => [item.key, draft.value[item.key]]),
  );
}

async function request(method) {
  busy.value = true;
  try {
    const response = await props.fetcher(`/api${RUNTIME_PARAMS_API}`, {
      method,
      ...(method === "PUT"
        ? {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              revision: state.value.revision,
              catalogRevision: state.value.catalogRevision,
              overrides: overridesFromDraft(),
            }),
          }
        : {}),
    });
    const result = await response.json();
    if (!response.ok || !result.ok) {
      throw new Error(
        result.code ? translate(`runtimeParams.errors.${result.code}`) : result.error,
      );
    }
    state.value = result;
    if (
      !result.catalog.some(
        (item) =>
          scope.value === item.category || scope.value === `${item.category}.${item.module}`,
      )
    )
      scope.value = "";
    draft.value = Object.fromEntries(result.catalog.map((item) => [item.key, item.savedValue]));
    if (method === "PUT") ElMessage.success(translate("runtimeParams.saved"));
  } catch (cause) {
    ElMessage.error(cause.message);
  } finally {
    busy.value = false;
  }
}

function restore(item) {
  draft.value[item.key] = item.defaultValue;
}

function restoreAll() {
  for (const item of catalog.value) if (item.editable) restore(item);
}

function handleAction(command) {
  if (command === "reload") request("GET");
  else if (command === "restoreAll") restoreAll();
  else if (command === "save" && invalidKeys.value.size === 0) request("PUT");
}

function selectScope(node) {
  scope.value = scope.value === node.path ? "" : node.path;
}

watch(
  () => [props.active, props.connected],
  ([active, connected]) => {
    if (active && connected) request("GET");
  },
  { immediate: true },
);
</script>

<template>
  <SettingsTreeWorkspace
    class="runtime-params-workspace"
    :loading="busy && !state"
    :tree-title="translate('runtimeParams.title')"
    :nodes="navTree"
    label-key="label"
    @node-click="selectScope"
  >
    <template #tree-top>
      <el-input
        v-model="search"
        class="runtime-search"
        :placeholder="translate('runtimeParams.search')"
        clearable
      />
    </template>
    <template #node="{ node }">
      <span class="node-label">{{ node.label }}</span>
      <span class="node-count">{{ node.count }}</span>
    </template>
    <template #editor-left>
      <span class="active-file noobot-flat-chip">{{ scopeLabel }}</span>
      <span
        v-if="state?.restartRequired"
        class="noobot-flat-chip runtime-pending"
        data-test="runtime-pending"
        >{{
          translate("runtimeParams.pending", {
            saved: state.revision,
            active: state.activeRevision,
          })
        }}</span
      >
    </template>
    <template #editor-right>
      <SettingsActionGroup :actions="actions" @command="handleAction" />
    </template>
    <el-scrollbar class="tree-scroll">
      <div class="users-list">
        <p class="runtime-hint">{{ translate("runtimeParams.activation") }}</p>
        <div
          v-if="changes.length"
          class="user-row noobot-flat-card noobot-list-row"
          data-test="runtime-changes"
        >
          <div class="row-header">
            <span class="user-idx">{{ translate("runtimeParams.changes") }}</span>
          </div>
          <div v-for="item in changes" :key="item.key" class="runtime-change">
            <span>{{ paramName(item) }}</span>
            <code>{{ item.savedValue }} → {{ draft[item.key] }}</code>
          </div>
        </div>
        <div
          v-for="row in rows"
          :key="row.key"
          class="user-row noobot-flat-card noobot-list-row"
          data-test="runtime-param-row"
          :data-key="row.key"
        >
          <div class="row-header">
            <span class="runtime-name">{{ paramName(row) }}</span>
            <el-button
              v-if="row.editable"
              class="icon-btn noobot-icon-button noobot-flat-inline-icon-btn"
              size="small"
              text
              :disabled="busy || draft[row.key] === row.defaultValue"
              :title="translate('runtimeParams.restore')"
              :aria-label="translate('runtimeParams.restore')"
              @click="restore(row)"
              >↺</el-button
            >
          </div>
          <p class="runtime-description">{{ paramDescription(row) }}</p>
          <div class="runtime-meta">
            <code class="noobot-flat-chip">{{ row.key }}</code>
            <span class="noobot-flat-chip"
              >{{ translate(`runtimeParams.units.${row.unit}`) }} ·
              {{ effectiveRanges.get(row.key).minimum }}–{{
                effectiveRanges.get(row.key).maximum
              }}</span
            >
            <span v-if="!row.editable" class="noobot-flat-chip">{{
              translate(`runtimeParams.fixed.${row.fixedReason}`)
            }}</span>
          </div>
          <div class="runtime-values">
            <span
              >{{ translate("runtimeParams.default") }}: <code>{{ row.defaultValue }}</code></span
            >
            <span v-if="!row.consumers"
              >{{ translate("runtimeParams.active") }}: <code>{{ row.activeValue }}</code></span
            >
            <span
              v-for="receipt in row.consumerReceipts"
              :key="receipt.surface"
              data-test="runtime-consumer-receipt"
            >
              {{ translate(`runtimeParams.surfaces.${receipt.surface}`) }}:
              {{ translate(`runtimeParams.consumerStates.${receipt.state}`) }}
              <template v-if="receipt.revision != null">
                · <code>{{ receipt.value }}</code> ·
                {{ translate("runtimeParams.consumerRevision", { revision: receipt.revision }) }}
                <strong v-if="receipt.revision !== state.revision">
                  · {{ translate("runtimeParams.consumerPending") }}</strong
                >
              </template>
            </span>
          </div>
          <el-input-number
            v-if="row.editable"
            v-model="draft[row.key]"
            class="runtime-input"
            :min="row.minimum"
            :max="row.maximum"
            :precision="0"
            :disabled="busy"
            :aria-label="paramName(row)"
            :aria-invalid="invalidKeys.has(row.key)"
            controls-position="right"
          />
          <p v-if="invalidKeys.has(row.key)" role="alert" data-test="runtime-out-of-range">
            {{ translate("runtimeParams.errors.INVALID_RUNTIME_PARAM_VALUE") }}
          </p>
        </div>
        <div v-if="state && !rows.length" class="empty-tip list-empty-tip">
          <div class="empty-icon">🔍</div>
          <p>{{ translate("runtimeParams.noMatch") }}</p>
        </div>
      </div>
    </el-scrollbar>
  </SettingsTreeWorkspace>
</template>

<style scoped>
.runtime-search {
  padding: var(--noobot-space-sm) var(--noobot-space-md) 0;
  box-sizing: border-box;
}
.node-count {
  margin-left: auto;
  color: var(--noobot-text-secondary);
  font-size: var(--noobot-font-size-xs);
}
.runtime-pending {
  color: var(--noobot-status-warning);
  white-space: normal;
  overflow-wrap: anywhere;
}
.runtime-hint,
.runtime-description {
  margin: 0;
  color: var(--noobot-text-secondary);
  font-size: var(--noobot-font-size-sm);
}
.runtime-name {
  min-width: 0;
  overflow-wrap: anywhere;
  color: var(--noobot-text-main);
  font-weight: var(--noobot-font-weight-bold);
}
.runtime-meta,
.runtime-values {
  display: flex;
  flex-wrap: wrap;
  gap: var(--noobot-space-xs);
  font-size: var(--noobot-font-size-xs);
  color: var(--noobot-text-secondary);
}
.runtime-meta > .noobot-flat-chip {
  min-width: 0;
  white-space: normal;
  overflow-wrap: anywhere;
}
.runtime-params-workspace :deep(.file-info) {
  flex-wrap: wrap;
  gap: var(--noobot-space-xs);
}
.runtime-change {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--noobot-space-sm);
  font-size: var(--noobot-font-size-sm);
}
.runtime-input {
  width: 100%;
}
</style>
