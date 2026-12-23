/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import http from "node:http";
import https from "node:https";
import { createInterface } from "node:readline";
import { AGENT_TRANSPORT_EVENT, SESSION_EVENT } from "@noobot/agent-transport-protocol";
import { config } from "../shared/config.js";

const subscriptions = new WeakMap();

export function replaceSessionSubscription(
  socket,
  control,
  manager,
  base = config.upstreamHttpBase,
) {
  const { sessionId, subscriptionId } = control;
  const userId = socket.__agentProxyUserId;
  if (
    !userId ||
    !Number.isSafeInteger(subscriptionId) ||
    subscriptionId < 1 ||
    typeof sessionId !== "string" ||
    sessionId.trim() !== sessionId ||
    sessionId.length > 512 ||
    [".", ".."].includes(sessionId) ||
    /[/\\]/u.test(sessionId)
  )
    throw new TypeError("Invalid session subscription");
  subscriptions.get(socket)?.();
  if (!sessionId) return;
  const url = new URL(
    `/internal/session/${encodeURIComponent(userId)}/${encodeURIComponent(sessionId)}/events`,
    base,
  );
  const send = (data) =>
    manager.sendSocketEvent(socket, {
      event: AGENT_TRANSPORT_EVENT.SESSION,
      data: { ...data, sessionId, subscriptionId },
    });
  const request = (url.protocol === "https:" ? https : http).get(url, {
    headers: { "x-api-key": socket.__agentProxyApiKey },
  });
  const stop = () => {
    if (subscriptions.get(socket) !== stop) return;
    subscriptions.delete(socket);
    socket.off("close", stop);
    request.destroy();
  };
  subscriptions.set(socket, stop);
  socket.once("close", stop);
  const failed = (status = 503) => {
    if (subscriptions.get(socket) !== stop) return;
    stop();
    send({ type: SESSION_EVENT.ERROR, sequence: 0, payload: { status } });
  };
  request.on("error", () => failed());
  request.once("response", (response) => {
    if (subscriptions.get(socket) !== stop) return response.destroy();
    if (response.statusCode !== 200) return failed(response.statusCode);
    const lines = createInterface({ input: response });
    lines.on("error", () => failed());
    response.once("close", () => failed());
    lines.on("line", (line) => {
      if (subscriptions.get(socket) !== stop) return;
      try {
        const event = JSON.parse(line);
        if (event.sessionId !== sessionId) return failed();
        send(event);
      } catch {
        failed();
      }
    });
  });
}
