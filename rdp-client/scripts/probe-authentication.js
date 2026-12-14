/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { DEFAULT_RDP_PORT, inspectRdpCertificate } from "../src/transport/connect.js";
import { DEFAULT_TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import {
  AuthenticationProbeError,
  probeAuthentication,
} from "../src/qualification/authentication.js";
import { isFunction } from "@noobot/shared/value";

const defaultTimeoutMs = DEFAULT_TIME_THRESHOLDS.desktop.rdpQualificationTimeoutMs;
const HELP = `Usage: npm run probe:authentication -w @noobot/rdp-client -- --host HOST [options]

  --port PORT          RDP port (default: ${DEFAULT_RDP_PORT})
  --server-name NAME   Independently configured TLS identity (default: host)
  --ca FILE            Trusted PEM certificate/CA from an independent source
  --timeout-ms MS      Total connection/delegation deadline (default: ${defaultTimeoutMs})
  --provider FILE      Trusted local ESM authentication-provider module
  --authenticate       Built-in NTLM username/password authentication
  --certificate-sha256 HEX  Independently verified SHA-256 server certificate pin
  --inspect-certificate    Inspect public certificate only; never authenticate/trust
  --help               Print this help without opening a connection

Without --provider or --authenticate this verifies X.224 HYBRID and TLS only.
Built-in authentication reads RDP_USERNAME, RDP_PASSWORD and optional RDP_DOMAIN.
A provider exports createContext and getCredentials (see docs/qualification.md).
Neither transport verification nor delegation writes prove desktop readiness.`;

function integer(value) {
  if (!/^[1-9]\d*$/u.test(value)) throw new TypeError("Positive integer required");
  return Number(value);
}

function providerCallbacks(path) {
  let loading;
  function load() {
    loading ??= import(pathToFileURL(resolve(path)).href).then((provider) => {
      if (!isFunction(provider.createContext) || !isFunction(provider.getCredentials)) {
        throw new TypeError("Invalid authentication-provider exports");
      }
      return provider;
    });
    return loading;
  }
  return {
    async createContext(options) {
      return (await load()).createContext(options);
    },
    async getCredentials(options) {
      return (await load()).getCredentials(options);
    },
  };
}

try {
  const { values } = parseArgs({
    options: {
      host: { type: "string" },
      port: { type: "string", default: String(DEFAULT_RDP_PORT) },
      "server-name": { type: "string" },
      ca: { type: "string" },
      "timeout-ms": { type: "string", default: String(defaultTimeoutMs) },
      provider: { type: "string" },
      authenticate: { type: "boolean" },
      "certificate-sha256": { type: "string" },
      "inspect-certificate": { type: "boolean" },
      help: { type: "boolean" },
    },
    strict: true,
    allowPositionals: false,
  });
  if (values.help) process.stdout.write(`${HELP}\n`);
  else {
    if (!values.host) throw new TypeError("Host required");
    if (values.provider && values.authenticate)
      throw new TypeError("Choose one authentication provider");
    if (
      values["inspect-certificate"] &&
      (values.provider || values.authenticate || values.ca || values["certificate-sha256"])
    ) {
      throw new TypeError("Certificate inspection cannot authenticate or configure trust");
    }
    const options = {
      host: values.host,
      port: integer(values.port),
      serverName: values["server-name"],
      ca: values.ca ? await readFile(values.ca) : undefined,
      certificateFingerprint256: values["certificate-sha256"],
      timeoutMs: integer(values["timeout-ms"]),
      ...(values.provider ? providerCallbacks(values.provider) : {}),
      ...(values.authenticate
        ? {
            authentication: "ntlm",
            getCredentials() {
              if (
                typeof process.env.RDP_USERNAME !== "string" ||
                typeof process.env.RDP_PASSWORD !== "string"
              ) {
                throw new TypeError("Authentication environment required");
              }
              return {
                username: process.env.RDP_USERNAME,
                password: process.env.RDP_PASSWORD,
                domain: process.env.RDP_DOMAIN ?? "",
              };
            },
          }
        : {}),
    };
    const report = values["inspect-certificate"]
      ? await inspectRdpCertificate(options)
      : await probeAuthentication(options);
    process.stdout.write(`${JSON.stringify(report)}\n`);
  }
} catch (error) {
  process.stdout.write(
    `${JSON.stringify(
      error instanceof AuthenticationProbeError
        ? error.report
        : { ok: false, stage: "configuration", code: "ERR_RDP_PROBE_CONFIGURATION" },
    )}\n`,
  );
  process.exitCode = 1;
}
