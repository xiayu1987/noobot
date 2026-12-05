/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it, vi } from "vitest";
import { createEventEnvelope } from "@noobot/event-protocol";
import { ATTACHMENT_SOURCE } from "@noobot/attachment-protocol";
import {
  createSessionFileArtifactCommitRequest,
  SESSION_FILE_ARTIFACT_SCHEMA_VERSION,
} from "@noobot/event-protocol/session-file-artifact-event";
import { createPluginArtifactEnvelope } from "@noobot/event-protocol/plugin-artifact-event";
import {
  CHARACTER_ANIMATION_ARTIFACT_TYPE,
  CHARACTER_PLUGIN_ID,
} from "../../../../../plugin/noobot-plugin-character/src/contract.js";
import { subscribeSessionArtifactChanges } from "../../../src/modules/session/model/list/sessionArtifactChanges.js";
import { createSendStreamEventHandler } from "../../../src/modules/chat/runtime/engine/sendStreamEventRouter.js";
import { createFixture } from "../modules/chat/helpers/useReconnectReplayHelper.js";

function artifact(sessionId) {
  return createPluginArtifactEnvelope({
    sessionId,
    turnScopeId: "turn-1",
    pluginId: CHARACTER_PLUGIN_ID,
    artifactType: CHARACTER_ANIMATION_ARTIFACT_TYPE,
    artifactId: "animation-1",
    operation: "created",
    baseRevision: null,
    revision: 1,
    sequence: 1,
    occurredAt: "2026-10-31T18:00:00.000Z",
    data: { title: "animation" },
  });
}

function fileArtifact(sessionId) {
  const request = createSessionFileArtifactCommitRequest({
    attachment: {
      sessionId,
      attachmentSource: ATTACHMENT_SOURCE.SESSION_ARTIFACT,
      attachmentId: "report",
    },
    sessionId,
    turnScopeId: "turn-1",
    toolId: "write_file",
  });
  return createEventEnvelope({
    ...request,
    schemaVersion: SESSION_FILE_ARTIFACT_SCHEMA_VERSION,
    identity: { ...request.identity, sessionId, eventId: `file-${sessionId}` },
    ordering: { ...request.ordering, sequence: 1 },
    occurredAt: "2026-10-31T18:00:00.000Z",
  });
}

describe("host artifact runtime session routing", () => {
  it.each([
    ["live", "animation", artifact],
    ["reconnect", "animation", artifact],
    ["live", "file", fileArtifact],
    ["reconnect", "file", fileArtifact],
  ])(
    "%s routes %s artifacts only for the active session",
    async (source, _kind, createArtifact) => {
      const { api, refs } = createFixture();
      const observed = vi.fn();
      const unsubscribe = subscribeSessionArtifactChanges(observed);
      const live = createSendStreamEventHandler({
        activeSession: refs.activeSession,
        sessionId: "s-1",
        turnScopeId: "turn-1",
        botMessage: {},
        logSessionEvent: vi.fn(),
      });
      const deliver = (envelope) =>
        source === "live"
          ? live({ event: envelope.identity.eventType, data: envelope, channelSessionId: "s-1" })
          : api.applyReconnectEvent(envelope.identity.eventType, envelope);
      const first = createArtifact("s-1");
      const second = createArtifact("s-2");

      try {
        await deliver(second);
        expect(observed).not.toHaveBeenCalled();
        await deliver(first);
        refs.activeSessionId.value = "s-2";
        await deliver(first);
        await deliver(second);
        refs.activeSessionId.value = "";
        await deliver(second);
        expect(observed.mock.calls).toEqual([["s-1"], ["s-2"]]);
      } finally {
        unsubscribe();
      }
    },
  );
});
