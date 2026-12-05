/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { appendFile, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { filePath as path } from "@noobot/path-resolver";
import { PartitionJournal } from "../../src/session/partition-storage/partition-journal.js";
import {
  journalPartitionPath,
  journalPartitionRuntime,
} from "../../src/session/partition-storage/journal-io.js";
import { getFsAdapter, setFsAdapter } from "@noobot/storage-engine/fs-adapter";
import { journalRequest } from "../helpers/partition-journal-cases.js";
import {
  decodePartitionJournalControl,
  encodePartitionJournalControl,
  PARTITION_JOURNAL_FORMAT,
  partitionCollectionReadMinimumBytes,
  requirePartitionJournalHead,
} from "@noobot/session-protocol/partition-journal";

async function restoreFixture(t) {
  const fixture = JSON.parse(
    await readFile(
      new URL("../fixtures/journal-before-storage-extraction.json", import.meta.url),
      "utf8",
    ),
  );
  const root = await mkdtemp(path.join(tmpdir(), "storage-extraction-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [relative, encoded] of Object.entries(fixture.files)) {
    const file = path.join(root, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, Buffer.from(encoded, "base64"));
  }
  return { root, sessionId: fixture.sessionId, sequence: fixture.sequence };
}

async function useCurrentControl(root) {
  const file = path.join(root, "CURRENT");
  const source = decodePartitionJournalControl(await readFile(file, "utf8"));
  const limits = {
    ...source.limits,
    queryReadBytes: partitionCollectionReadMinimumBytes(source.limits),
  };
  const current = requirePartitionJournalHead({
    ...source,
    format: PARTITION_JOURNAL_FORMAT,
    limits,
  });
  await writeFile(file, encodePartitionJournalControl(current));
}

test("ordinary open rejects the historical control without rewriting the journal", async (t) => {
  const { root, sessionId } = await restoreFixture(t);
  const head = await readFile(path.join(root, "CURRENT"));
  const file = journalPartitionPath(root, 0);
  const bytes = await readFile(file);
  await assert.rejects(PartitionJournal.open({ root, sessionId }), {
    code: "SESSION_STORAGE_CORRUPT",
  });
  assert.deepEqual(await readFile(path.join(root, "CURRENT")), head);
  assert.deepEqual(await readFile(file), bytes);
});

test("current control reads pre-extraction frames, appends, recovers an unpublished tail and replays without duplication", async (t) => {
  const { root, sessionId, sequence } = await restoreFixture(t);
  await useCurrentControl(root);
  const originalHead = await readFile(path.join(root, "CURRENT"));
  const journal = await PartitionJournal.open({ root, sessionId });
  t.after(() => journal.close());
  assert.equal(journal.head.sequence, sequence);
  assert.deepEqual(await readFile(path.join(root, "CURRENT")), originalHead);
  const request = journalRequest(journal, sequence + 1, { delta: "after-extraction" });
  const appended = await journal.append(request);
  assert.equal(appended.replayed, false);
  const body = journalPartitionPath(root, journal.head.tail.partition);
  const committed = await readFile(body);
  await journal.close();
  await appendFile(body, "unpublished interrupted write");
  const reopened = await PartitionJournal.open({ root, sessionId });
  t.after(() => reopened.close());
  assert.equal((await stat(body)).size, committed.length);
  assert.deepEqual(await readFile(body), committed);
  assert.equal((await reopened.append(request)).replayed, true);
  assert.equal(reopened.head.sequence, sequence + 1);
  const snapshot = await reopened.snapshot();
  try {
    const page = await reopened.readPage({
      snapshot,
      cursor: { partition: 0, offset: 0, sequence: 0 },
    });
    assert.deepEqual(
      page.records.map(({ request: record }) => record.payload.delta),
      ["persisted-1", "persisted-2", "persisted-3", "after-extraction"],
    );
  } finally {
    await reopened.releaseSnapshot(snapshot);
  }
});

test("current control rejects committed corruption in pre-extraction frames without rewriting the authority", async (t) => {
  const { root, sessionId } = await restoreFixture(t);
  await useCurrentControl(root);
  const head = await readFile(path.join(root, "CURRENT"));
  const file = journalPartitionPath(root, 0);
  const bytes = await readFile(file);
  bytes[bytes.length - 2] ^= 1;
  await writeFile(file, bytes);
  const journal = await PartitionJournal.open({ root, sessionId });
  t.after(() => assert.rejects(journal.close(), { code: "SESSION_STORAGE_CORRUPT" }));
  const snapshot = await journal.snapshot();
  try {
    await assert.rejects(
      journal.readPage({ snapshot, cursor: { partition: 0, offset: 0, sequence: 0 } }),
      { code: "SESSION_STORAGE_CORRUPT" },
    );
  } finally {
    await journal.releaseSnapshot(snapshot);
  }
  assert.deepEqual(await readFile(path.join(root, "CURRENT")), head);
  assert.deepEqual(await readFile(file), bytes);
});

for (const failureAt of ["open", "write", "sync", "close"]) {
  test(`partition I/O counters reflect completed operations when ${failureAt} fails`, async () => {
    const original = getFsAdapter();
    const failure = new Error(`injected ${failureAt} failure`);
    const work = { partitionOpens: 0, dataSyncs: 0, writeBytes: 0 };
    let closes = 0;
    const handle = {
      async stat() {
        return { size: 1 };
      },
      async write() {
        if (failureAt === "write") throw failure;
        return { bytesWritten: 1 };
      },
      async sync() {
        if (failureAt === "sync") throw failure;
      },
      async close() {
        closes += 1;
        if (failureAt === "close") throw failure;
      },
    };
    setFsAdapter({
      ...original,
      async open() {
        if (failureAt === "open") throw failure;
        return handle;
      },
    });
    try {
      await assert.rejects(
        journalPartitionRuntime.append("body", {
          extending: true,
          committedBytes: 1,
          buffers: [{ bytes: Buffer.from("x"), offset: 1 }],
          work,
          description: "body",
        }),
        (error) => error === failure,
      );
      assert.equal(work.partitionOpens, failureAt === "open" ? 0 : 1);
      assert.equal(work.dataSyncs, failureAt === "close" ? 1 : 0);
      assert.equal(work.writeBytes, ["sync", "close"].includes(failureAt) ? 1 : 0);
      assert.equal(closes, failureAt === "open" ? 0 : 1);
    } finally {
      setFsAdapter(original);
    }
  });
}
