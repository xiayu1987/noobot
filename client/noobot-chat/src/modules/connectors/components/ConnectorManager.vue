<!--
  Copyright (c) 2026 xiayu
  Contact: 126240622+xiayu1987@users.noreply.github.com
  SPDX-License-Identifier: MIT
-->
<script setup>
import { computed, onMounted, onWatcherCleanup, reactive, ref, watch } from "vue";
import {
  CONNECTOR_PORT,
  CONNECTOR_TRUST_ACTION,
  CONNECTOR_TRUST_KIND,
  requireConnectorList,
} from "@noobot/connector-protocol";
import LoadingStatus from "@noobot/client-shared/ui/loading-status";
import {
  CircleCheckFilled,
  CircleCloseFilled,
  Connection,
  Delete,
  Link,
  Plus,
  RefreshLeft,
  SwitchButton,
  WarningFilled,
} from "@element-plus/icons-vue";
import { ElMessage } from "element-plus";
import {
  readConnectors,
  subscribeConnectorStatus,
} from "../../../infrastructure/api/connectors/connectorService.js";
import { overlayMessageBox } from "../../../shared/composables/overlayMessageBox.js";
import {
  connectUserConnector,
  createUserConnector,
  deleteUserConnector,
  disconnectUserConnector,
  getConnectorCatalog,
  listUserConnectors,
} from "../../../infrastructure/api/connectors/connectorApi.js";
import { useLocale } from "../../../shared/i18n/useLocale.js";
import BaseLoadingState from "../../../shared/ui/BaseLoadingState.vue";
import SideDrawer from "@noobot/client-shared/ui/side-drawer";
import { useOverlayHistory } from "../../../shared/composables/useOverlayHistory.js";
import { text } from "@noobot/shared/value";

const props = defineProps({
  userId: { type: String, default: "" },
  connected: { type: Boolean, default: false },
  fetcher: { type: Function, required: true },
  compact: { type: Boolean, default: false },
  showHeader: { type: Boolean, default: true },
});
const emit = defineEmits(["changed"]);
const { translate } = useLocale();
const catalog = ref([]);
const connectors = ref([]);
const loading = ref(false);
const connectionFailure = ref(null);
const catalogError = ref("");
const listError = ref("");
const dialogVisible = ref(false);
watch([() => props.userId, () => props.connected], () => {
  connectionFailure.value = null;
  catalogError.value = "";
  listError.value = "";
  connectors.value = [];
  dialogVisible.value = false;
});
useOverlayHistory(dialogVisible, () => (dialogVisible.value = false));
const form = reactive({ name: "", type: "", subType: "", parameters: {} });
let refreshRevision = 0;

const types = computed(() => [...new Set(catalog.value.map((item) => item.type))]);
const subTypes = computed(() =>
  catalog.value.filter((item) => item.type === form.type).map((item) => item.subType),
);
const definition = computed(() =>
  catalog.value.find((item) => item.type === form.type && item.subType === form.subType),
);
const connectedConnectors = computed(() =>
  connectors.value.filter((connector) => connector.status === "connected"),
);

function resetParameters() {
  form.parameters = Object.fromEntries(
    (definition.value?.fields || [])
      .filter((field) => field.defaultValue !== undefined)
      .map((field) => [field.name, field.defaultValue]),
  );
}

watch(
  () => form.type,
  () => {
    form.subType = subTypes.value[0] || "";
    resetParameters();
  },
);
watch(() => form.subType, resetParameters);
watch(dialogVisible, (visible) => {
  if (visible) return;
  form.name = "";
  resetParameters();
});

async function parseResponse(response) {
  const payload = await response.json();
  if (!response.ok || payload?.ok !== true)
    throw new Error(payload?.error || "connector_request_failed");
  return payload;
}

function connectionMessage(connector) {
  if (connector.status === "connected") {
    if (connector.trustError)
      return `${translate("connectors.trustError")} ${connector.trustError}`;
    if (connector.pendingTrustKind === CONNECTOR_TRUST_KIND.SSH)
      return translate("connectors.sshPending");
    return "";
  }
  return connectionFailure.value?.connectorId === connector.connectorId
    ? connectionFailure.value.message
    : connector.statusMessage;
}

function connectorStatusesChanged(previous, items) {
  if (previous.length !== items.length) return true;
  const byId = new Map();
  for (const item of items) byId.set(item.connectorId, item);
  return previous.some((old) => {
    const current = byId.get(old.connectorId);
    return !current || current.status !== old.status;
  });
}

function replaceConnectors(items) {
  listError.value = "";
  connectors.value = items;
}

async function refresh() {
  const revision = ++refreshRevision;
  const requestedUserId = text(props.userId);
  if (!props.connected || !requestedUserId) {
    catalogError.value = "";
    listError.value = "";
    catalog.value = [];
    connectors.value = [];
    loading.value = false;
    return;
  }
  loading.value = true;
  try {
    const [definitions, items] = await Promise.allSettled([
      getConnectorCatalog({ fetcher: props.fetcher }).then(parseResponse),
      readConnectors(listUserConnectors, requestedUserId, props.fetcher),
    ]);
    if (revision !== refreshRevision || requestedUserId !== text(props.userId)) {
      return;
    }
    if (definitions.status === "rejected") throw definitions.reason;
    if (!Array.isArray(definitions.value.catalog))
      throw new TypeError("connector_catalog_response_invalid");
    catalog.value = definitions.value.catalog;
    catalogError.value = "";
    if (items.status === "fulfilled") replaceConnectors(items.value);
    else listError.value = items.reason.message;
    if (!form.type) form.type = types.value[0] || "";
  } catch (error) {
    if (revision === refreshRevision) {
      catalogError.value = error.message;
      ElMessage.error(error.message);
    }
  } finally {
    if (revision === refreshRevision) loading.value = false;
  }
}

function requirePendingTrust(connection, connectorId, confirmed) {
  const trust = connection?.certificate;
  if (!trust) return null;
  const validKind = Object.values(CONNECTOR_TRUST_KIND).includes(trust.kind);
  if (
    !connectorId ||
    connectorId !== connection.connector?.connectorId ||
    confirmed.has(trust.kind) ||
    !validKind
  ) {
    throw new Error(translate("connectors.status.error"));
  }
  return trust;
}

const trustPromptKeys = Object.freeze({
  [CONNECTOR_TRUST_KIND.TLS]: "connectors.trustCertificate",
  [CONNECTOR_TRUST_KIND.SSH]: "connectors.trustSshKey",
  [CONNECTOR_TRUST_KIND.SSH_TUNNEL]: "connectors.trustSshTunnel",
});

function describeTrustRequest(trust) {
  const ssh = trust.kind === CONNECTOR_TRUST_KIND.SSH;
  const prompt = translate(trustPromptKeys[trust.kind]);
  const details =
    trust.kind === CONNECTOR_TRUST_KIND.TLS
      ? `${trust.serverName}\nSHA-256: ${trust.fingerprint}\n${trust.expires}`
      : trust.fingerprint;
  return { ssh, prompt, message: `${prompt}\n${trust.host}:${trust.port}\n${details}` };
}

async function confirmTrust(trust, userId, connectorId) {
  const request = describeTrustRequest(trust);
  try {
    await overlayMessageBox.confirm(request.message, translate("connectors.management"), {
      type: "warning",
      confirmButtonText: translate("connectors.rememberCertificate"),
    });
    return true;
  } catch (reason) {
    if (reason !== "cancel" && reason !== "close") throw reason;
    if (!request.ssh && props.userId === userId && props.connected)
      connectionFailure.value = { connectorId, message: request.prompt };
    return false;
  }
}

async function finishConnection(connection, userId, connectorId) {
  if (!props.connected || userId !== props.userId) return;
  const confirmed = new Set();
  while (connection?.certificate) {
    const trust = requirePendingTrust(connection, connectorId, confirmed);
    if (!(await confirmTrust(trust, userId, connectorId))) return;
    if (props.userId !== userId || !props.connected) return;
    confirmed.add(trust.kind);
    const result = await parseResponse(
      await connectUserConnector({ userId, connectorId, fetcher: props.fetcher, trust }),
    );
    if (props.userId !== userId || !props.connected) return;
    connection = result.connection;
  }
  if (connection?.connected !== true)
    throw new Error(connection?.connector?.statusMessage || translate("connectors.status.error"));
}

async function addConnector() {
  if (loading.value || !dialogVisible.value || !props.connected) return;
  const userId = props.userId;
  let connectorId;
  loading.value = true;
  try {
    const payload = await parseResponse(
      await createUserConnector({
        userId: props.userId,
        connector: {
          name: form.name,
          instanceType: definition.value?.instanceType,
          parameters: form.parameters,
        },
        fetcher: props.fetcher,
      }),
    );
    if (props.userId !== userId) return;
    connectorId = payload.connection?.connector?.connectorId;
    dialogVisible.value = false;
    await finishConnection(payload.connection, userId, connectorId);
  } catch (error) {
    if (props.userId !== userId) return;
    const message = error?.message || translate("connectors.status.error");
    if (connectorId) connectionFailure.value = { connectorId, message };
    ElMessage.error(message);
  } finally {
    await refresh();
    emit("changed");
  }
}

async function setConnection(connector, shouldConnect, trust) {
  if (loading.value) return;
  const userId = props.userId;
  connectionFailure.value = null;
  loading.value = true;
  try {
    const action = shouldConnect ? connectUserConnector : disconnectUserConnector;
    const payload = await parseResponse(
      await action({
        userId: props.userId,
        connectorId: connector.connectorId,
        trust,
        fetcher: props.fetcher,
      }),
    );
    if (shouldConnect) await finishConnection(payload.connection, userId, connector.connectorId);
  } catch (error) {
    if (userId === props.userId) {
      const message = error?.message || translate("connectors.status.error");
      connectionFailure.value = { connectorId: connector.connectorId, message };
      ElMessage.error(message);
    }
  } finally {
    await refresh();
    emit("changed");
  }
}

async function removeConnector(connector) {
  const userId = props.userId;
  await overlayMessageBox.confirm(
    translate("connectors.deleteConfirm"),
    translate("connectors.management"),
    { type: "warning" },
  );
  if (props.userId !== userId || !props.connected) return;
  loading.value = true;
  try {
    const payload = await parseResponse(
      await deleteUserConnector({
        userId,
        connectorId: connector.connectorId,
        fetcher: props.fetcher,
      }),
    );
    if (userId !== props.userId || !props.connected) return;
    replaceConnectors(requireConnectorList(payload.connectors));
    emit("changed");
  } catch (error) {
    ElMessage.error(error.message);
  } finally {
    if (userId === props.userId) loading.value = false;
  }
}

watch(
  [catalogError, loading, () => props.connected, () => props.userId, () => props.fetcher],
  ([catalogFailure, busy, online, userId, fetcher]) => {
    if (!online || !userId || busy || catalogFailure) return;
    onWatcherCleanup(
      subscribeConnectorStatus({
        userId,
        fetcher,
        list: listUserConnectors,
        receive(items) {
          const previous = connectors.value;
          replaceConnectors(items);
          if (connectorStatusesChanged(previous, items)) emit("changed");
        },
        failed(error) {
          listError.value = error.message;
        },
      }),
    );
  },
);

onMounted(refresh);
watch(() => [props.connected, props.userId], refresh);
</script>

<template>
  <section class="connector-manager noobot-loading-host" :class="{ compact }" :aria-busy="loading">
    <BaseLoadingState v-if="loading" overlay />
    <header v-if="showHeader" class="manager-header">
      <span class="manager-title"
        ><el-icon><Connection /></el-icon>{{ translate("connectors.management") }}
        <el-tag
          v-if="!catalogError && !listError"
          class="manager-count"
          size="small"
          type="success"
          >{{ connectedConnectors.length }}</el-tag
        ></span
      >
      <span class="manager-actions">
        <el-button
          class="noobot-icon-button"
          text
          circle
          :title="translate('common.refresh')"
          :disabled="loading"
          @click="refresh"
          ><el-icon><RefreshLeft /></el-icon
        ></el-button>
        <el-button
          class="noobot-icon-button"
          type="primary"
          circle
          :title="translate('connectors.add')"
          :disabled="loading || !!catalogError"
          @click="dialogVisible = true"
          ><el-icon><Plus /></el-icon
        ></el-button>
      </span>
    </header>
    <div v-if="catalogError" role="alert">{{ catalogError }}</div>
    <div v-if="listError" role="alert">{{ listError }}</div>
    <div v-if="!catalogError && !listError" class="connector-list">
      <div
        v-for="connector in connectors"
        :key="connector.connectorId"
        class="connector-row noobot-subtle-row"
      >
        <span class="connector-identity">
          <strong>{{ connector.name }}</strong>
          <small class="connector-meta">
            <span>{{ connector.type }} / {{ connector.subType }}</span>
            <LoadingStatus
              v-if="connector.status === 'connecting'"
              :text="translate('connectors.status.connecting')"
            />
            <el-icon
              v-else
              class="connector-status-icon"
              :class="`is-${connector.status}`"
              :title="translate(`connectors.status.${connector.status}`)"
              :aria-label="translate(`connectors.status.${connector.status}`)"
            >
              <CircleCheckFilled v-if="connector.status === 'connected'" />
              <WarningFilled v-else-if="connector.status === 'error'" />
              <CircleCloseFilled v-else />
            </el-icon>
          </small>
          <small v-if="connectionMessage(connector)" role="alert" class="connector-failure">{{
            connectionMessage(connector)
          }}</small>
        </span>
        <span class="connector-row-actions">
          <el-button
            v-if="
              connector.status === 'connected' &&
              (connector.pendingTrustKind || connector.trustError)
            "
            class="noobot-icon-button"
            text
            circle
            :disabled="loading"
            :title="translate('connectors.retryTrust')"
            @click="setConnection(connector, true, CONNECTOR_TRUST_ACTION.RETRY)"
            ><el-icon><RefreshLeft /></el-icon
          ></el-button>
          <el-button
            class="noobot-icon-button"
            text
            circle
            :title="
              connector.status === 'connected'
                ? translate('connectors.disconnect')
                : translate('connectors.connect')
            "
            @click="setConnection(connector, connector.status !== 'connected')"
            ><el-icon
              ><SwitchButton v-if="connector.status === 'connected'" /><Link v-else /></el-icon
          ></el-button>
          <el-button
            class="noobot-icon-button"
            text
            circle
            type="danger"
            :title="translate('common.delete')"
            @click="removeConnector(connector)"
            ><el-icon><Delete /></el-icon
          ></el-button>
        </span>
      </div>
      <el-empty
        v-if="!connectors.length"
        :description="translate('connectors.empty')"
        :image-size="48"
      />
    </div>

    <SideDrawer
      v-model="dialogVisible"
      :title="translate('connectors.add')"
      class="connector-add-drawer"
    >
      <el-form
        class="connector-add-form noobot-loading-host"
        label-position="top"
        :aria-busy="loading"
        @submit.prevent="addConnector"
      >
        <BaseLoadingState v-if="loading" overlay />
        <el-form-item class="connector-field" :label="translate('connectors.name')" required
          ><el-input v-model="form.name" class="connector-field-control"
        /></el-form-item>
        <div class="type-grid">
          <el-form-item class="connector-field" :label="translate('connectors.type')" required
            ><el-select
              v-model="form.type"
              class="connector-field-control"
              popper-class="noobot-select-popper"
              ><el-option
                v-for="type in types"
                :key="type"
                :label="type"
                :value="type" /></el-select
          ></el-form-item>
          <el-form-item class="connector-field" :label="translate('connectors.subType')" required
            ><el-select
              v-model="form.subType"
              class="connector-field-control"
              popper-class="noobot-select-popper"
              ><el-option
                v-for="subType in subTypes"
                :key="subType"
                :label="subType"
                :value="subType" /></el-select
          ></el-form-item>
        </div>
        <el-alert
          v-if="definition?.instanceType === 'builtin.terminal.ssh'"
          class="connector-form-hint"
          :title="translate('connectors.sshAuthenticationHint')"
          type="info"
          :closable="false"
          show-icon
        />
        <el-form-item
          v-for="field in definition?.fields || []"
          :key="field.name"
          class="connector-field"
          :label="translate(`connectors.fields.${field.name}`)"
          :required="field.required"
        >
          <el-switch v-if="field.kind === 'boolean'" v-model="form.parameters[field.name]" />
          <el-select
            v-else-if="field.kind === 'enum'"
            v-model="form.parameters[field.name]"
            popper-class="noobot-select-popper"
            class="connector-field-control"
          >
            <el-option
              v-for="option in field.options"
              :key="option"
              :value="option"
              :label="translate(`connectors.options.${field.name}.${option}`)"
            />
          </el-select>
          <el-input-number
            v-else-if="field.kind === 'number' || field.kind === 'port'"
            class="connector-field-control"
            v-model="form.parameters[field.name]"
            :min="field.kind === 'port' ? CONNECTOR_PORT.min : 1"
            :max="field.kind === 'port' ? CONNECTOR_PORT.max : undefined"
            :step-strictly="field.kind === 'port'"
            controls-position="right"
          />
          <el-input
            v-else-if="field.kind === 'multiline'"
            class="connector-field-control"
            v-model="form.parameters[field.name]"
            type="textarea"
            :autosize="{ minRows: 4, maxRows: 10 }"
            autocomplete="off"
            :spellcheck="false"
          />
          <el-input
            v-else
            class="connector-field-control"
            v-model="form.parameters[field.name]"
            :type="field.secret ? 'password' : 'text'"
            :show-password="field.secret"
          />
        </el-form-item>
      </el-form>
      <template #footer
        ><el-button :disabled="loading" @click="dialogVisible = false">{{
          translate("common.cancel")
        }}</el-button
        ><el-button type="primary" :loading="loading" @click="addConnector">{{
          translate("connectors.connect")
        }}</el-button></template
      >
    </SideDrawer>
  </section>
</template>

<style scoped>
.connector-manager {
  min-width: 0;
  padding: var(--noobot-space-sm);
  border-top: 1px solid var(--noobot-panel-border);
}
.manager-header,
.connector-row,
.manager-title,
.manager-actions,
.connector-row-actions {
  display: flex;
  align-items: center;
}
.manager-header,
.connector-row {
  justify-content: space-between;
  gap: var(--noobot-space-xs);
}
.connector-row {
  min-width: 0;
}
.manager-title {
  gap: var(--noobot-space-2xs);
  font-weight: var(--noobot-font-weight-semibold);
}
.manager-count {
  margin-left: var(--noobot-space-3xs);
}
.connector-manager.compact {
  padding: var(--noobot-space-xs) 0 0;
  border-top: 0;
}
.connector-manager.compact .manager-header {
  justify-content: flex-end;
}
.connector-manager.compact .manager-title {
  display: none;
}
.connector-manager.compact .connector-list {
  max-height: min(42vh, 360px);
  overflow-y: auto;
}
.connector-list {
  display: grid;
  gap: var(--noobot-space-xs);
  margin-top: var(--noobot-space-xs);
}
.connector-row {
  padding: var(--noobot-space-sm) var(--noobot-space-md);
}
.connector-identity {
  display: grid;
  flex: 1 1 auto;
  min-width: 0;
  gap: var(--noobot-space-3xs);
  align-items: start;
}
.connector-identity strong,
.connector-identity small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.connector-identity strong {
  color: var(--noobot-text-strong);
  font-size: var(--noobot-font-size-sm);
  line-height: var(--noobot-line-height-balanced);
}
.connector-identity small {
  color: var(--noobot-text-secondary);
  font-size: var(--noobot-font-size-xs);
  line-height: var(--noobot-line-height-balanced);
}
.connector-identity .connector-failure {
  color: var(--noobot-status-error);
  white-space: normal;
  overflow-wrap: anywhere;
}
.connector-identity .connector-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--noobot-space-2xs);
}
.connector-status-icon {
  flex: none;
  font-size: var(--noobot-font-size-xs);
}
.connector-status-icon.is-connected {
  color: var(--noobot-status-success);
}
.connector-status-icon.is-error {
  color: var(--noobot-status-error);
}
.connector-status-icon.is-disconnected {
  color: var(--noobot-text-secondary);
}
.connector-row-actions {
  gap: var(--noobot-space-3xs);
  flex: none;
}
.type-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--noobot-space-md);
}

.connector-add-form {
  width: min(100%, 720px);
  margin: 0 auto;
  padding: var(--noobot-space-md) var(--noobot-space-2xl) var(--noobot-space-2xl);
  box-sizing: border-box;
}

.connector-add-form .connector-field {
  margin-bottom: var(--noobot-space-2xl);
}

.connector-add-form .connector-field:last-child {
  margin-bottom: 0;
}

.connector-form-hint {
  margin-bottom: var(--noobot-space-xl);
}

.connector-field-control {
  width: 100%;
}

@media (--noobot-narrow) {
  .type-grid {
    grid-template-columns: 1fr;
    gap: 0;
  }

  .connector-add-form {
    width: 100%;
    padding: var(--noobot-space-xs) var(--noobot-space-xl) var(--noobot-space-2xl);
  }
}
</style>
