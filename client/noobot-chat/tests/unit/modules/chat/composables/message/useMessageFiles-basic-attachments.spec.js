/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import { reactive, shallowRef } from "vue";
import { createMessageFiles } from "./helpers/useMessageFiles-helper.js";
import { useSessionMessageResources } from "../../../../../../src/modules/chat/composables/message/useSessionMessageResources.js";
import { buildAttachmentRefIndex } from "../../../../../../src/modules/chat/composables/message/attachmentInlineRefPlugin.js";

describe("useMessageFiles basic attachments", () => {
  it("does not invalidate attachments when unrelated turns change the session projection", () => {
    const attachment = {
      attachmentId: "result-1",
      sessionId: "session-1",
      attachmentSource: "model",
      name: "result.txt",
    };
    const message = reactive({
      role: "assistant",
      sessionId: "session-1",
      turnScopeId: "turn-1",
      attachments: [attachment],
    });
    const messages = shallowRef([message]);
    const { displayedAttachments } = createMessageFiles({
      getMessageItem: () => message,
      getAllMessages: () => messages.value,
    });
    const original = displayedAttachments.value;
    messages.value = [
      message,
      { role: "assistant", sessionId: "session-1", turnScopeId: "turn-2" },
    ];
    expect(displayedAttachments.value).toBe(original);
    const sibling = reactive({
      role: "assistant",
      sessionId: "session-1",
      turnScopeId: "turn-1",
      attachments: [{ ...attachment, attachmentId: "result-2" }],
    });
    messages.value = [...messages.value, sibling];
    expect(displayedAttachments.value.map((item) => item.attachmentId)).toEqual([
      "result-1",
      "result-2",
    ]);
    sibling.attachments.push({ ...attachment, attachmentId: "result-3" });
    expect(displayedAttachments.value).toHaveLength(3);
    messages.value = [message];
    expect(displayedAttachments.value).toEqual(original);
    message.attachments.push({ ...attachment, attachmentId: "result-4" });
    expect(displayedAttachments.value).toHaveLength(2);
  });

  it("collects a pending upload with preceding canonical assistant attachments", () => {
    const canonical = {
      attachmentId: "result-1",
      sessionId: "session-1",
      attachmentSource: "model",
      name: "result.txt",
    };
    const draft = { clientAttachmentId: "draft-1", name: "upload.txt" };
    const assistant = {
      role: "assistant",
      sessionId: "session-1",
      presentationMessageId: "pm-1",
      attachments: [canonical],
    };
    const user = {
      role: "user",
      sessionId: "session-1",
      userMessageId: "um-1",
      attachments: [draft],
    };
    const allMessages = [assistant, user];
    const resources = useSessionMessageResources(allMessages);
    expect(resources.attachmentRefIndex(user, [draft], "admin")).toEqual(
      buildAttachmentRefIndex([canonical], { userId: "admin" }),
    );
    const persisted = {
      ...draft,
      attachmentId: "upload-1",
      sessionId: "session-1",
      attachmentSource: "user",
    };
    expect(resources.attachmentRefIndex(user, [persisted], "admin")).toEqual(
      buildAttachmentRefIndex([canonical, persisted], { userId: "admin" }),
    );
    expect(() => resources.attachmentRefIndex(user, [{ name: "invalid.txt" }], "admin")).toThrow(
      "invalid_attachment_id",
    );
  });

  it("keeps canonical parsed-result relations from attachments", () => {
    const messageItem = {
      role: "user",
      dialogProcessId: "dp-1",
      content: "source",
      attachments: [
        {
          attachmentId: "src-1",
          name: "source.pdf",
          sessionId: "session-1",
          attachmentSource: "user",
          relations: [
            {
              relationType: "parsed_result",
              sourceIdentity: {
                attachmentId: "src-1",
                sessionId: "session-1",
                attachmentSource: "user",
              },
              targetIdentity: {
                attachmentId: "parsed-1",
                sessionId: "session-1",
                attachmentSource: "model",
              },
              name: "source.md",
              mimeType: "text/markdown",
              createdAt: "2026-08-16T00:00:00.000Z",
            },
          ],
        },
      ],
    };
    const { displayedAttachments } = createMessageFiles({
      getMessageItem: () => messageItem,
      getAllMessages: () => [],
    });

    expect(displayedAttachments.value).toHaveLength(1);
    expect(displayedAttachments.value[0]).toMatchObject({
      attachmentId: "src-1",
      relations: [
        expect.objectContaining({
          relationType: "parsed_result",
          targetIdentity: {
            attachmentId: "parsed-1",
            sessionId: "session-1",
            attachmentSource: "model",
          },
        }),
      ],
    });
  });

  it("reads canonical message attachments", () => {
    const messageItem = {
      role: "user",
      dialogProcessId: "dp-1",
      content: "source",
      attachments: [{ attachmentId: "legacy-1", name: "legacy.pdf" }],
    };
    const { displayedAttachments } = createMessageFiles({
      getMessageItem: () => messageItem,
      getAllMessages: () => [],
    });

    expect(displayedAttachments.value).toEqual([{ attachmentId: "legacy-1", name: "legacy.pdf" }]);
  });
});
