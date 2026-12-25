/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { readFile } from "node:fs/promises";
import { clientFilePath as path } from "../../path-resolver.js";
import { RUNTIME_PORT_TOPOLOGY } from "@noobot/runtime-topology-protocol/ports";
import {
  DESKTOP_INDEX_FILE,
  desktopProxyRoutes,
  proxyRouteId,
} from "@noobot/runtime-topology-protocol/desktop-proxy";
import { HEALTH_PROBE_STATE as STATE, probeDesktopProxy } from "./health-probe.js";
import { proxyCandidates } from "./topology.js";

export function createDesktopProxy({
  policy,
  serviceOrigin,
  frontendRoot,
  fetchImpl,
  probePort,
  startProxy,
  hasProcess,
  throwIfStartupInterrupted,
  sendStatus,
  sleep,
  pollIntervalMs,
  startupTimeoutMs,
}) {
  const routes = desktopProxyRoutes(serviceOrigin);
  const routeId = proxyRouteId(routes);
  let selected;
  let publishedOrigin;
  let index;

  function getOrigin() {
    if (!publishedOrigin) throw new Error("Desktop proxy has not passed readiness checks");
    return publishedOrigin;
  }

  function invalidate() {
    publishedOrigin = undefined;
  }

  async function inspect(candidate) {
    throwIfStartupInterrupted();
    const result = await probeDesktopProxy(candidate.origin, { routeId, index }, fetchImpl);
    throwIfStartupInterrupted();
    return result;
  }

  function report(candidate, result) {
    sendStatus({
      phase: "service-log",
      message: JSON.stringify({ proxy: candidate.origin, ...result }),
    });
  }

  async function waitForProxy(candidate) {
    const deadline = Date.now() + startupTimeoutMs;
    let lastState;
    while (Date.now() < deadline) {
      const result = await inspect(candidate);
      if (lastState !== result.state) report(candidate, result);
      lastState = result.state;
      if (result.state === STATE.READY) return;
      if (result.state === STATE.INCOMPATIBLE)
        throw new Error(`Desktop proxy ${candidate.origin}: ${result.reason}`);
      await sleep(pollIntervalMs);
    }
    throw new Error(
      `Noobot agent proxy did not become healthy within ${startupTimeoutMs}ms (${candidate.origin}, ${lastState}).`,
    );
  }

  async function checkCandidate(candidate) {
    const result = await inspect(candidate);
    report(candidate, result);
    if (result.state === STATE.READY) return null;
    if (result.state === STATE.INCOMPATIBLE) return result.reason;
    if (result.state === STATE.TIMEOUT) return result.state;
    if (result.state !== STATE.CONNECTION_REFUSED)
      throw new Error(`Unexpected desktop proxy probe state: ${result.state}`);
    const { hostname, protocol } = new URL(candidate.origin);
    if (
      protocol !== "http:" ||
      ![RUNTIME_PORT_TOPOLOGY.loopbackHost, "localhost"].includes(hostname)
    )
      return "external proxy refused connection";
    try {
      await probePort(candidate.port);
    } catch (error) {
      if (!["EACCES", "EADDRINUSE"].includes(error.code)) throw error;
      report(candidate, { state: "unavailable", reason: error.code });
      return error.code;
    }
    throwIfStartupInterrupted();
    startProxy({ candidate, routes, frontendRoot });
    selected = candidate;
    await waitForProxy(candidate);
    return null;
  }

  async function selectEndpoint() {
    if (hasProcess()) {
      await waitForProxy(selected);
      return selected;
    }
    const candidates = selected ? [selected] : proxyCandidates(policy, serviceOrigin);
    for (const candidate of candidates) {
      const reason = await checkCandidate(candidate);
      if (reason === null) return candidate;
      if (selected || !policy.automatic)
        throw new Error(`Desktop proxy ${candidate.origin}: ${reason}`);
    }
    throw new Error("No compatible or available desktop proxy port");
  }

  async function ensureReady() {
    invalidate();
    if (!index) {
      const file = path.join(frontendRoot, DESKTOP_INDEX_FILE);
      const contents = await readFile(file);
      if (!contents.length) throw new Error(`Empty packaged frontend: ${file}`);
      index = contents;
    }
    selected = await selectEndpoint();
    throwIfStartupInterrupted();
    publishedOrigin = selected.origin;
  }

  return { ensureReady, getOrigin, invalidate };
}
