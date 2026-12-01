/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { executionLogByteBudget } from "@noobot/session-protocol";
import { messageDiagnosticKey } from "@noobot/session-protocol/session-changes";
import { readMessageDiagnosticPage } from "../../src/session/message-diagnostics.js";

test("diagnostic pages stop encoding at their byte boundary and resume without omissions", async () => {
  const encoded = [];
  const text = "x".repeat(Math.floor(executionLogByteBudget().batchBytes / 2));
  const records = new Map();
  for (let sequence = 1; sequence <= 4; sequence += 1) {
    const messageUid = `message-${sequence}`;
    const data = {
      artifactRef: { messageUid },
      toJSON() {
        encoded.push(sequence);
        return { artifactRef: this.artifactRef, text };
      },
    };
    records.set(messageDiagnosticKey(sequence), {
      sequence,
      messageUid,
      record: { sessionId: "session", dialogProcessId: "dialog", data },
    });
  }
  const storage = {
    sessionId: "session",
    get: async () => ({ version: 1, sequence: 4 }),
    getMany: async (_, keys) => new Map(keys.map((key) => [key, records.get(key)])),
    storageError: (message) => new Error(message),
  };
  const returned = [];
  let after = 0;
  do {
    encoded.length = 0;
    const page = await readMessageDiagnosticPage(storage, { after, limit: 4 });
    assert.equal(page.entries.length, 1);
    assert.deepEqual(encoded, after < 3 ? [after + 1, after + 2] : [4]);
    returned.push(page.entries[0].record.data.artifactRef.messageUid);
    after = page.sequence;
    assert.equal(page.pending, after < 4);
  } while (after < 4);
  assert.deepEqual(returned, ["message-1", "message-2", "message-3", "message-4"]);
});
