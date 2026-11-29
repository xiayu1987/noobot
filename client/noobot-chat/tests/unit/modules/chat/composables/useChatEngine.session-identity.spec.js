/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import { AGENT_COMMAND } from "@noobot/agent-transport-protocol";
import {
  createHarness,
  emitAuthorityProcessing,
  serverTurnSource,
} from "../helpers/useChatEngineHarness.js";

const SEND_REQUEST = Object.freeze({ commandType: AGENT_COMMAND.SEND });

describe("server-confirmed session identity", () => {
  it("confirms the local session on accepted lifecycle without fetching its detail", async () => {
    const { engine, activeSession, deps } = createHarness({
      sessionId: "local-session",
      stream: async (payload, onEvent) => {
        expect(activeSession.value.isLocal).toBe(true);
        emitAuthorityProcessing(onEvent, serverTurnSource(payload, "dialog-confirmed"));
        expect(activeSession.value.isLocal).toBe(false);
      },
    });
    activeSession.value.isLocal = true;
    await engine.send(SEND_REQUEST);
    expect(activeSession.value.isLocal).toBe(false);
    expect(deps.applySessionDetail).not.toHaveBeenCalled();
  });

  it("keeps an unconfirmed send local", async () => {
    const { engine, activeSession } = createHarness({
      sessionId: "local-session",
      stream: async () => {},
    });
    activeSession.value.isLocal = true;
    await engine.send(SEND_REQUEST);
    expect(activeSession.value.isLocal).toBe(true);
  });
});
