/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createServer } from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { WebSocket } from "ws";
import { flushJsonLineBatches } from "@noobot/runtime-events";
import { createWebSocketAuthProtocols } from "@noobot/shared/websocket-auth";
import { registerLogWebSocketServer } from "../../ws/log-websocket-server.js";
import { sessionDirPath } from "../runtime-events-root.test-helpers.js";

export async function sessionEventFile(workspaceRoot, sessionId, fileName) {
  return path.join(await sessionDirPath(workspaceRoot, "u1", sessionId), "events", fileName);
}

export async function waitForJsonLines(file, predicate = (records) => records.length > 0) {
  const deadline = Date.now() + 2000;
  for (;;) {
    await flushJsonLineBatches();
    try {
      const records = (await fs.readFile(file, "utf8"))
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      if (predicate(records)) return records;
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${file}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

export async function startLogServer({
  resolveAuthByApiKey = () => ({ userId: "u1" }),
  serviceBotAccess,
} = {}) {
  const server = createServer((_req, res) => {
    res.statusCode = 404;
    res.end("not-found");
  });
  const registered = registerLogWebSocketServer(server, { resolveAuthByApiKey, serviceBotAccess });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, registered };
}

export async function closeLogServer(server, registered) {
  registered?.webSocketServer?.close?.();
  await new Promise((resolve) => server.close(resolve));
}

export function sendLogWs({
  port,
  payload,
  pathName = "/logs/ws",
  apiKey = "test-key",
  terminalEvents = ["ack", "error"],
} = {}) {
  return new Promise((resolve, reject) => {
    const messages = [];
    const ws = new WebSocket(
      `ws://127.0.0.1:${port}${pathName}`,
      createWebSocketAuthProtocols(apiKey),
    );
    ws.on("open", () =>
      ws.send(typeof payload === "string" ? payload : JSON.stringify(payload || {})),
    );
    ws.on("message", (raw) => {
      const message = JSON.parse(String(raw || "{}"));
      messages.push(message);
      if (terminalEvents.includes(message.event)) ws.close();
    });
    ws.on("close", () => resolve(messages));
    ws.on("error", reject);
  });
}
