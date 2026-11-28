<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { onBeforeUnmount, ref, watch } from "vue";
import { ElMessage } from "element-plus";
import { CONFIG_DOCUMENT_SCOPE, requireConfigDocument } from "@noobot/agent-config-protocol";
import {
  getGlobalConfigDocumentApi,
  putGlobalConfigDocumentApi,
} from "../../../infrastructure/api/chat/chatApi.js";
import { useLocale } from "../../../shared/i18n/useLocale.js";
import { buildConfigDocumentForSave, cloneConfigDocument } from "../state/configDocumentState.js";
import ConfigDocumentForm from "../components/ConfigDocumentForm.vue";

const props = defineProps({
  fetcher: { type: Function, required: true },
  connected: { type: Boolean, default: false },
  active: { type: Boolean, default: false },
});
const { translate } = useLocale();
const document = ref({});
const baseline = ref({});
const declarations = ref({});
const version = ref("");
const filePath = ref("");
const activePath = ref("");
const loading = ref(false);
const saving = ref(false);
const loadError = ref("");
const conflicted = ref(false);
let requestId = 0;

function acceptDocument(data) {
  requireConfigDocument(data.document);
  if (
    typeof data.version !== "string" ||
    !data.version ||
    typeof data.filePath !== "string" ||
    !Array.isArray(data.declarations?.toolBindings?.toolIds)
  ) {
    throw new Error(translate("settings.loadSystemConfigFailed"));
  }
  document.value = cloneConfigDocument(data.document);
  baseline.value = cloneConfigDocument(data.document);
  declarations.value = cloneConfigDocument(data.declarations);
  version.value = data.version;
  filePath.value = data.filePath;
  conflicted.value = false;
}

async function load() {
  const id = ++requestId;
  loading.value = true;
  version.value = "";
  loadError.value = "";
  try {
    const res = await getGlobalConfigDocumentApi({ fetcher: props.fetcher });
    const data = await res.json();
    if (id !== requestId) return;
    if (!res.ok || !data.ok)
      throw new Error(data.error || translate("settings.loadSystemConfigFailed"));
    acceptDocument(data);
  } catch (error) {
    if (id === requestId) loadError.value = error.message;
  } finally {
    if (id === requestId) loading.value = false;
  }
}

async function save() {
  if (!props.connected || !props.active || !version.value || loading.value || saving.value) return;
  saving.value = true;
  const id = requestId;
  try {
    const next = buildConfigDocumentForSave(
      document.value,
      baseline.value,
      declarations.value,
      CONFIG_DOCUMENT_SCOPE.GLOBAL,
    );
    const res = await putGlobalConfigDocumentApi(
      { document: next, version: version.value },
      { fetcher: props.fetcher },
    );
    const data = await res.json();
    if (id !== requestId) return;
    if (!res.ok || !data.ok) {
      if (data.errorCode === "GLOBAL_CONFIG_CONFLICT") {
        conflicted.value = true;
        throw new Error(translate("settings.systemConfigConflict"));
      }
      throw new Error(data.error || translate("settings.saveSystemConfigFailed"));
    }
    acceptDocument(data);
    ElMessage.success(translate("settings.systemConfigSaved"));
  } catch (error) {
    if (id === requestId) {
      const summary = translate("settings.saveSystemConfigFailed");
      ElMessage.error(
        conflicted.value || error.message === summary
          ? error.message
          : `${summary}: ${error.message}`,
      );
    }
  } finally {
    saving.value = false;
  }
}

watch(
  () => [props.active, props.connected],
  ([active, connected]) => {
    if (!connected) {
      requestId += 1;
      version.value = "";
      document.value = {};
      baseline.value = {};
      declarations.value = {};
      filePath.value = "";
      loadError.value = "";
      conflicted.value = false;
      loading.value = false;
      return;
    }
    if (active) {
      const hasDraft =
        version.value && JSON.stringify(document.value) !== JSON.stringify(baseline.value);
      if ((!saving.value || !version.value) && !hasDraft && !conflicted.value) load();
    } else if (loading.value) {
      requestId += 1;
      loading.value = false;
    }
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  requestId += 1;
});
</script>

<template>
  <div v-if="conflicted" role="alert">
    <p>{{ translate("settings.systemConfigConflict") }}</p>
    <el-button :disabled="saving || loading" @click="load">{{
      translate("common.refresh")
    }}</el-button>
  </div>
  <div v-if="loadError" class="empty-tip" role="alert">
    <p>{{ translate("settings.loadSystemConfigFailed") }}</p>
    <p>{{ loadError }}</p>
    <el-button :loading="loading" @click="load">{{ translate("common.refresh") }}</el-button>
  </div>
  <ConfigDocumentForm
    v-else
    :document="document"
    :scope="CONFIG_DOCUMENT_SCOPE.GLOBAL"
    :declarations="declarations"
    :active-path="activePath"
    :loading="loading"
    :saving="saving"
    :disabled="!version || !connected || !active"
    :file-path="filePath"
    :notice="translate('settings.systemConfigRestartHint')"
    @select-path="activePath = $event"
    @save="save"
  />
</template>
