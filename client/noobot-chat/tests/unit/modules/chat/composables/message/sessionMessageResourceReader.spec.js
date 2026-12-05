/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import { messageResourceSelections } from "../../../../../../src/modules/chat/composables/message/useMarkdownRenderer.js";
import {
  readMessageResources,
  readTurnArtifactResources,
} from "../../../../../../src/modules/chat/composables/message/sessionMessageResourceReader.js";

describe("message resource selection", () => {
  it("uses visible Markdown segments and ignores code and hidden collapse bodies", () => {
    const content = [
      "[visible](visible.txt)",
      "`[code](code.txt)`",
      '<<<NOOBOT_COLLAPSE:start kind="acceptance">>>',
      "[hidden](hidden.txt)",
      "<<<NOOBOT_COLLAPSE:end>>>",
      '<<<NOOBOT_COLLAPSE:start kind="details">>>',
      "[detail](detail.txt)",
      "<<<NOOBOT_COLLAPSE:end>>>",
    ].join("\n");
    const keys = [...messageResourceSelections(content, null)];
    expect(keys.some((key) => key.includes("visible.txt"))).toBe(true);
    expect(keys.some((key) => key.includes("detail.txt"))).toBe(true);
    expect(keys.some((key) => key.includes("hidden.txt") || key.includes("code.txt"))).toBe(false);
  });

  it("does not query history when a user message has no resource references", async () => {
    const result = await readMessageResources({
      message: { role: "user", content: "plain text", attachments: [] },
      userId: "user-1",
      withResourceReader: () => {
        throw new Error("unexpected resource snapshot");
      },
    });
    expect(result.attachmentRefIndex.size).toBe(0);
  });

  it("requests one lookup for a key appearing more than once", async () => {
    const content = "[first](report.txt) and [second](report.txt)";
    const keys = [...messageResourceSelections(content, null)];
    expect(keys).toHaveLength(1);
    const selections = [];
    await readMessageResources({
      message: { role: "user", content, attachments: [] },
      userId: "user-1",
      withResourceReader: (collect) =>
        collect({
          read: async (selection) => {
            selections.push(selection);
            return { position: "p", boundMessageUid: null, records: [] };
          },
        }),
    });
    expect(selections).toEqual([{ kind: "key", key: keys[0] }]);
  });

  it("rejects resources from inconsistent message positions", async () => {
    let reads = 0;
    await expect(
      readTurnArtifactResources(async () => ({
        position: ++reads,
        records: [],
        nextCursor: reads === 1 ? "next" : null,
      })),
    ).rejects.toThrow("Resource message position changed");
  });
});
