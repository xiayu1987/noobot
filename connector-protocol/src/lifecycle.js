/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { text, isFunction, isObjectLike } from "@noobot/shared/value";
import { isConnectorPort } from "./catalog.js";

export const CONNECTOR_TRUST_KIND = Object.freeze({
  TLS: "tls",
  SSH: "ssh",
  SSH_TUNNEL: "ssh-tunnel",
});

export const CONNECTOR_TRUST_ACTION = Object.freeze({ RETRY: "retry" });

export const CONNECTOR_STATUS = Object.freeze({
  DISCONNECTED: "disconnected",
  CONNECTING: "connecting",
  CONNECTED: "connected",
  ERROR: "error",
});

export const CONNECTOR_ACCESS_CANCELLATION = Object.freeze({
  REQUEST_CANCELLABLE: "request_cancellable",
  NOT_CANCELLABLE: "not_cancellable",
});

export function connectorOperationCancellation(implementation, operation) {
  const policy = implementation.accessCancellation;
  const value = isFunction(policy) ? policy(operation) : policy;
  if (!Object.values(CONNECTOR_ACCESS_CANCELLATION).includes(value)) {
    throw new TypeError(`connector access cancellation is invalid: ${value}`);
  }
  return value;
}

export function connectorOperationAllowed(
  implementation,
  name,
  { parameters, handle, trustVerified },
) {
  if (implementation.allowsOperation === undefined) return true;
  const allowed = implementation.allowsOperation(parameters, name, handle, trustVerified);
  if (typeof allowed !== "boolean") throw new TypeError(`Invalid operation decision: ${name}`);
  return allowed;
}

export function assertConnectorInstanceImplementation(implementation = {}) {
  const definition = implementation.definition;
  if (!definition?.instanceType) throw new TypeError("connector definition is required");
  for (const method of ["create", "health", "access", "dispose"]) {
    if (!isFunction(implementation[method])) {
      throw new TypeError(`connector implementation method is required: ${method}`);
    }
  }
  if (implementation.allowsOperation !== undefined && !isFunction(implementation.allowsOperation))
    throw new TypeError("allowsOperation must be a function");
  const challenges = [implementation.certificateChallenge, implementation.connectedTrustChallenge];
  if (
    challenges.some((hook) => hook !== undefined && !isFunction(hook)) ||
    challenges.some(isFunction) !== isFunction(implementation.confirmCertificate) ||
    (implementation.confirmCertificate !== undefined &&
      !isFunction(implementation.confirmCertificate))
  ) {
    throw new TypeError("Trust challenge and confirmation hooks must be implemented together");
  }
  for (const operation of definition.operations)
    connectorOperationCancellation(implementation, operation.name);
  return implementation;
}

export function assertConnectorAccessPort(port = {}) {
  for (const method of ["access", "listUserConnectors"]) {
    if (!isFunction(port?.[method])) {
      throw new TypeError(`connector access port method is required: ${method}`);
    }
  }
  return port;
}

export function normalizeTrustChallenge(value) {
  if (!isObjectLike(value) || Array.isArray(value)) {
    throw new TypeError("Invalid connector trust challenge");
  }
  const { kind, host, port, fingerprint, expires, serverName } = value;
  const tls = kind === CONNECTOR_TRUST_KIND.TLS;
  const validText = (field) => typeof field === "string" && field.trim().length > 0;
  if (
    !Object.values(CONNECTOR_TRUST_KIND).includes(kind) ||
    !validText(host) ||
    !isConnectorPort(port) ||
    !validText(fingerprint) ||
    !validText(expires) ||
    !Number.isFinite(Date.parse(expires)) ||
    (tls && !validText(serverName))
  ) {
    throw new TypeError("Invalid connector trust challenge");
  }
  return Object.freeze({ kind, host, port, fingerprint, expires, ...(tls && { serverName }) });
}

export function assertTrustConfirmation(pending, confirmation, now = Date.now()) {
  if (!pending) throw new TypeError("Trust confirmation expired; reconnect first");
  const challenge = normalizeTrustChallenge(pending);
  const fields = Object.keys(challenge);
  if (
    !confirmation ||
    !isObjectLike(confirmation) ||
    Array.isArray(confirmation) ||
    Object.keys(confirmation).length !== fields.length ||
    !fields.every(
      (field) => Object.hasOwn(confirmation, field) && confirmation[field] === challenge[field],
    ) ||
    !Number.isFinite(now) ||
    Date.parse(challenge.expires) <= now
  ) {
    throw new TypeError("Trust confirmation does not match or has expired; reconnect first");
  }
  return challenge;
}

export function createConnectorConnectionResult(connector = {}, { certificate } = {}) {
  const { trustError } = connector;
  const status = text(connector?.status);
  if (!Object.values(CONNECTOR_STATUS).includes(status)) {
    throw new TypeError(`connector status is invalid: ${status}`);
  }
  if (trustError !== undefined && (certificate || !text(trustError))) {
    throw new TypeError("Invalid connector trust result");
  }
  return Object.freeze({
    connected: status === CONNECTOR_STATUS.CONNECTED,
    connector,
    ...(certificate && { certificate: normalizeTrustChallenge(certificate) }),
  });
}
