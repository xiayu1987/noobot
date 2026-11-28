/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { contextSourceMessageMembership } from "@noobot/context-protocol/assembly/source";
import {
  encodePartitionJournalControl,
  PARTITION_JOURNAL_FORMAT,
} from "@noobot/session-protocol/partition-journal";
import { partitionContextInjectionPageKey } from "@noobot/session-protocol/partition-context-index";
import { WORKSPACE_LAYOUT, WORKSPACE_LAYOUT_VERSION } from "@noobot/workspace-protocol";
import { PartitionJournal } from "../src/session/partition-storage/partition-journal.js";
import { PartitionTransactions } from "../src/session/partition-storage/partition-transactions.js";
import { openPartitionSessionReader } from "../src/session/partition-storage/partition-session-reader.js";
import { upgradeWorkspaceLayout } from "../src/workspace-lifecycle/sections.js";
import { commitFixtureTransaction } from "./helpers/partition-journal-cases.js";
import {
  createMessageCase,
  openTestMessages,
  prepare,
  message,
} from "./session/partition-session-messages.test-helpers.js";

for (const damaged of [false, true])
  test(`layout 49 format 96 ${damaged ? "quarantines missing canonical injection" : "rebuilds injection candidates across pages"}`, async (t) => {
    const { journal, root, sessionId } = await createMessageCase(
      t,
      { pageRecords: 4 },
      { autoClose: false },
    );
    const repository = openTestMessages(journal, sessionId);
    const scope = { dialogProcessId: "dialog-injections", turnScopeId: "turn-injections" };
    const entries = Array.from({ length: 12 }, (_, index) => {
      const {
        modelMessageId: _model,
        presentationMessageId: _presentation,
        ...entry
      } = message(sessionId, `injection-${index}`);
      return {
        ...entry,
        ...scope,
        role: "user",
        injectedMessage: true,
        injectedBy: "harness-plugin",
        injectedMessageType: "guidance",
      };
    });
    for (const entry of entries)
      await repository.commit(
        await prepare(journal, repository, entry.messageUid, { messages: [entry] }),
      );
    const transactions = new PartitionTransactions(journal);
    const mutations = await journal.usingSnapshot((snapshot) =>
      transactions.withCollectionReader(snapshot, async (read) => {
        const result = [];
        for (const entry of entries) {
          const stored = (
            await read({ collection: "messages", keys: [entry.messageUid], includeOwner: true })
          ).get(entry.messageUid);
          result.push({
            collection: "messages",
            key: entry.messageUid,
            owner: stored.owner,
            ...(damaged && entry === entries[0]
              ? { remove: true }
              : {
                  value: {
                    ...stored.mutation.value,
                    message: { ...stored.mutation.value.message, summarized: true },
                  },
                }),
          });
        }
        const key = partitionContextInjectionPageKey(
          contextSourceMessageMembership(entries[0]).injectionKey,
          "",
        );
        const stored = (
          await read({ collection: "contextCandidateRanges", keys: [key], includeOwner: true })
        ).get(key);
        result.push({
          collection: "contextCandidateRanges",
          key,
          owner: stored.owner,
          remove: true,
        });
        return result;
      }),
    );
    await commitFixtureTransaction(transactions, {
      epoch: journal.head.epoch,
      expectedGeneration: journal.head.sequence,
      sequence: journal.head.sequence + 1,
      operationId: "format-96-fixture",
      input: {},
      result: {},
      mutations,
    });
    await journal.close();
    const base = join(dirname(root), "workspace");
    const sessionDir = join(base, WORKSPACE_LAYOUT.SESSION_DIR, sessionId);
    await mkdir(dirname(sessionDir), { recursive: true });
    await rename(root, sessionDir);
    await writeFile(
      join(sessionDir, "CURRENT"),
      encodePartitionJournalControl({
        ...journal.head,
        format: "noobot.partition-journal-prototype/96",
      }),
    );
    await writeFile(
      join(base, WORKSPACE_LAYOUT.LAYOUT_STATE_FILE),
      JSON.stringify({ version: 49 }),
    );
    const options = {
      base,
      scopedSessionRoots: [],
      targetStorageBudget: { journalLimits: journal.head.limits, maxJournals: 1 },
    };
    const upgrades = await upgradeWorkspaceLayout(options);
    const upgrade = upgrades.find(({ id }) => id === "session-context-injection-index-v50");
    assert.ok(upgrade);
    assert.equal(upgrade.failed, undefined);
    assert.equal(upgrade.result.quarantined.length, damaged ? 1 : 0);
    assert.deepEqual(upgrade.result.upgraded, damaged ? [] : [sessionDir]);
    assert.equal(
      JSON.parse(await readFile(join(base, WORKSPACE_LAYOUT.LAYOUT_STATE_FILE), "utf8")).version,
      WORKSPACE_LAYOUT_VERSION,
    );
    if (damaged) return;
    const cold = await PartitionJournal.open({ root: sessionDir, sessionId });
    try {
      assert.equal(cold.head.format, PARTITION_JOURNAL_FORMAT);
      await using reader = await openPartitionSessionReader({
        journal: cold,
        sessionId,
        parentSessionId: "",
      });
      const source = await reader.readContextSource({ historyLimit: 1 });
      assert.deepEqual(source.messages, []);
      await cold.usingSnapshot((snapshot) =>
        new PartitionTransactions(cold).withCollectionReader(snapshot, async (read) => {
          const dialog = (await read({ collection: "dialogs", keys: [scope.dialogProcessId] })).get(
            scope.dialogProcessId,
          ).value;
          assert.deepEqual(dialog.contextCandidates, { count: 1, directory: { ordinals: [12] } });
        }),
      );
      const reopened = openTestMessages(cold, sessionId);
      await reopened.commit(
        await prepare(cold, reopened, "append-after-upgrade", {
          messages: [{ ...entries[0], messageUid: "new" }],
        }),
      );
      await using latest = await openPartitionSessionReader({
        journal: cold,
        sessionId,
        parentSessionId: "",
      });
      assert.deepEqual(
        (await latest.readContextSource({ historyLimit: 1 })).messages.map(
          ({ messageUid }) => messageUid,
        ),
        ["new"],
      );
      assert.deepEqual((await reader.readContextSource({ historyLimit: 1 })).messages, []);
    } finally {
      await cold.close();
    }
    assert.deepEqual(await upgradeWorkspaceLayout(options), []);
  });
