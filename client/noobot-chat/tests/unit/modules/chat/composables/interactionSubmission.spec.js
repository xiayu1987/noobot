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
  const requestJson = vi.fn();
  let interaction;
  beforeEach(() => {
    setActivePinia(createPinia());
    useChatStore().activeSessionId = "a";
    requestJson.mockReset();
    interaction = useAgentInteraction({ requestJson, encryptPayloadBySessionId: vi.fn() });
    interaction.setPendingInteractionRequest(request);
  });

  it("does not recreate submission state after synchronous settlement", async () => {
    requestJson.mockImplementationOnce(() => interaction.clearPendingInteraction(request));
    await interaction.submitInteractionResponse({ ok: true });
    expect(interaction.pendingInteractionRequests.value).toEqual([]);
  });

  it("rejects reentry and preserves the request on transport failure", async () => {
    requestJson.mockImplementationOnce(async () => {
      await expect(interaction.submitInteractionResponse()).rejects.toThrow(
        "infra.interactionChannelUnavailable",
      );
      throw new Error("offline");
    });
    await expect(interaction.submitInteractionResponse({ ok: true })).rejects.toThrow("offline");
    expect(requestJson).toHaveBeenCalledTimes(1);
    expect(interaction.interactionSubmitting.value).toBe(false);
    expect(interaction.pendingInteractionRequest.value).toEqual(request);
  });

  it("does not invalidate the queue for an unrelated settlement", () => {
    const queue = interaction.pendingInteractionRequests.value;
    interaction.clearPendingInteraction({ channelSessionId: "b" });
    expect(interaction.pendingInteractionRequests.value).toBe(queue);
  });
});
