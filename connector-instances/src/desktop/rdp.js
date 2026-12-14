/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  CONNECTOR_ACCESS_CANCELLATION,
  CONNECTOR_ARTIFACT_KIND,
  CONNECTOR_FAILURE_CODE,
  CONNECTOR_TRUST_KIND,
} from "@noobot/connector-protocol";
import { X509Certificate } from "node:crypto";
import { connectDesktop, DEFAULT_RDP_PORT, inspectRdpCertificate } from "@noobot/rdp-client";
import { DEFAULT_BUTTON, validClick } from "@noobot/rdp-client/input-contract";
import { RDP_DEFINITION } from "../definitions.js";
import { checkSftpTrust, confirmSftpKey, transferFile } from "./transfer.js";
import { commandOutput, connectorFailure } from "../channel-result.js";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { isFunction } from "@noobot/shared/value";

const isTransfer = (operation) => operation === "upload" || operation === "download";

function publicFailureMessage(error) {
  if (error?.code === "ERR_RDP_SESSION_SELECTION_REQUIRED") {
    return "Windows session conflict (0xFFFFFFFB). Save work and sign out before reconnecting.";
  }
}

function health({ handle }) {
  if (handle.state === "ready" && !handle.signal?.aborted) return { ok: true };
  return connectorFailure(
    CONNECTOR_FAILURE_CODE.CONNECT_FAILED,
    publicFailureMessage(handle.signal?.reason) ?? "RDP desktop disconnected",
  );
}

async function sendKeyOrText(handle, operation, input) {
  const field = operation === "key" ? "keys" : "text";
  if (Object.keys(input).length !== 1 || typeof input[field] !== "string") {
    return connectorFailure(CONNECTOR_FAILURE_CODE.INPUT_INVALID, "Invalid RDP input");
  }
  try {
    await handle[operation](input[field]);
  } catch (error) {
    if (error instanceof RangeError || error instanceof TypeError) {
      return connectorFailure(CONNECTOR_FAILURE_CODE.INPUT_INVALID, "Invalid RDP input");
    }
    throw error;
  }
  return commandOutput({ revision: handle.revision });
}

async function clickDesktop(handle, input) {
  const { x, y, button = DEFAULT_BUTTON } = input;
  if (
    Object.keys(input).some((key) => !["x", "y", "button"].includes(key)) ||
    !validClick(x, y, button, handle)
  ) {
    return connectorFailure(CONNECTOR_FAILURE_CODE.INPUT_INVALID, "Invalid RDP input");
  }
  await handle.click({ x, y, button });
  return commandOutput({ x, y, button, revision: handle.revision });
}

async function captureDesktop(handle, context) {
  if (!isFunction(context.artifactSink)) {
    return connectorFailure(
      CONNECTOR_FAILURE_CODE.CONFIG_INVALID,
      "Session attachment sink required",
    );
  }
  const { png, revision } = await handle.capture();
  const { attachments } = await context.artifactSink(
    [
      {
        name: `rdp-${revision}.png`,
        mimeType: "image/png",
        contentBase64: png.toString("base64"),
      },
    ],
    { kind: CONNECTOR_ARTIFACT_KIND.SESSION_FILE, generationSource: "rdp_connector_capture" },
  );
  if (!attachments?.length) {
    return connectorFailure(CONNECTOR_FAILURE_CODE.EXECUTION_FAILED, "Screenshot not saved");
  }
  return commandOutput({ width: handle.width, height: handle.height, revision, attachments });
}

export const rdp = {
  definition: RDP_DEFINITION,
  publicFailureMessage,
  confirmCertificate(parameters, certificate) {
    if (certificate.kind === CONNECTOR_TRUST_KIND.SSH)
      return confirmSftpKey(parameters, certificate);
    if (certificate.kind !== CONNECTOR_TRUST_KIND.TLS) return null;
    const { host, port = DEFAULT_RDP_PORT, serverName, certificateFingerprint256 } = parameters;
    if (
      certificateFingerprint256 ||
      host !== certificate.host ||
      port !== certificate.port ||
      (serverName && serverName !== certificate.serverName)
    ) {
      return null;
    }
    return {
      ...parameters,
      serverName: certificate.serverName,
      certificateFingerprint256: certificate.fingerprint,
    };
  },
  connectedTrustChallenge: checkSftpTrust,
  async certificateChallenge(
    { host, port = DEFAULT_RDP_PORT, serverName, certificateFingerprint256 },
    error,
  ) {
    const tlsError =
      error?.code === "ERR_RDP_DESKTOP" && error.stage === "transport" ? error.cause : error;
    if (certificateFingerprint256 || tlsError?.code !== "DEPTH_ZERO_SELF_SIGNED_CERT") return null;
    const info = await inspectRdpCertificate({
      host,
      port,
      serverName,
      timeoutMs: TIME_THRESHOLDS.desktop.rdpCertificateTimeoutMs,
    });
    const cert = new X509Certificate(info.pem);
    const name = serverName || cert.toLegacyObject().subject.CN;
    if (typeof name !== "string" || !/^[a-z0-9._-]+$/iu.test(name) || !cert.checkHost(name))
      return null;
    if (Date.now() < Date.parse(info.validFrom) || Date.now() > Date.parse(info.validTo))
      return null;
    return {
      kind: CONNECTOR_TRUST_KIND.TLS,
      host,
      port,
      serverName: name,
      fingerprint: info.fingerprint256,
      expires: info.validTo,
    };
  },
  accessCancellation: (operation) =>
    isTransfer(operation)
      ? CONNECTOR_ACCESS_CANCELLATION.REQUEST_CANCELLABLE
      : CONNECTOR_ACCESS_CANCELLATION.NOT_CANCELLABLE,
  async create({ connector }) {
    const { host, port, serverName, certificateFingerprint256, domain, username, password } =
      connector.parameters;
    return connectDesktop({
      idleMs: 30 * 60 * 1000,
      host,
      port,
      serverName,
      certificateFingerprint256,
      getCredentials: async () => ({ domain, username, password }),
    });
  },
  health,
  async access({ handle, connector, request = { operation: "status", input: {} }, context = {} }) {
    const result = health({ handle });
    if (!result.ok) return result;
    const { operation, input } = request;
    if (isTransfer(operation)) {
      return transferFile(connector.parameters, request, context, handle);
    }
    const invalid = () =>
      connectorFailure(CONNECTOR_FAILURE_CODE.INPUT_INVALID, "Invalid RDP input");
    if (operation === "key" || operation === "type") return sendKeyOrText(handle, operation, input);
    if (operation === "click") return clickDesktop(handle, input);
    if (Object.keys(input).length) return invalid();
    if (operation === "status")
      return commandOutput({
        width: handle.width,
        height: handle.height,
        revision: handle.revision,
      });
    if (operation !== "capture") return invalid();
    return captureDesktop(handle, context);
  },
  async dispose({ handle }) {
    await handle.disconnect();
  },
};
