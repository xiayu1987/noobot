/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { connectDesktop } from "@noobot/vnc-client";
import { CONNECTOR_TRUST_KIND } from "@noobot/connector-protocol";
import { VNC_DEFINITION } from "../definitions.js";
import { desktopAccess } from "./access.js";
import { checkSftpTrust, confirmSftpKey, openDesktopTunnel } from "./transfer.js";
export const vnc = {
  definition: VNC_DEFINITION,
  ...desktopAccess("vnc", undefined, Boolean),
  connectedTrustChallenge(parameters, context) {
    if (!parameters.viewOnly) return checkSftpTrust(parameters, context);
  },
  certificateChallenge(parameters, error) {
    const challenge = error?.challenge;
    return challenge?.kind === CONNECTOR_TRUST_KIND.SSH_TUNNEL &&
      vnc.confirmCertificate(parameters, challenge)
      ? challenge
      : null;
  },
  confirmCertificate(parameters, certificate) {
    if (certificate.kind === CONNECTOR_TRUST_KIND.SSH_TUNNEL) {
      if (
        parameters.sshHostKeySha256 ||
        parameters.host !== certificate.host ||
        parameters.sshPort !== certificate.port
      )
        return null;
      return { ...parameters, sshHostKeySha256: certificate.fingerprint };
    }
    return certificate.kind === CONNECTOR_TRUST_KIND.SSH
      ? confirmSftpKey(parameters, certificate)
      : null;
  },
  create({ connector: { parameters }, context }) {
    const signal = context?.abortSignal;
    const {
      host,
      port,
      password,
      viewOnly,
      shared,
      serverName,
      transportMode = "auto",
    } = parameters;
    const hasTunnelSettings = [
      parameters.sshUsername,
      parameters.sshPassword,
      parameters.sshHostKeySha256,
    ].some(Boolean);
    return connectDesktop({
      host,
      port,
      password,
      viewOnly,
      shared,
      serverName,
      transportMode: transportMode === "auto" && hasTunnelSettings ? "ssh-tunnel" : transportMode,
      signal,
      openTunnel: () => openDesktopTunnel(parameters, signal),
    });
  },
};
