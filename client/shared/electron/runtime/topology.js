/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createServer } from "node:net";
import {
  addressPort,
  resolveRuntimeTopology,
  RUNTIME_PORT_TOPOLOGY,
} from "@noobot/runtime-topology-protocol/ports";
import { httpOrigin } from "@noobot/runtime-topology-protocol/desktop-proxy";
import { text } from "@noobot/shared/value";

const LOOPBACK = RUNTIME_PORT_TOPOLOGY.loopbackHost;
const PORT_STEP = 1000;

export function probeLoopbackPort(port) {
  return new Promise((resolve, reject) => {
    const server = createServer((socket) => socket.destroy());
    server.once("error", reject);
    server.listen({ host: LOOPBACK, port, exclusive: true }, () => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });
}

function endpoint(url, configuredPort, defaultPort) {
  const origin = url ? httpOrigin(url) : null;
  const explicit = origin && new URL(origin);
  const port = explicit
    ? Number(explicit.port || (explicit.protocol === "https:" ? 443 : 80))
    : Number(configuredPort || defaultPort);
  if (
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    (configuredPort && (!/^\d+$/.test(configuredPort) || Number(configuredPort) !== port))
  )
    throw new Error("Invalid or conflicting desktop URL and port");
  return { port, origin: origin ?? httpOrigin(`http://${LOOPBACK}:${port}`) };
}

export function desktopProxyPolicy(env, platform = process.platform) {
  const url = env.NOOBOT_AGENT_PROXY_URL;
  const port = env.AGENT_PROXY_PORT;
  const first = endpoint(url, port, RUNTIME_PORT_TOPOLOGY.agentProxyPort);
  return { first, automatic: platform === "win32" && !url && !port };
}

export function* proxyCandidates({ first, automatic }, serviceOrigin) {
  for (let port = first.port; port <= 65535; port += PORT_STEP) {
    const candidate = port === first.port ? first : endpoint(null, port);
    if (candidate.origin !== serviceOrigin) yield candidate;
    else if (!automatic) throw new Error("Desktop proxy and service origins must differ");
    if (!automatic) return;
  }
}

async function canUseServicePort(probe, port, defaultPort) {
  try {
    await probe(port);
    return true;
  } catch (error) {
    if (error.code === "EACCES") return false;
    if (error.code === "EADDRINUSE") return port === defaultPort;
    throw error;
  }
}

export async function resolveDesktopService(
  env,
  { platform = process.platform, probe = probeLoopbackPort } = {},
) {
  const configuredPort = env.NOOBOT_SERVICE_PORT || env.PORT;
  const first = endpoint(env.NOOBOT_SERVICE_URL, configuredPort, RUNTIME_PORT_TOPOLOGY.servicePort);
  if (platform !== "win32" || configuredPort || env.NOOBOT_SERVICE_URL) return first;
  const proxyPort = desktopProxyPolicy(env, platform).first.port;
  for (let port = first.port; port <= 65535; port += PORT_STEP) {
    if (port === proxyPort) continue;
    if (await canUseServicePort(probe, port, first.port)) return endpoint(null, port);
  }
  throw new Error("No available desktop service port");
}

export function resolveDesktopClientUrl(env = process.env) {
  const explicitUrl = text(env.NOOBOT_CLIENT_URL);
  if (explicitUrl) return explicitUrl;
  const topology = resolveRuntimeTopology(env);
  return `http://${topology.loopbackHost}:${addressPort(topology.clientAddr)}`;
}
