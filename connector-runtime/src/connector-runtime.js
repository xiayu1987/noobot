/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path, isPathWithinRoot } from "@noobot/path-resolver";
import { randomUUID } from "node:crypto";
import {
  CONNECTOR_STATUS,
  CONNECTOR_TRUST_ACTION,
  CONNECTOR_ACCESS_CANCELLATION,
  connectorOperationAllowed,
  connectorOperationCancellation,
  createConnectorConnectionResult,
  normalizeTrustChallenge,
  assertTrustConfirmation,
  normalizeConnectorAccessContext,
  normalizeConnectorAccessRequest,
  normalizeConnectorAccessResult,
  normalizeConnectorHealthResult,
  CONNECTOR_FAILURE_CODE,
  normalizeConnectorParameters,
  projectPublicConnector,
} from "@noobot/connector-protocol";
import { ConnectorInstanceRegistry } from "./instance-registry.js";
import { isFunction, text } from "@noobot/shared/value";

const requiredText = (value, label) => {
  const normalized = text(value);
  if (!normalized) throw new TypeError(`${label} is required`);
  return normalized;
};

const CALLER_INPUT_STATUS_CODE = 400;

function decodeCallerInput(decode) {
  try {
    return decode();
  } catch (error) {
    if (error instanceof Error && error.statusCode === undefined) {
      error.statusCode = CALLER_INPUT_STATUS_CODE;
    }
    throw error;
  }
}

function callerInputError(message) {
  return Object.assign(new TypeError(message), { statusCode: CALLER_INPUT_STATUS_CODE });
}

function connectFailureMessage(failure) {
  if (!(failure instanceof Error)) throw failure;
  return failure.message;
}

export class ConnectorRuntime {
  constructor({
    repository,
    secretStore,
    workspaceRoot,
    resolveUserWorkspacePath = null,
    now = () => new Date().toISOString(),
  } = {}) {
    if (!repository) throw new TypeError("connector repository is required");
    if (!secretStore) throw new TypeError("connector secret store is required");
    this.repository = repository;
    this.secretStore = secretStore;
    if (!path.isAbsolute(String(workspaceRoot || ""))) {
      throw new TypeError("connector runtime workspaceRoot must be an absolute path");
    }
    this.workspaceRoot = workspaceRoot;
    this.resolveUserWorkspacePath = resolveUserWorkspacePath;
    this.now = now;
    this.registry = new ConnectorInstanceRegistry();
    this.handles = new Map();
    this.statuses = new Map();
    this.connectorLocks = new Map();
    this.releasingUsers = new Map();
  }

  register(implementation = {}) {
    return this.registry.register(implementation);
  }

  listRegisteredInstances() {
    return this.registry.list();
  }

  _key(userId, connectorId) {
    return `${requiredText(userId, "connector owner userId")}::${requiredText(connectorId, "connectorId")}`;
  }

  async _withConnectorLock(key, operation) {
    const previous = this.connectorLocks.get(key) || Promise.resolve();
    const current = previous.then(operation, operation);
    this.connectorLocks.set(key, current);
    try {
      return await current;
    } finally {
      if (this.connectorLocks.get(key) === current) this.connectorLocks.delete(key);
    }
  }

  async _disconnectActive(key, context = {}) {
    const active = this.handles.get(key);
    try {
      if (active) {
        await active.implementation.dispose({
          handle: active.handle,
          connector: active.record,
          context,
        });
      }
      return Boolean(active);
    } finally {
      this.handles.delete(key);
      this.statuses.delete(key);
    }
  }

  _normalizeParameters(userId, definition, parameters) {
    const normalized = {
      ...decodeCallerInput(() => normalizeConnectorParameters(definition, parameters)),
    };
    const ownerUserId = decodeCallerInput(() => requiredText(userId, "connector owner userId"));
    const ownerWorkspace = path.resolve(
      isFunction(this.resolveUserWorkspacePath)
        ? this.resolveUserWorkspacePath(ownerUserId)
        : path.resolve(this.workspaceRoot, ownerUserId),
    );
    for (const field of definition.fields.filter((item) => item.kind === "workspace_path")) {
      const resolvedPath = path.resolve(ownerWorkspace, normalized[field.name]);
      if (!isPathWithinRoot(ownerWorkspace, resolvedPath)) {
        throw callerInputError(`connector workspace path is outside user workspace: ${field.name}`);
      }
      normalized[field.name] = resolvedPath;
    }
    return Object.freeze(normalized);
  }

  async createConnector({ userId = "", name = "", instanceType = "", parameters = {} } = {}) {
    const ownerUserId = decodeCallerInput(() => requiredText(userId, "connector owner userId"));
    const implementation = decodeCallerInput(() => this.registry.require(instanceType));
    const connectorId = `con_${randomUUID()}`;
    const normalizedParameters = this._normalizeParameters(
      ownerUserId,
      implementation.definition,
      parameters,
    );
    const connectorName = decodeCallerInput(() => requiredText(name, "connector name"));
    const record = await this.repository.create({
      userId: ownerUserId,
      connectorId,
      name: connectorName,
      instanceType: implementation.definition.instanceType,
      sealedParameters: this.secretStore.seal({
        userId: ownerUserId,
        connectorId,
        instanceType: implementation.definition.instanceType,
        parameters: normalizedParameters,
      }),
      now: this.now(),
    });
    return Object.freeze({ ...record, parameters: normalizedParameters });
  }

  async updateConnector({
    userId = "",
    connectorId = "",
    name = "",
    instanceType = "",
    parameters = {},
  } = {}) {
    const ownerUserId = decodeCallerInput(() => requiredText(userId, "connector owner userId"));
    const normalizedId = decodeCallerInput(() => requiredText(connectorId, "connectorId"));
    const implementation = decodeCallerInput(() => this.registry.require(instanceType));
    const key = this._key(ownerUserId, normalizedId);
    return this._withConnectorLock(key, async () => {
      const update = {
        userId: ownerUserId,
        connectorId: normalizedId,
        name: decodeCallerInput(() => requiredText(name, "connector name")),
        instanceType: implementation.definition.instanceType,
        sealedParameters: this.secretStore.seal({
          userId: ownerUserId,
          connectorId: normalizedId,
          instanceType: implementation.definition.instanceType,
          parameters: this._normalizeParameters(ownerUserId, implementation.definition, parameters),
        }),
      };
      await this._disconnectActive(key);
      return this.repository.update({ ...update, now: this.now() });
    });
  }

  async deleteConnector({ userId = "", connectorId = "" } = {}) {
    const key = decodeCallerInput(() => this._key(userId, connectorId));
    return this._withConnectorLock(key, async () => {
      await this._disconnectActive(key);
      return this.repository.delete({ userId, connectorId });
    });
  }

  async _ownedRecord(userId, connectorId) {
    const record = await this.repository.get({ userId, connectorId });
    if (!record) throw callerInputError("connector not found");
    if (record.ownerUserId !== text(userId)) {
      throw callerInputError("connector does not belong to current user");
    }
    return record;
  }

  async _record(userId, connectorId) {
    const record = await this._ownedRecord(userId, connectorId);
    const { definition } = this.registry.require(record.instanceType);
    const parameters = this.secretStore.unseal({
      userId,
      connectorId: record.connectorId,
      instanceType: record.instanceType,
      sealedParameters: record.sealedParameters,
    });
    return Object.freeze({
      ...record,
      parameters: normalizeConnectorParameters(definition, parameters),
    });
  }

  async _checkConnectedTrust(key, record, handle, implementation) {
    const active = this.handles.get(key);
    if (implementation.connectedTrustChallenge && active?.handle === handle) {
      active.trustVerified = false;
      active.trustVerified = await this._inspectTrust(
        this.statuses.get(key),
        record,
        handle,
        implementation,
      );
    }
    return createConnectorConnectionResult(
      this.getPublicConnector({ record }),
      this.statuses.get(key),
    );
  }
  async _inspectTrust(status, record, handle, implementation) {
    let challenge;
    try {
      const certificate = await implementation.connectedTrustChallenge(record.parameters, {
        signal: handle.signal,
      });
      if (certificate) challenge = normalizeTrustChallenge(certificate);
    } catch (error) {
      delete status.certificate;
      status.trustError =
        implementation.publicFailureMessage?.(error) ?? connectFailureMessage(error);
      return false;
    }
    delete status.trustError;
    if (challenge) status.certificate = challenge;
    else delete status.certificate;
    return !challenge;
  }

  async connect({ userId = "", connectorId = "", context = {}, trust } = {}) {
    const key = decodeCallerInput(() => this._key(userId, connectorId));
    if (this.releasingUsers.has(text(userId)))
      throw callerInputError("Connector user is being released");
    return this._withConnectorLock(key, async () => {
      let record = await this._record(userId, connectorId);
      const implementation = this.registry.require(record.instanceType);
      const active = this.handles.get(key);
      if (trust === CONNECTOR_TRUST_ACTION.RETRY) {
        if (!active || !implementation.connectedTrustChallenge) {
          throw callerInputError("No active connector available for trust verification");
        }
        return this._checkConnectedTrust(key, record, active.handle, implementation);
      }
      if (trust !== undefined) {
        record = await this._confirmTrust({
          key,
          userId,
          connectorId,
          trust,
          record,
          implementation,
        });
        if (active && this.handles.get(key) !== active)
          return createConnectorConnectionResult(this.getPublicConnector({ record }));
        if (active) {
          active.record = record;
          return this._checkConnectedTrust(key, record, active.handle, implementation);
        }
      }
      return this._startConnector(key, context, implementation, record);
    });
  }
  async _confirmTrust({ key, userId, connectorId, trust, record, implementation }) {
    const pending = this.statuses.get(key)?.certificate;
    const challenge = decodeCallerInput(() =>
      assertTrustConfirmation(pending, trust, Date.parse(this.now())),
    );
    const confirmed = implementation.confirmCertificate(record.parameters, challenge);
    if (!confirmed) {
      throw callerInputError("Certificate confirmation expired; reconnect first");
    }
    const { instanceType, name } = record;
    const parameters = this._normalizeParameters(userId, implementation.definition, confirmed);
    const saved = await this.repository.update({
      userId,
      connectorId,
      name,
      instanceType,
      now: this.now(),
      sealedParameters: this.secretStore.seal({
        userId,
        connectorId,
        instanceType,
        parameters,
      }),
    });
    if (!saved) throw callerInputError("connector not found");
    return this._record(userId, connectorId);
  }
  async _startConnector(key, context, implementation, record) {
    await this._disconnectActive(key, context);
    this.statuses.set(key, { status: CONNECTOR_STATUS.CONNECTING });
    let handle = null;
    try {
      handle = await implementation.create({ connector: record, context });
      const health = normalizeConnectorHealthResult(
        await implementation.health({ handle, connector: record, context }),
      );
      if (!health.ok) {
        const rejected = handle;
        handle = null;
        await implementation.dispose({ handle: rejected, connector: record, context });
        this.statuses.set(key, {
          status: CONNECTOR_STATUS.ERROR,
          errorCode: health.code,
          statusMessage: health.error,
        });
        return createConnectorConnectionResult(this.getPublicConnector({ record }));
      }
      const connectedAt = this.now();
      this.handles.set(key, { handle, implementation, record });
      this.statuses.set(key, {
        status: CONNECTOR_STATUS.CONNECTED,
        connectedAt,
      });
      if (handle.signal instanceof AbortSignal) {
        this._observeClosure(key, handle, implementation);
      }
      return this._checkConnectedTrust(key, record, handle, implementation);
    } catch (error) {
      this.handles.delete(key);
      return this._startupFailure({ key, handle, implementation, record, context, error });
    }
  }
  _observeClosure(key, handle, implementation) {
    const onClosed = () => {
      if (this.handles.get(key)?.handle !== handle) return;
      this.handles.delete(key);
      this.statuses.set(key, {
        status: CONNECTOR_STATUS.ERROR,
        errorCode: CONNECTOR_FAILURE_CODE.CONNECT_FAILED,
        statusMessage:
          implementation.publicFailureMessage?.(handle.signal.reason) ??
          (handle.signal.reason?.name === "TimeoutError"
            ? "Connector session timed out"
            : "Connector session closed unexpectedly"),
      });
    };
    handle.signal.addEventListener("abort", onClosed, { once: true });
    if (handle.signal.aborted) onClosed();
  }
  async _startupFailure({ key, handle, implementation, record, context, error }) {
    let failure = error;
    if (handle) {
      try {
        await implementation.dispose({ handle, connector: record, context });
      } catch (cleanupError) {
        failure = new AggregateError([error, cleanupError], "connector startup cleanup failed");
      }
    }
    const status = {
      status: CONNECTOR_STATUS.ERROR,
      errorCode: CONNECTOR_FAILURE_CODE.CONNECT_FAILED,
    };
    this.statuses.set(key, status);
    try {
      const certificate = await implementation.certificateChallenge?.(record.parameters, failure);
      if (certificate) status.certificate = normalizeTrustChallenge(certificate);
    } catch (inspectionError) {
      failure = inspectionError;
    }
    status.statusMessage =
      implementation.publicFailureMessage?.(failure) ?? connectFailureMessage(failure);
    return createConnectorConnectionResult(this.getPublicConnector({ record }), status);
  }

  async disconnect({ userId = "", connectorId = "", context = {} } = {}) {
    const key = decodeCallerInput(() => this._key(userId, connectorId));
    return this._withConnectorLock(key, () => this._disconnectActive(key, context));
  }

  async health({ userId = "", connectorId = "", context = {} } = {}) {
    const key = this._key(userId, connectorId);
    return this._withConnectorLock(key, async () => {
      const record = await this._record(userId, connectorId);
      const active = this.handles.get(key);
      if (!active) return this.getPublicConnector({ record });
      let health;
      try {
        health = normalizeConnectorHealthResult(
          await active.implementation.health({ handle: active.handle, connector: record, context }),
        );
      } catch (error) {
        if (this.handles.get(key) !== active) throw error;
        try {
          await this._failActive(key, context, {
            code: CONNECTOR_FAILURE_CODE.CONNECT_FAILED,
            error:
              active.implementation.publicFailureMessage?.(error) ??
              "Connector health check failed",
          });
        } catch (cleanupError) {
          throw new AggregateError(
            [error, cleanupError],
            "Connector health check and disposal failed",
          );
        }
        throw error;
      }

      if (this.handles.get(key) !== active) return this.getPublicConnector({ record });
      if (!health.ok) await this._failActive(key, context, health);
      return this.getPublicConnector({ record });
    });
  }

  async _failActive(key, context, failure) {
    try {
      await this._disconnectActive(key, context);
    } finally {
      this.statuses.set(key, {
        status: CONNECTOR_STATUS.ERROR,
        errorCode: failure.code,
        statusMessage: failure.error,
      });
    }
  }

  async access({ userId = "", request = {}, context = {} } = {}) {
    const normalized = normalizeConnectorAccessRequest(request);
    const normalizedContext = normalizeConnectorAccessContext(context);
    const aborted = () =>
      normalizeConnectorAccessResult({
        ok: false,
        code: CONNECTOR_FAILURE_CODE.ABORTED,
        error: "Connector request cancelled before dispatch",
      });
    if (normalizedContext.abortSignal?.aborted) return aborted();
    const key = this._key(userId, normalized.connectorId);
    return this._withConnectorLock(key, async () => {
      if (normalizedContext.abortSignal?.aborted) return aborted();
      await this._ownedRecord(userId, normalized.connectorId);
      if (normalizedContext.abortSignal?.aborted) return aborted();
      const active = this.handles.get(key);
      if (!active) {
        const reason = this.statuses.get(key)?.statusMessage;
        throw new TypeError(
          reason ? `connector is not connected: ${reason}` : "connector is not connected",
        );
      }
      const { implementation, handle, trustVerified, record } = active;
      const { operation } = normalized;
      if (
        !implementation.definition.operations.some(({ name }) => name === operation) ||
        !connectorOperationAllowed(implementation, operation, {
          parameters: record.parameters,
          handle,
          trustVerified,
        })
      ) {
        throw new TypeError(`connector operation is not registered: ${normalized.operation}`);
      }
      const cancellable =
        connectorOperationCancellation(implementation, operation) ===
        CONNECTOR_ACCESS_CANCELLATION.REQUEST_CANCELLABLE;
      const result = normalizeConnectorAccessResult(
        await implementation.access({
          handle,
          trustVerified,
          connector: record,
          request: normalized,
          context:
            cancellable || !normalizedContext.abortSignal
              ? normalizedContext
              : Object.freeze({ ...normalizedContext, abortSignal: null }),
        }),
      );
      if (
        !result.ok &&
        result.code === CONNECTOR_FAILURE_CODE.CONNECT_FAILED &&
        this.handles.get(key) === active
      ) {
        await this._failActive(key, context, result);
      }
      return result;
    });
  }

  getPublicConnector({ record }) {
    const implementation = this.registry.require(record.instanceType);
    const key = this._key(record.ownerUserId, record.connectorId);
    const status = this.statuses.get(key);
    const active = this.handles.get(key);
    const scope = {
      parameters: active?.record.parameters,
      handle: active?.handle,
      trustVerified: active?.trustVerified,
    };
    return projectPublicConnector(
      record,
      status?.status === CONNECTOR_STATUS.CONNECTED && !active ? undefined : status,
      {
        ...implementation.definition,
        operations: implementation.definition.operations.filter(({ name }) =>
          connectorOperationAllowed(implementation, name, scope),
        ),
      },
    );
  }

  async listUserConnectors(userId = "") {
    return Promise.all(
      (await this.repository.list(userId)).map((record) => this.getPublicConnector({ record })),
    );
  }

  async releaseUser(userId = "") {
    const ownerUserId = requiredText(userId, "connector owner userId");
    const pending = this.releasingUsers.get(ownerUserId);
    if (pending) return pending;
    const keys = new Set([...this.statuses.keys(), ...this.connectorLocks.keys()]);
    const tasks = [...keys]
      .filter((key) => key.startsWith(`${ownerUserId}::`))
      .map((key) => this._withConnectorLock(key, () => this._disconnectActive(key)));
    const release = Promise.allSettled(tasks)
      .then((results) => {
        this.secretStore.lockUser?.(ownerUserId);
        const errors = results
          .filter((item) => item.status === "rejected")
          .map((item) => item.reason);
        if (errors.length) throw new AggregateError(errors, "Connector release failed");
        return { userId: ownerUserId, releasedCount: results.filter((item) => item.value).length };
      })
      .finally(() => this.releasingUsers.delete(ownerUserId));
    this.releasingUsers.set(ownerUserId, release);
    return release;
  }

  async unlockUser({ userId = "", connectCode = "" } = {}) {
    const ownerUserId = requiredText(userId, "connector owner userId");
    const release = this.releasingUsers.get(ownerUserId);
    if (release) await release;
    await this.secretStore.unlockUser({ userId: ownerUserId, connectCode });
    const legacy = await this.repository.readLegacy?.(ownerUserId);
    if (!legacy) return;
    const connectors = legacy.connectors.map((record) => ({
      ...record,
      sealedParameters: this.secretStore.seal({
        userId: ownerUserId,
        connectorId: record.connectorId,
        instanceType: record.instanceType,
        parameters: record.parameters,
      }),
    }));
    await this.repository.migrateLegacy({ userId: ownerUserId, connectors });
  }

  async rotateUserConnectCode(payload = {}) {
    return this.secretStore.rotateUserKey(payload);
  }
}
