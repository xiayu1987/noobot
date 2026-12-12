/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createServer } from "node:net";
import { addressPort, resolveRuntimeTopology } from "@noobot/runtime-topology-protocol/ports";
import { text } from "@noobot/shared/value";

function probeLoopbackPort(port) {
  return new Promise((resolve, reject) => {
    const server = createServer((socket) => socket.destroy());
    server.once("error", reject);
    server.listen({ host: "127.0.0.1", port, exclusive: true }, () => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });
}

async function canBindAlternativePort(port, probe) {
  try {
    await probe(port);
    return true;
  } catch (error) {
    if (error.code === "EACCES" || error.code === "EADDRINUSE") return false;
    throw error;
  }
}

async function resolveWindowsPort(port, otherPort, probe) {
  try {
    await probe(port);
    return port;
  } catch (error) {
    if (error.code === "EADDRINUSE") return port;
    if (error.code !== "EACCES") throw error;
  }
  for (let candidate = port + 1000; candidate <= 65535; candidate += 1000) {
    if (candidate === otherPort) continue;
    if (await canBindAlternativePort(candidate, probe)) return candidate;
  }
  throw new Error(`No available desktop port for 127.0.0.1:${port}`);
}

export async function resolveDesktopPorts(
  env = process.env,
  { platform = process.platform, probe = probeLoopbackPort } = {},
) {
  const topology = resolveRuntimeTopology(env);
  let servicePort = Number.parseInt(env.NOOBOT_SERVICE_PORT || topology.servicePort, 10);
  let agentProxyPort = Number.parseInt(topology.agentProxyPort, 10);
  if (platform === "win32") {
    if (!env.NOOBOT_SERVICE_PORT && !env.PORT && !env.NOOBOT_SERVICE_URL)
      servicePort = await resolveWindowsPort(servicePort, agentProxyPort, probe);
    if (!env.AGENT_PROXY_PORT && !env.NOOBOT_AGENT_PROXY_URL)
      agentProxyPort = await resolveWindowsPort(agentProxyPort, servicePort, probe);
  }
  return { servicePort, agentProxyPort };
}

export function resolveDesktopClientUrl(env = process.env) {
  const explicitUrl = text(env.NOOBOT_CLIENT_URL);
  if (explicitUrl) return explicitUrl;
  const topology = resolveRuntimeTopology(env);
  return `http://${topology.loopbackHost}:${addressPort(topology.clientAddr)}`;
}
