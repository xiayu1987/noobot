/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import { effectScope, ref } from "vue";
import { useMessageResources } from "../../../../../../src/modules/chat/composables/message/useMessageResources.js";

describe("message attachment resources", () => {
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
