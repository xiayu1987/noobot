/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useChatStore } from "../../../../../src/modules/chat/stores/useChatStore.js";
import { useAgentInteraction } from "../../../../../src/modules/chat/composables/useAgentInteraction.js";

vi.mock("../../../../../src/shared/i18n/useLocale.js", () => ({
  useLocale: () => ({ translate: (key) => key }),
}));

describe("interaction submission ordering", () => {
  const request = {
    requestId: "one",
    channelSessionId: "a",
    sessionId: "child",
    dialogProcessId: "dialog",
    turnScopeId: "turn",
  };
  const sendJson = vi.fn();
  let interaction;
  beforeEach(() => {
    setActivePinia(createPinia());
    useChatStore().activeSessionId = "a";
    sendJson.mockReset();
    interaction = useAgentInteraction({ sendJson, encryptPayloadBySessionId: vi.fn() });
    interaction.setPendingInteractionRequest(request);
  });

  it("does not recreate submission state after synchronous settlement", () => {
    sendJson.mockImplementationOnce(() => interaction.clearPendingInteraction(request));
    interaction.submitInteractionResponse({ ok: true });
    expect(useChatStore().hasInteractionSubmission(request.requestId)).toBe(false);
    expect(interaction.pendingInteractionRequests.value).toEqual([]);
  });

  it("rejects reentry and preserves the request on transport failure", () => {
    sendJson.mockImplementationOnce(() => {
      expect(() => interaction.submitInteractionResponse()).toThrow(
        "infra.interactionChannelUnavailable",
      );
      throw new Error("offline");
    });
    expect(() => interaction.submitInteractionResponse({ ok: true })).toThrow("offline");
    expect(sendJson).toHaveBeenCalledTimes(1);
    expect(interaction.interactionSubmitting.value).toBe(false);
    expect(interaction.pendingInteractionRequest.value).toEqual(request);
    expect(useChatStore().hasInteractionSubmission(request.requestId)).toBe(false);
  });

  it("does not invalidate the queue for an unrelated settlement", () => {
    const queue = interaction.pendingInteractionRequests.value;
    interaction.clearPendingInteraction({ channelSessionId: "b" });
    expect(interaction.pendingInteractionRequests.value).toBe(queue);
  });
});
