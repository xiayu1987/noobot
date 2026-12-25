/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

export const RUNTIME_PORT_TOPOLOGY = Object.freeze({
  loopbackHost: "127.0.0.1",
  clientAddr: ":10060",
  servicePort: 10061,
  agentProxyPort: 10062,
});

export const AGENT_PROXY_API_PREFIX = "/api";
export const CHAT_WEBSOCKET_PATH = "/chat/ws";

function pick(env, key, fallback) {
  const value = env[key];
  return value === undefined || value === null || value === "" ? String(fallback) : String(value);
}

export function addressPort(address) {
  let value = String(address ?? "");
  const schemeIndex = value.indexOf("://");
  if (schemeIndex >= 0) value = value.slice(schemeIndex + 3);
  const slashIndex = value.indexOf("/");
  if (slashIndex >= 0) value = value.slice(0, slashIndex);
  const colonIndex = value.lastIndexOf(":");
  if (colonIndex >= 0) value = value.slice(colonIndex + 1);
  return /^[0-9]+$/.test(value) ? value : null;
}

export function resolveRuntimeTopology(env = {}) {
  const loopbackHost = pick(env, "AGENT_PROXY_HOST", RUNTIME_PORT_TOPOLOGY.loopbackHost);
  const clientAddr = pick(env, "CADDY_ADDR", RUNTIME_PORT_TOPOLOGY.clientAddr);
  const servicePort = pick(env, "PORT", RUNTIME_PORT_TOPOLOGY.servicePort);
  const agentProxyPort = pick(env, "AGENT_PROXY_PORT", RUNTIME_PORT_TOPOLOGY.agentProxyPort);
  return {
    loopbackHost,
    clientAddr,
    servicePort,
    agentProxyPort,
    agentProxyUpstream: pick(env, "AGENT_PROXY_UPSTREAM", `${loopbackHost}:${agentProxyPort}`),
    agentProxyUpstreamWsUrl: pick(
      env,
      "AGENT_PROXY_UPSTREAM_WS_URL",
      `ws://${loopbackHost}:${servicePort}${CHAT_WEBSOCKET_PATH}`,
    ),
    agentProxyUpstreamHttpBase: pick(
      env,
      "AGENT_PROXY_UPSTREAM_HTTP_BASE",
      `http://${loopbackHost}:${servicePort}`,
    ),
  };
}

export function toProcessEnv(env = {}) {
  const topology = resolveRuntimeTopology(env);
  return {
    CADDY_ADDR: topology.clientAddr,
    AGENT_PROXY_UPSTREAM: topology.agentProxyUpstream,
    PORT: topology.servicePort,
    AGENT_PROXY_PORT: topology.agentProxyPort,
    AGENT_PROXY_HOST: topology.loopbackHost,
    AGENT_PROXY_UPSTREAM_WS_URL: topology.agentProxyUpstreamWsUrl,
    AGENT_PROXY_UPSTREAM_HTTP_BASE: topology.agentProxyUpstreamHttpBase,
  };
}

export function listeningPorts(env = {}) {
  const topology = resolveRuntimeTopology(env);
  return [topology.clientAddr, topology.servicePort, topology.agentProxyPort]
    .map((value) => addressPort(value))
    .filter((value) => value !== null);
}

export function resolveLauncherEnvironment(env = {}) {
  const values = toProcessEnv(env);
  return {
    ...values,
    NOOBOT_TOPOLOGY_CLIENT_ADDR: `0.0.0.0:${addressPort(values.CADDY_ADDR)}`,
    NOOBOT_TOPOLOGY_API_UPSTREAM: `${values.AGENT_PROXY_HOST}:${values.PORT}`,
    NOOBOT_RUNTIME_LISTEN_PORTS: listeningPorts(values).join(" "),
  };
}
