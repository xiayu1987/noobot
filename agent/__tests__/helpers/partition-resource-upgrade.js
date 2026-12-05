/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { attachmentIdentityKey, projectAttachmentIdentity } from "@noobot/attachment-protocol";
import { locatorKey } from "@noobot/shared/locator";
import { createResourceRef } from "@noobot/path-resolver";
import { PartitionJournal } from "../../src/session/partition-storage/partition-journal.js";
import { PartitionTransactions } from "../../src/session/partition-storage/partition-transactions.js";
import { openPartitionSessionReader } from "../../src/session/partition-storage/partition-session-reader.js";
import { SessionPageSnapshots } from "../../src/session/session-page-snapshots.js";
import {
  readRetainedSessionDisplayPage,
  readRetainedSessionDisplayResources,
} from "../../src/session/session-display-page.js";
import { commitFixtureTransaction } from "./partition-journal-cases.js";
import {
  committedAt,
  message,
  openTestMessages,
  prepare,
  scope,
} from "../session/partition-session-messages.test-helpers.js";

const attachment = (sessionId) => ({
  attachmentId: "legacy-image",
  sessionId,
  attachmentSource: "user",
  name: "image.png",
  mimeType: "image/png",
});

export async function prepareLegacyDisplayResources(journal, sessionId) {
  const messages = openTestMessages(journal, sessionId);
  await messages.commit(
    await prepare(journal, messages, "legacy-tool-result", {
      turnTransition: {
        ...scope,
        sessionId,
        turnScopeId: "legacy-turn-3",
        commandId: "legacy-tool-result",
        causationId: "legacy-tool-result",
        eventType: "turn.action_accepted",
        phase: "action",
        action: "send",
        presentationMessageId: "presentation-legacy-3",
        executionId: "agent:legacy-turn-3",
        executionKind: "agent",
        rootExecutionId: "agent:legacy-turn-3",
      },
      messages: [
        {
          ...scope,
          sessionId,
          messageUid: "legacy-tool-result",
          turnScopeId: "legacy-turn-3",
          presentationMessageId: "presentation-legacy-3",
          role: "tool",
          type: "tool_result",
          tool_call_id: "legacy-call",
          toolName: "read_file",
          content: "Legacy tool image",
          ts: committedAt,
          attachments: [{ ...attachment(sessionId), attachmentId: "legacy-tool-image" }],
          resourceRefs: [
            createResourceRef({
              owner: "admin",
              source: "workspace",
              logical: { view: "workspace", path: "legacy-tool-image.png" },
              mimeType: "image/png",
              capabilities: { read: true, write: false },
            }),
          ],
        },
      ],
    }),
  );
  for (let ordinal = 1; ordinal <= 5; ordinal += 1) {
    const row = {
      ...message(sessionId, `legacy-${ordinal}`),
      turnScopeId: `legacy-turn-${ordinal}`,
    };
    if (ordinal === 1) row.attachments = [attachment(sessionId)];
    if (ordinal === 1 || ordinal === 4)
      row.mutationRefs = [
        {
          mutationId: "legacy-change",
          revision: ordinal === 1 ? 1 : 2,
          operation: "update",
          locator: { view: "workspace", path: "report.txt" },
          fileName: "report.txt",
          beforeSha256: "a".repeat(64),
          afterSha256: "b".repeat(64),
          size: 1,
          additions: 1,
          deletions: 0,
          snapshot: "available",
        },
      ];
    await messages.commit(
      await prepare(journal, messages, `legacy-${ordinal}`, { messages: [row] }),
    );
  }
  await removeCurrentDisplayResourceIndexes(journal);
}

export async function removeCurrentDisplayResourceIndexes(journal) {
  const transactions = new PartitionTransactions(journal);
  const mutations = await journal.usingSnapshot(async (snapshot) => {
    const keys = (await transactions.readKeysByCollection(snapshot, ["metadata"])).get("metadata");
    const selected = [...keys].filter(
      (key) => key.startsWith("display:resource:") || key.startsWith("display:identity:"),
    );
    const mutations = [];
    for (const key of selected) {
      const entries = await transactions.lookupLatestMany({
        snapshot,
        collection: "metadata",
        keys: [key],
      });
      mutations.push({ collection: "metadata", key, owner: entries.get(key).owner, remove: true });
    }
    return mutations;
  });
  assert.ok(mutations.length > 0);
  for (const mutation of mutations)
    await commitFixtureTransaction(transactions, {
      epoch: journal.head.epoch,
      expectedGeneration: journal.head.sequence,
      sequence: journal.head.sequence + 1,
      operationId: `legacy-resource-${journal.head.sequence}`,
      input: {},
      mutations: [mutation],
      result: {},
    });
}

export async function verifyColdDisplayResources(root, sessionId) {
  const journal = await PartitionJournal.open({ root, sessionId });
  try {
    await using snapshots = new SessionPageSnapshots();
    const access = {
      pageSnapshots: snapshots.withReadAuthority(async () => {}),
      identity: ["owner", sessionId],
      open: () => openPartitionSessionReader({ journal, sessionId, parentSessionId: "" }),
    };
    const selection = { sessionId, cursor: null, direction: "backward", limit: 2, maxBytes: 8192 };
    const first = await readRetainedSessionDisplayPage({ ...access, request: selection });
    assert.equal(first.stats.displayMessageCount, 5);
    const read = (ordinal, resource) =>
      readRetainedSessionDisplayResources({
        ...access,
        request: {
          sessionId,
          snapshotCursor: first.snapshotCursor,
          message: {
            role: "assistant",
            id: `presentation-legacy-${ordinal}`,
            turnScopeId: `legacy-turn-${ordinal}`,
          },
          resource,
          limit: 2,
          maxBytes: 8192,
        },
      });
    const image = {
      kind: "key",
      key: `attachment:${attachmentIdentityKey(projectAttachmentIdentity(attachment(sessionId)))}`,
    };
    const locator = {
      kind: "key",
      key: `locator:${locatorKey({ view: "workspace", path: "report.txt" })}`,
    };
    const initial = await read(5, image);
    assert.equal(initial.records[0].attachments[0].attachmentId, "legacy-image");
    const toolImage = {
      kind: "key",
      key: `attachment:${attachmentIdentityKey(
        projectAttachmentIdentity({ ...attachment(sessionId), attachmentId: "legacy-tool-image" }),
      )}`,
    };
    const toolResource = await read(3, toolImage);
    assert.equal(toolResource.records[0].messageUid, "legacy-tool-result");
    assert.equal(toolResource.records[0].attachments[0].attachmentId, "legacy-tool-image");
    const latest = await read(5, locator);
    assert.deepEqual(
      latest.records.map((record) => record.mutationRefs[0].revision),
      [2],
    );
    const historical = await read(2, locator);
    assert.equal(historical.boundMessageUid, historical.records[0].messageUid);
    assert.deepEqual(
      historical.records.map((record) => record.mutationRefs[0].revision),
      [1, 2],
    );
    let page = first;
    let pages = 1;
    while (page.nextCursor !== null) {
      page = await readRetainedSessionDisplayPage({
        ...access,
        request: { ...selection, cursor: page.nextCursor },
      });
      pages += 1;
    }
    assert.equal(pages, 3);
    assert.deepEqual(await read(5, image), initial);
    assert.equal((await read(5, locator)).records[0].mutationRefs[0].revision, 2);
    assert.equal((await read(2, locator)).records[0].mutationRefs[0].revision, 1);
  } finally {
    await journal.close();
  }
}
