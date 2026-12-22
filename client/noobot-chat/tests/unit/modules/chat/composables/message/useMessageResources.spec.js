/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import { effectScope, ref } from "vue";
import { flushPromises } from "@vue/test-utils";
import { canonicalMessageEvent } from "../../helpers/messageEventFixture.js";
import { buildViewMessage } from "../../../../../../src/modules/chat/model/messageModel.js";
import { reduceMessageEvent } from "../../../../../../src/modules/chat/runtime/engine/messageEventReducer.js";
import { useMessageResources } from "../../../../../../src/modules/chat/composables/message/useMessageResources.js";

describe("message attachment resources", () => {
  it("updates the source assistant when a file arrives after the message snapshot", () => {
    const files = ref([]);
    const message = {
      role: "assistant",
      sessionId: "s1",
      turnScopeId: "t1",
      presentationMessageId: "p1",
    };
    const scope = effectScope();
    try {
      const { artifacts } = scope.run(() =>
        useMessageResources({
          getMessage: () => message,
          getUserId: () => "u1",
          controller: {
            isPersistedMessage: () => false,
            getMessageSnapshot: () => null,
            getSessionGeneration: () => 1,
            getTurnFiles: (row) => (row.turnScopeId === "t1" ? files.value : []),
          },
        }),
      );
      expect(artifacts.value.displayedAttachments).toEqual([]);
      files.value = [
        {
          sessionId: "s1",
          attachmentSource: "session-artifact",
          attachmentId: "a1",
          name: "a.txt",
        },
      ];
      expect(artifacts.value.displayedAttachments).toEqual(files.value);
      files.value = [];
      expect(artifacts.value.displayedAttachments).toEqual([]);
    } finally {
      scope.stop();
    }
  });

  it("renders a restored assistant's final answer independently of the running snapshot", async () => {
    const event = canonicalMessageEvent({ eventType: "authoritative_final_content", text: "done" });
    const target = ref(
      buildViewMessage(
        {
          ts: "2026-01-01T00:00:00.000Z",
          role: "assistant",
          presentationMessageId: "message-1",
          turnScopeId: "turn-1",
          content: "",
          turnPlaceholder: true,
          pending: true,
        },
        { sessionId: "session-1", userId: "admin" },
      ),
    );
    const scope = effectScope();
    const snapshot = {};
    const current = { messageIndex: 1 };
    try {
      const { resources } = scope.run(() =>
        useMessageResources({
          getMessage: () => target.value,
          getUserId: () => "admin",
          controller: {
            isPersistedMessage: () => true,
            getMessageSnapshot: () => snapshot,
            getSessionGeneration: () => 1,
            readArtifacts: async () => null,
            readResources: async () => current,
          },
        }),
      );
      await flushPromises();
      expect(resources.value).toBeNull();
      reduceMessageEvent({
        targetMessage: target.value,
        state: target.value.messageEventState,
        event,
      });
      await flushPromises();
      expect(target.value.content).toBe("done");
      expect(resources.value).toBe(current);
      expect(target.value).not.toHaveProperty("turnPlaceholder");
    } finally {
      scope.stop();
    }
  });

  it("renders a draft upload without assigning it a persisted attachment identity", () => {
    const draft = { clientAttachmentId: "draft", name: "example.txt", mimeType: "text/plain" };
    const message = ref({ role: "user", messageUid: "m1", sessionId: "s1", attachments: [draft] });
    const scope = effectScope();
    try {
      const { artifacts, resources } = scope.run(() =>
        useMessageResources({
          getMessage: () => message.value,
          getUserId: () => "u1",
          controller: null,
        }),
      );
      expect(artifacts.value.displayedAttachments).toEqual([draft]);
      expect(resources.value.attachmentRefIndex.size).toBe(0);
      const committed = { ...draft, attachmentId: "a1", sessionId: "s1", attachmentSource: "user" };
      message.value.attachments = [committed];
      expect(artifacts.value.displayedAttachments).toEqual([committed]);
      expect(resources.value.attachmentRefIndex.size).toBe(1);
    } finally {
      scope.stop();
    }
  });
});
