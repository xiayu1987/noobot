<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed, onWatcherCleanup, ref, shallowRef, watch } from "vue";
import { ElMessage } from "element-plus";
import {
  getConfigParamsApi,
  getSystemConfigParamsActivationApi,
  putConfigParamsApi,
  getWorkspaceConfigDeclarationsApi,
  getWorkspaceFileApi,
  putWorkspaceFileApi,
} from "../../../infrastructure/api/chat/chatApi.js";
import { useLocale } from "../../../shared/i18n/useLocale.js";
import {
  requireSystemConfigParamsRevision,
  resolveToolBindingSettings,
  SYSTEM_CONFIG_PARAMS_ACTIVATION,
  SYSTEM_CONFIG_PARAMS_REVISION_CONFLICT,
} from "@noobot/agent-config-protocol";
import { updateToolNameBindings } from "../../../shared/state/toolNameBindings.js";
import { ConfigDocumentForm, SettingsJsonListEditorLayout } from "../public-api.js";
import {
  assertConfigParamListMatchesCatalog,
  configParamsFromCatalog,
  normalizeConfigParamList,
} from "../state/configParamsState.js";
import {
  CONFIG_DOCUMENT_PATH,
  buildConfigDocumentForSave,
  cloneConfigDocument,
  parseConfigDocument,
  serializeConfigDocument,
} from "../state/configDocumentState.js";
import { buildConfigNavTree, firstConfigNavPath } from "../state/configNavigation.js";
import { text } from "@noobot/shared/value";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import RuntimeParamsPanel from "./RuntimeParamsPanel.vue";
import SystemConfigPanel from "./SystemConfigPanel.vue";

const props = defineProps({
  fetcher: { type: Function, required: true },
  connected: { type: Boolean, default: false },
  active: { type: Boolean, default: false },
  userId: { type: String, default: "" },
  isSuperAdmin: { type: Boolean, default: false },
});

const CONFIG_SCOPE = "config";

const activeScope = ref("user");
const loading = ref(false);
const paramsReady = ref(false);
const paramsRefresh = ref(0);
const paramsRevision = ref();
const revisionChanged = ref(false);
let paramsSignal;
const paramsWrite = shallowRef();
const saving = computed(() => Boolean(paramsWrite.value));
const activation = ref(null);
const modelRevision = ref(null);
const activeRevision = ref(null);
const activationReadFailed = ref(false);
const activationRefresh = ref(0);
const params = ref([]);
const catalog = ref([]);
const paramsJsonDraft = ref("");
const jsonParseError = ref("");
const configDocument = ref({});
const configDocumentBaseline = ref({});
const configDeclarations = ref({});
const activeConfigPath = ref(firstConfigNavPath(buildConfigNavTree({})));
const configLoading = ref(false);
const configSaving = ref(false);
const { translate } = useLocale();
const observeActivation = computed(
  () =>
    props.active &&
    props.connected &&
    props.isSuperAdmin &&
    activeScope.value === "system" &&
    paramsReady.value &&
    !saving.value,
);

watch([observeActivation, paramsRevision, activationRefresh], ([observe, revision]) => {
  activation.value = null;
  modelRevision.value = null;
  activeRevision.value = null;
  activationReadFailed.value = false;
  if (!observe || revisionChanged.value) return;
  const controller = new AbortController();
  const { signal } = controller;
  let timer;
  onWatcherCleanup(() => {
    controller.abort();
    clearTimeout(timer);
  });

  async function refreshActivation() {
    try {
      const status = await getSystemConfigParamsActivationApi({ fetcher: props.fetcher, signal });
      if (signal.aborted) return;
      if (status.revision !== revision) {
        revisionChanged.value = true;
        return;
      }
      activation.value = status.state;
      modelRevision.value = status.modelRevision;
      activeRevision.value = status.activeRevision;
      if (status.state === SYSTEM_CONFIG_PARAMS_ACTIVATION.PENDING) {
        timer = setTimeout(
          refreshActivation,
          TIME_THRESHOLDS.client.systemConfigActivationPollIntervalMs,
        );
      }
    } catch {
      if (!signal.aborted) activationReadFailed.value = true;
    }
  }
  void refreshActivation();
});
const activeScopeLabel = computed(() =>
  activeScope.value === "system"
    ? translate("settings.systemParams")
    : translate("settings.userParams"),
);
const activeScopeFilePath = computed(() =>
  activeScope.value === "system"
    ? "workspace/config-params.json"
    : `workspace/${text(props.userId) || "<user>"}/${
        activeScope.value === CONFIG_SCOPE ? CONFIG_DOCUMENT_PATH : "config-params.json"
      }`,
);
const visibleScopes = computed(() => [
  { name: "user", label: translate("settings.userParams") },
  ...(props.isSuperAdmin ? [{ name: "system", label: translate("settings.systemParams") }] : []),
  { name: CONFIG_SCOPE, label: translate("settings.userConfig") },
  ...(props.isSuperAdmin
    ? [{ name: "global-config", label: translate("settings.systemConfig") }]
    : []),
  ...(props.isSuperAdmin ? [{ name: "runtime", label: translate("runtimeParams.title") }] : []),
]);
const editorActions = computed(() => [
  {
    command: "save",
    label: translate("settings.save"),
    type: "primary",
    className: "primary-btn",
    loading: saving.value,
    disabled: !paramsReady.value || !props.connected || revisionChanged.value,
  },
]);

function toValuesObject(list = params.value) {
  return Object.fromEntries(normalizeConfigParamList(list).map((item) => [item.key, item.value]));
}

function buildParamsJsonText(list = params.value) {
  return `${JSON.stringify({ values: toValuesObject(list) }, null, 2)}\n`;
}

function parseParamsFromJsonText(sourceText = "") {
  let parsed = {};
  try {
    parsed = JSON.parse(String(sourceText || "{}"));
  } catch (error) {
    throw new Error(`JSON parse error: ${error.message || String(error)}`);
  }
  const values = parsed?.values && typeof parsed.values === "object" ? parsed.values : {};
  return normalizeConfigParamList(
    Object.entries(values).map(([key, value]) => ({
      key: text(key),
      value: text(value),
    })),
  );
}

function syncParamsFromJsonDraft() {
  try {
    const parsedParams = parseParamsFromJsonText(paramsJsonDraft.value);
    assertConfigParamListMatchesCatalog(parsedParams, catalog.value);
    params.value = parsedParams;
    jsonParseError.value = "";
    return true;
  } catch (error) {
    jsonParseError.value =
      error?.code === "UNKNOWN_CONFIG_PARAM_KEY"
        ? translate("settings.unknownParamKey", { key: error.key })
        : error.message || translate("settings.fixJsonError");
    return false;
  }
}

const paramsJsonText = computed({
  get() {
    if (jsonParseError.value) return paramsJsonDraft.value;
    return buildParamsJsonText(params.value);
  },
  set(value) {
    paramsJsonDraft.value = String(value || "");
    syncParamsFromJsonDraft();
  },
});

async function loadParams(scope, signal) {
  loading.value = true;
  try {
    const write = paramsWrite.value;
    if (write?.scope === scope) await write.finished;
    if (signal.aborted) return;
    const res = await getConfigParamsApi({ scope, fetcher: props.fetcher, signal });
    const data = await res.json();
    if (signal.aborted) return;
    if (!res.ok || !data.ok) throw new Error(data.error || translate("settings.loadParamsFailed"));
    applyParamsSnapshot(scope, data, data.catalog);
    paramsReady.value = true;
  } catch (error) {
    if (!signal.aborted) ElMessage.error(error.message || translate("settings.loadParamsFailed"));
  } finally {
    if (!signal.aborted) loading.value = false;
  }
}

function applyParamsSnapshot(scope, { values, revision }, nextCatalog) {
  if (!Array.isArray(nextCatalog) || !values) throw new TypeError("Invalid parameter response");
  const next = configParamsFromCatalog({ catalog: nextCatalog, values });
  paramsRevision.value =
    scope === "system" ? requireSystemConfigParamsRevision(revision) : undefined;
  revisionChanged.value = false;
  catalog.value = nextCatalog;
  params.value = next;
  paramsJsonDraft.value = buildParamsJsonText(next);
  jsonParseError.value = "";
}

async function saveParams() {
  if (!props.connected || !paramsReady.value || saving.value || revisionChanged.value) return;
  const scope = activeScope.value;
  const signal = paramsSignal;
  if (scope === "system" && !props.isSuperAdmin) {
    ElMessage.warning(translate("settings.normalCannotSaveSystem"));
    return;
  }
  const { promise: finished, resolve } = Promise.withResolvers();
  paramsWrite.value = { scope, finished };
  try {
    if (!syncParamsFromJsonDraft()) {
      throw new Error(translate("settings.fixJsonError"));
    }
    const values = toValuesObject(params.value);
    const revision = paramsRevision.value;
    const res = await putConfigParamsApi({ scope, values, revision }, { fetcher: props.fetcher });
    const data = await res.json();
    const conflict = data.errorCode === SYSTEM_CONFIG_PARAMS_REVISION_CONFLICT;
    if (conflict && !signal.aborted) revisionChanged.value = true;
    if (conflict) {
      throw new Error(translate("settings.systemParamsRevisionChanged"));
    }
    if (!res.ok || !data.ok) throw new Error(data.error || translate("settings.saveParamsFailed"));
    if (!signal.aborted) applyParamsSnapshot(scope, data, catalog.value);
    ElMessage.success(translate("settings.paramsSaved"));
  } catch (error) {
    ElMessage.error(error.message || translate("settings.saveParamsFailed"));
  } finally {
    paramsWrite.value = undefined;
    resolve();
  }
}

function resolveConfigErrorText(error) {
  switch (error?.code) {
    case "INVALID_CONFIG_JSON":
      return translate("settings.invalidConfigJson");
    case "INVALID_CONFIG_ENTRY_KEY":
      return translate("settings.invalidConfigEntryKey", { field: error.details.path });
    case "MISSING_CONFIG_FIELD":
      return translate("settings.missingConfigField", { field: error.details.path });
    case "EMPTY_CONFIG_FIELD":
      return translate("settings.emptyConfigField", { field: error.details.path });
    default:
      return error?.message || translate("settings.saveConfigFailed");
  }
}

async function loadConfigDocument() {
  if (!props.connected || !props.userId) return;
  configLoading.value = true;
  try {
    const [documentResponse, declarationsResponse] = await Promise.all([
      getWorkspaceFileApi(
        { userId: props.userId, path: CONFIG_DOCUMENT_PATH },
        { fetcher: props.fetcher },
      ),
      getWorkspaceConfigDeclarationsApi({ userId: props.userId }, { fetcher: props.fetcher }),
    ]);
    const [documentData, declarationsData] = await Promise.all([
      documentResponse.json(),
      declarationsResponse.json(),
    ]);
    if (!documentResponse.ok || !documentData.ok) {
      throw new Error(documentData.error || translate("settings.loadConfigFailed"));
    }
    if (!declarationsResponse.ok || !declarationsData.ok) {
      throw new Error(declarationsData.error || translate("settings.loadConfigFailed"));
    }
    const loadedDocument = parseConfigDocument(documentData.content || "{}");
    configDocument.value = loadedDocument;
    configDocumentBaseline.value = cloneConfigDocument(loadedDocument);
    configDeclarations.value = cloneConfigDocument(declarationsData.declarations || {});
  } catch (error) {
    ElMessage.error(resolveConfigErrorText(error));
  } finally {
    configLoading.value = false;
  }
}

async function saveConfigDocument() {
  if (!props.connected || !props.userId) return;
  const userId = props.userId;
  const declarations = configDeclarations.value;
  configSaving.value = true;
  try {
    const nextDocument = buildConfigDocumentForSave(
      configDocument.value,
      configDocumentBaseline.value,
      configDeclarations.value,
    );
    const res = await putWorkspaceFileApi(
      {
        userId,
        path: CONFIG_DOCUMENT_PATH,
        content: serializeConfigDocument(nextDocument),
      },
      { fetcher: props.fetcher },
    );
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || translate("settings.saveConfigFailed"));
    }
    updateToolNameBindings(
      userId,
      resolveToolBindingSettings(declarations.toolBindings, nextDocument.tools?.bindings),
    );
    if (props.userId !== userId || !props.connected) return;
    configDocument.value = nextDocument;
    configDocumentBaseline.value = cloneConfigDocument(nextDocument);
    ElMessage.success(translate("settings.configSaved"));
  } catch (error) {
    ElMessage.error(resolveConfigErrorText(error));
  } finally {
    configSaving.value = false;
  }
}

function selectConfigPath(navPath = "") {
  activeConfigPath.value = String(navPath || "");
}

function handleEditorAction(command = "") {
  if (command !== "save") return;
  if (activeScope.value === CONFIG_SCOPE) saveConfigDocument();
  else saveParams();
}

watch(
  () => ({
    visible: props.active,
    connected: props.connected,
    scope: activeScope.value,
    userId: props.userId,
    fetcher: props.fetcher,
    isSuperAdmin: props.isSuperAdmin,
    refresh: paramsRefresh.value,
  }),
  ({ visible, connected, scope, isSuperAdmin }) => {
    paramsReady.value = false;
    paramsRevision.value = undefined;
    revisionChanged.value = false;
    loading.value = false;
    catalog.value = [];
    params.value = [];
    paramsJsonDraft.value = "";
    jsonParseError.value = "";
    if (!visible || !connected) return;
    if (scope === CONFIG_SCOPE) {
      void loadConfigDocument();
      return;
    }
    if (scope !== "user" && !(scope === "system" && isSuperAdmin)) return;
    const controller = new AbortController();
    onWatcherCleanup(() => controller.abort());
    paramsSignal = controller.signal;
    void loadParams(scope, paramsSignal);
  },
  { immediate: true, flush: "sync" },
);

watch(
  () => props.isSuperAdmin,
  (isSuperAdmin) => {
    if (!isSuperAdmin && ["system", "runtime", "global-config"].includes(activeScope.value)) {
      activeScope.value = "user";
    }
  },
);

watch(
  () => params.value,
  () => {
    if (!jsonParseError.value) {
      paramsJsonDraft.value = buildParamsJsonText(params.value);
    }
  },
  { deep: true },
);
</script>

<template>
  <el-tabs v-model="activeScope" class="settings-tabs noobot-tabs noobot-tabs--contained">
    <el-tab-pane
      v-for="scopeItem in visibleScopes"
      :key="scopeItem.name"
      :label="scopeItem.label"
      :name="scopeItem.name"
    >
      <RuntimeParamsPanel
        v-if="scopeItem.name === 'runtime' && isSuperAdmin"
        :fetcher="fetcher"
        :connected="connected"
        :active="active && activeScope === 'runtime'"
      />
      <SystemConfigPanel
        v-else-if="scopeItem.name === 'global-config' && isSuperAdmin"
        :fetcher="fetcher"
        :connected="connected"
        :active="active && activeScope === 'global-config'"
      />
      <ConfigDocumentForm
        v-else-if="scopeItem.name === CONFIG_SCOPE"
        :document="configDocument"
        :declarations="configDeclarations"
        :active-path="activeConfigPath"
        :loading="configLoading"
        :saving="configSaving"
        :file-path="activeScopeFilePath"
        @select-path="selectConfigPath"
        @save="saveConfigDocument()"
      />
      <SettingsJsonListEditorLayout
        v-else-if="scopeItem.name === activeScope"
        v-model="paramsJsonText"
        :loading="loading || saving"
        :left-title="translate('settings.paramsList', { label: activeScopeLabel })"
        :editor-file-path="activeScopeFilePath"
        :editor-actions="editorActions"
        :parse-error="jsonParseError"
        placeholder='{"values":{"DASHSCOPE_API_KEY":"..."}}'
        @editor-command="handleEditorAction"
      >
        <template #list>
          <div v-if="observeActivation" class="empty-tip" role="status">
            <template v-if="revisionChanged">
              <p>{{ translate("settings.systemParamsRevisionChanged") }}</p>
              <el-button text @click="paramsRefresh++">
                {{ translate("settings.reloadSystemParams") }}
              </el-button>
            </template>
            <p v-else-if="activationReadFailed">
              {{ translate("settings.systemParamsActivationReadFailed") }}
            </p>
            <p
              v-else-if="
                activation === SYSTEM_CONFIG_PARAMS_ACTIVATION.PENDING &&
                modelRevision === paramsRevision
              "
            >
              {{ translate("settings.modelParamsApplied") }}
            </p>
            <p v-else-if="activation">
              {{ translate(`settings.systemParamsActivation.${activation}`) }}
            </p>
            <p v-if="activeRevision && modelRevision && !revisionChanged && !activationReadFailed">
              {{
                translate("settings.activeParamsVersions", {
                  model: modelRevision.slice(0, 8),
                  runtime: activeRevision.slice(0, 8),
                })
              }}
            </p>
            <p v-if="activation && !revisionChanged && !activationReadFailed">
              {{
                translate("settings.savedParamsVersion", { revision: paramsRevision.slice(0, 8) })
              }}
              <span
                v-if="
                  modelRevision === paramsRevision &&
                  activation === SYSTEM_CONFIG_PARAMS_ACTIVATION.FAILED
                "
                >{{ translate("settings.modelParamsStillActive") }}</span
              >
            </p>
            <el-button
              v-if="
                !revisionChanged &&
                (activationReadFailed ||
                  (activation && activation !== SYSTEM_CONFIG_PARAMS_ACTIVATION.PENDING))
              "
              text
              @click="activationRefresh++"
              >{{ translate("common.refresh") }}</el-button
            >
          </div>
          <div class="users-list">
            <div
              v-for="(item, idx) in params"
              :key="idx"
              class="user-row param-row noobot-flat-card noobot-list-row"
            >
              <div class="row-header">
                <span class="user-idx param-index">Param {{ idx + 1 }}</span>
              </div>
              <el-input v-model="item.key" readonly class="noobot-input--semibold" />
              <el-input
                v-model="item.value"
                :placeholder="translate('settings.paramValue')"
                :aria-label="translate('settings.paramValue')"
                clearable
                class="noobot-input--mono"
              />
            </div>
            <div v-if="!params.length" class="empty-tip list-empty-tip">
              <div class="empty-icon">🔐</div>
              <p>{{ translate("settings.noParams") }}</p>
            </div>
          </div>
        </template>
      </SettingsJsonListEditorLayout>
    </el-tab-pane>
  </el-tabs>
</template>

<style scoped>
.param-row {
  gap: var(--noobot-space-sm);
}

.param-index {
  display: inline-flex;
  align-items: center;
  min-height: 22px;
}
</style>
