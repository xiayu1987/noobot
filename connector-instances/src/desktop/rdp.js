/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { desktopAccess } from "./access.js";
import { CONNECTOR_TRUST_KIND } from "@noobot/connector-protocol";
import { X509Certificate } from "node:crypto";
import { connectDesktop, DEFAULT_RDP_PORT, inspectRdpCertificate } from "@noobot/rdp-client";
import { RDP_DEFINITION } from "../definitions.js";
import { checkSftpTrust, confirmSftpKey } from "./transfer.js";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
function publicFailureMessage(error) {
  if (error?.code === "ERR_RDP_SESSION_SELECTION_REQUIRED") {
    return "Windows session conflict (0xFFFFFFFB). Save work and sign out before reconnecting.";
  }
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
    if (
      certificateFingerprint256 ||
      !["DEPTH_ZERO_SELF_SIGNED_CERT", "UNABLE_TO_VERIFY_LEAF_SIGNATURE"].includes(tlsError?.code)
    )
      return null;
    const info = await inspectRdpCertificate({
      host,
      port,
      serverName,
      timeoutMs: TIME_THRESHOLDS.desktop.rdpCertificateTimeoutMs,
    });
    const cert = new X509Certificate(info.pem);
    if (
      tlsError.code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" &&
      (cert.subject !== cert.issuer || !cert.verify(cert.publicKey))
    )
      return null;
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
  ...desktopAccess("rdp", publicFailureMessage),
  async create({ connector, context }) {
    const { host, port, serverName, certificateFingerprint256, domain, username, password } =
      connector.parameters;
    return connectDesktop({
      signal: context?.abortSignal,
      idleMs: 30 * 60 * 1000,
      host,
      port,
      serverName,
      certificateFingerprint256,
      getCredentials: async () => ({ domain, username, password }),
    });
  },
};
