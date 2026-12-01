/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import {
  closeServer,
  createProtocolTestCommand,
  startServerWithWs,
} from "./chat-websocket-server.test-helpers.js";
import { useProvisionedRuntimeEventsWorkspace } from "../runtime-events-root.test-helpers.js";

useProvisionedRuntimeEventsWorkspace(["primary-user"], { "primary-user": ["cleanup-session"] });

test("server fixture cleanup drains admitted work after its transport disconnects", async () => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  let finished = false;
  const server = await startServerWithWs({
    async runSession() {
      entered.resolve();
      await release.promise;
      finished = true;
      throw new Error("controlled execution failure");
    },
  });
  const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/chat/ws`, {
    headers: { authorization: "Bearer test-key" },
  });
  ws.on("open", () =>
    ws.send(
      JSON.stringify(
        createProtocolTestCommand({
          sessionId: "cleanup-session",
          turnScopeId: "cleanup-turn",
          message: "input",
        }),
      ),
    ),
  );
  try {
    await entered.promise;
    const closing = closeServer(server);
    const first = await Promise.race([
      closing.then(() => "closed"),
      new Promise((resolve) => ws.once("close", () => resolve("disconnected"))),
    ]);
    assert.equal(first, "disconnected");
    assert.equal(finished, false);
    release.resolve();
    await closing;
    assert.equal(finished, true);
  } finally {
    release.resolve();
    ws.terminate();
    await closeServer(server);
  }
});
