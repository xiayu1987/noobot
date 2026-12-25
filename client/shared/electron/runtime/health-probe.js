/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import {
  PROXY_HEALTH_PATH,
  desktopProxyMismatch,
  desktopHomeMismatch,
} from "@noobot/runtime-topology-protocol/desktop-proxy";

export const HEALTH_PROBE_STATE = Object.freeze({
  READY: "ready",
  NOT_READY: "not_ready",
  CONNECTION_REFUSED: "connection_refused",
  TIMEOUT: "timeout",
  INCOMPATIBLE: "incompatible",
});

class InvalidResponse extends Error {}

async function readProbeBody(response, limit) {
  if (!response.body) throw new InvalidResponse("missing response body");
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw new InvalidResponse("response exceeds probe size limit");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function timedProbe(url, run) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIME_THRESHOLDS.desktop.healthProbeTimeoutMs);
  try {
    return await run({ signal: controller.signal, redirect: "manual" });
  } catch (error) {
    if (controller.signal.aborted) return { state: HEALTH_PROBE_STATE.TIMEOUT };
    if (error?.code === "ECONNREFUSED" || error?.cause?.code === "ECONNREFUSED")
      return { state: HEALTH_PROBE_STATE.CONNECTION_REFUSED };
    const detail = error instanceof Error ? error.message : String(error);
    const failure = new Error(`HEALTH_PROBE_FAILED: ${url}: ${detail}`, { cause: error });
    failure.messageKey = "healthProbeFailed";
    failure.messageParams = { url, detail };
    throw failure;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

export function probeHealth(url, fetchImpl) {
  return timedProbe(url, async (options) => {
    const response = await fetchImpl(url, options);
    if (!response.ok) throw new Error(`HEALTH_HTTP_ERROR: ${response.status}`);
    const data = await response.json();
    if (typeof data?.ok !== "boolean") throw new TypeError("HEALTH_INVALID_RESPONSE");
    return { state: data.ok ? HEALTH_PROBE_STATE.READY : HEALTH_PROBE_STATE.NOT_READY };
  });
}

function incompatible(reason) {
  return { state: HEALTH_PROBE_STATE.INCOMPATIBLE, reason };
}

export function probeDesktopProxy(origin, { routeId, index }, fetchImpl) {
  const url = origin + PROXY_HEALTH_PATH;
  return timedProbe(url, async (options) => {
    let phase = "health";
    try {
      const health = await fetchImpl(url, options);
      if (health.status !== 200) return incompatible(`health HTTP ${health.status}`);
      const data = JSON.parse(
        await readProbeBody(health, LENGTH_THRESHOLDS.desktop.proxyHealthMaxBytes),
      );
      const mismatch = desktopProxyMismatch(data, routeId);
      if (mismatch) return incompatible(mismatch);
      phase = "homepage";
      const home = await fetchImpl(origin + "/", options);
      const body = home.status === 200 ? await readProbeBody(home, index.length) : null;
      const reason = desktopHomeMismatch(home, body, index);
      return reason ? incompatible(reason) : { state: HEALTH_PROBE_STATE.READY };
    } catch (error) {
      const code = error.cause?.code ?? error.code;
      if (error instanceof SyntaxError || error instanceof InvalidResponse)
        return incompatible(
          `${phase}: ${error instanceof SyntaxError ? "invalid JSON" : error.message}`,
        );
      if (
        code?.startsWith("HPE_") ||
        ["ECONNRESET", "UND_ERR_SOCKET"].includes(code) ||
        (phase === "homepage" && code === "ECONNREFUSED")
      )
        return incompatible(`${phase}: ${code}`);
      throw error;
    }
  });
}
