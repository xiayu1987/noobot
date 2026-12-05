/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import {
  decodePartitionJournalControl,
  encodePartitionJournalControl,
  PARTITION_JOURNAL_FORMAT,
} from "@noobot/session-protocol/partition-journal";
import { WORKSPACE_LAYOUT } from "@noobot/workspace-protocol";
import { journalPartitionPath } from "../src/session/partition-storage/journal-io.js";
import { getFsAdapter, setFsAdapter } from "@noobot/storage-engine/fs-adapter";
import { upgradeWorkspacePartitionFormat } from "../src/workspace-lifecycle/upgrade-workspace-partition-format.js";
import { listQuarantinedUnits } from "../src/workspace-lifecycle/migration-quarantine.js";
import { createMessageCase } from "./session/partition-session-messages.test-helpers.js";
import {
  prepareLegacyDisplayResources,
  verifyColdDisplayResources,
} from "./helpers/partition-resource-upgrade.js";

for (const format of [95, 100, 101])
  for (const mode of ["healthy", "corrupt", "policy-change"])
    test(`partition ${format} upgrade resumes READY stage: ${mode}`, async (t) => {
      const { journal, root, sessionId } = await createMessageCase(
        t,
        format === 101 ? { pageRecords: 2, transactionBytes: 16 * 1024 } : {},
        { autoClose: false },
      );
      if (format === 101) await prepareLegacyDisplayResources(journal, sessionId);
      const retention = await journal.usingSnapshot(async () =>
        decodePartitionJournalControl(await readFile(join(root, "retentions", "0.json"), "utf8")),
      );
      await journal.close();
      const base = join(dirname(root), "workspace");
      const sessionDir = join(base, WORKSPACE_LAYOUT.SESSION_DIR, sessionId);
      await mkdir(dirname(sessionDir), { recursive: true });
      await rename(root, sessionDir);
      const current = join(sessionDir, "CURRENT");
      const { queryReadBytes, ...legacyLimits } = journal.head.limits;
      assert.ok(queryReadBytes > 0);
      const legacy = Buffer.from(
        encodePartitionJournalControl({
          ...journal.head,
          format: `noobot.partition-journal-prototype/${format}`,
          limits: format >= 101 ? journal.head.limits : legacyLimits,
        }),
      );
      await writeFile(current, legacy);
      await writeFile(
        join(sessionDir, "retentions", "0.json"),
        encodePartitionJournalControl({
          ...retention,
          head: decodePartitionJournalControl(legacy.toString("utf8")),
        }),
      );
      const original = await readFile(
        journalPartitionPath(sessionDir, journal.head.tail.partition),
      );
      const options = {
        base,
        scopedSessionRoots: [],
        targetStorageBudget: { journalLimits: journal.head.limits, maxJournals: 1 },
      };
      const controller = new AbortController();
      const interrupted = new Error("Interrupted after durable READY publication");
      const adapter = getFsAdapter();
      let stage;
      setFsAdapter({
        ...adapter,
        async rename(source, target) {
          const result = await adapter.rename(source, target);
          if (basename(target) === "READY") {
            stage = dirname(target);
            controller.abort(interrupted);
          }
          return result;
        },
      });
      try {
        await assert.rejects(
          upgradeWorkspacePartitionFormat({ ...options, signal: controller.signal }).then(
            async (result) => {
              assert.fail(JSON.stringify({ result, units: await listQuarantinedUnits({ base }) }));
            },
          ),
          (error) => error === interrupted,
        );
      } finally {
        setFsAdapter(adapter);
      }
      assert.ok(stage);
      assert.deepEqual(await readdir(join(sessionDir, "retentions")), []);
      assert.deepEqual(await readFile(current), legacy);
      const receipt = decodePartitionJournalControl(await readFile(join(stage, "READY"), "utf8"));
      if (mode === "corrupt") {
        const file = journalPartitionPath(stage, receipt.target.tail.partition);
        const bytes = await readFile(file);
        bytes[receipt.target.tail.offset - 1] ^= 1;
        await writeFile(file, bytes);
      }
      if (mode === "policy-change")
        options.targetStorageBudget.journalLimits = {
          ...journal.head.limits,
          queryReadBytes: queryReadBytes + 1,
        };
      const result = await upgradeWorkspacePartitionFormat(options);
      if (mode !== "healthy") {
        assert.deepEqual(result.upgraded, []);
        assert.equal(result.quarantined.length, 1);
        const [unit] = await listQuarantinedUnits({ base });
        assert.equal(
          unit.error.code,
          mode === "corrupt" ? "SESSION_STORAGE_CORRUPT" : "SESSION_STORAGE_UPGRADE_BLOCKED",
        );
        const preserved = join(base, unit.quarantinePath);
        assert.deepEqual(await readFile(join(preserved, "CURRENT")), legacy);
        assert.deepEqual(
          await readFile(journalPartitionPath(preserved, journal.head.tail.partition)),
          original,
        );
      } else {
        assert.deepEqual(result, { upgraded: [sessionDir], quarantined: [] });
        const head = decodePartitionJournalControl(await readFile(current, "utf8"));
        assert.equal(head.format, PARTITION_JOURNAL_FORMAT);
        assert.deepEqual(head, receipt.target);
        if (format === 101) await verifyColdDisplayResources(sessionDir, sessionId);
        assert.deepEqual(await upgradeWorkspacePartitionFormat(options), {
          upgraded: [],
          quarantined: [],
        });
      }
    });
