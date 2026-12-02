/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { WORKSPACE_LAYOUT, WORKSPACE_LAYOUT_VERSION } from "@noobot/workspace-protocol";
import { ATTACHMENT_CATALOG, ATTACHMENT_CATALOG_ERROR } from "@noobot/attachment-protocol";
import { readAttachmentRecords } from "../src/artifacts/index-manager.js";
import {
  legacyAttachmentScopeIndexPath,
  sqliteAttachmentScopeIndexPath,
  attachmentScopeIndexPath,
} from "../src/artifacts/service/attachment-storage-layout.js";
import { readAttachmentSqliteSource } from "../src/workspace-lifecycle/attachment-sqlite-source.js";
import { withAttachmentCatalog } from "../src/artifacts/attachment-catalog.js";
import { toPersistedAttachmentRecord } from "../src/artifacts/service/persisted-record-adapter.js";
import { getFsAdapter, setFsAdapter } from "@noobot/storage-engine/fs-adapter";
import { upgradeAttachmentCatalogs } from "../src/workspace-lifecycle/attachment-catalog-upgrade.js";
import {
  resolveWorkspaceBackupBase,
  upgradeWorkspaceLayout,
} from "../src/workspace-lifecycle/sections.js";
import { acquireWorkspaceStorageLock } from "../src/workspace-lifecycle/workspace-storage-lock.js";
import { createTestPartitionStorageBudget } from "./helpers/partition-journal-cases.js";

test("v45 verifies the catalog on restart before retiring the source index", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "attachment-catalog-upgrade-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const base = join(root, "u1");
  const backupBase = resolveWorkspaceBackupBase(base);
  const scope = { sessionId: "s1", attachmentSource: "user" };
  const legacy = legacyAttachmentScopeIndexPath(base, scope);
  const layout = join(base, WORKSPACE_LAYOUT.LAYOUT_STATE_FILE);
  const path = join(dirname(legacy), "body.txt");
  await mkdir(dirname(legacy), { recursive: true });
  await writeFile(path, "body");
  await writeFile(layout, JSON.stringify({ version: 44 }));
  const timestamp = "2026-01-01T00:00:00.000Z";
  const legacyRecord = toPersistedAttachmentRecord(base, {
    ...scope,
    attachmentId: "a1",
    name: "body.txt",
    path,
    mimeType: "text/plain",
    size: 4,
    relations: [],
    createdAt: timestamp,
    updatedAt: timestamp,
  });
  const raw = JSON.stringify({ ...scope, updatedAt: timestamp, attachments: { a1: legacyRecord } });
  await writeFile(legacy, raw);
  const upgrade = (signal) =>
    upgradeWorkspaceLayout({
      base,
      backupBase,
      created: false,
      scopedSessionRoots: [],
      targetStorageBudget: createTestPartitionStorageBudget(),
      signal,
    });
  const shared = await acquireWorkspaceStorageLock(root);
  try {
    await assert.rejects(upgrade(AbortSignal.timeout(100)), { name: "TimeoutError" });
    assert.equal(JSON.parse(await readFile(layout, "utf8")).version, 44);
    assert.equal(await readFile(legacy, "utf8"), raw);
  } finally {
    await shared.close();
  }
  const adapter = getFsAdapter();
  const remove = adapter.rm.bind(adapter);
  const failure = Object.assign(new Error("interrupted before source retirement"), { code: "EIO" });
  setFsAdapter({
    ...adapter,
    rm: (target, options) => {
      if (target === legacy) throw failure;
      return remove(target, options);
    },
  });
  let interrupted;
  try {
    [interrupted] = await upgrade();
  } finally {
    setFsAdapter(adapter);
  }
  assert.equal(interrupted.failed.code, "EIO");
  assert.equal(JSON.parse(await readFile(layout, "utf8")).version, 44);
  assert.equal(await readFile(legacy, "utf8"), raw);
  await assert.rejects(readAttachmentRecords(base, scope, ["a1"]), {
    code: ATTACHMENT_CATALOG_ERROR.UPGRADE_REQUIRED,
  });
  const [completed, partition] = await upgrade();
  assert.equal(completed.failed, undefined, JSON.stringify(completed));
  assert.deepEqual(completed.result, { migrated: 1 });
  assert.equal(partition.failed, undefined, JSON.stringify(partition));
  assert.equal(JSON.parse(await readFile(layout, "utf8")).version, WORKSPACE_LAYOUT_VERSION);
  await assert.rejects(stat(legacy), { code: "ENOENT" });
  assert.equal(await readFile(join(backupBase, relative(base, legacy)), "utf8"), raw);
  const [record] = await readAttachmentRecords(base, scope, ["a1"]);
  assert.equal(record.path, path);
  assert.equal(record.size, 4);
  assert.equal(await readFile(record.path, "utf8"), "body");
  assert.deepEqual(await upgrade(), []);
  assert.deepEqual(await upgradeAttachmentCatalogs({ base, backupBase, onSessionProcessed() {} }), {
    migrated: 0,
  });
});

for (const boundary of ["backup", "publication", "retirement"]) {
  test(`v55 migrates WAL records and pending bodies after interruption at ${boundary}`, async (t) => {
    const root = await mkdtemp(join(tmpdir(), "attachment-sqlite-upgrade-"));
    t.after(() => rm(root, { recursive: true, force: true }));
    const base = join(root, "u1");
    const scope = { sessionId: "s1", attachmentSource: "user" };
    const file = sqliteAttachmentScopeIndexPath(base, scope);
    const target = attachmentScopeIndexPath(base, scope);
    const backupBase = resolveWorkspaceBackupBase(base);
    const backup = join(backupBase, relative(base, file));
    await mkdir(dirname(file), { recursive: true });
    const records = ["z", "a"].map((attachmentId) =>
      toPersistedAttachmentRecord(base, {
        ...scope,
        attachmentId,
        clientAttachmentId: `client-${attachmentId}`,
        name: `${attachmentId}.txt`,
        path: join(dirname(file), `${attachmentId}.txt`),
        mimeType: "text/plain",
        size: 1,
        relations: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      }),
    );
    const pendingBodies = [
      {
        attachmentId: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
        storageRef: "runtime/attach/scoped/s1/user/7c9e6679-7425-40de-944b-e07fc1f90ae7.txt",
      },
    ];
    const child = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `
      import { DatabaseSync } from "node:sqlite";
      import { writeSync } from "node:fs";
      const [file, raw, pending, protocol] = process.argv.slice(1);
      const legacy = JSON.parse(protocol);
      const db = new DatabaseSync(file);
      db.exec(\`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
        PRAGMA application_id=\${legacy.applicationId}; PRAGMA user_version=\${legacy.version};
        CREATE TABLE catalog (sessionId TEXT, attachmentSource TEXT, migrationDigest TEXT);
        CREATE TABLE records (ordinal INTEGER PRIMARY KEY, attachmentId TEXT UNIQUE, clientAttachmentId TEXT UNIQUE, storageRef TEXT UNIQUE, json TEXT);
        CREATE TABLE pending_bodies (storageRef TEXT PRIMARY KEY, attachmentId TEXT UNIQUE);
        INSERT INTO catalog VALUES ('s1','user',NULL);\`);
      for (const record of JSON.parse(raw)) db.prepare('INSERT INTO records (attachmentId,clientAttachmentId,storageRef,json) VALUES (?,?,?,?)')
        .run(record.identity.attachmentId,record.descriptor.clientAttachmentId,record.storageRef.ref,JSON.stringify(record));
      for (const entry of JSON.parse(pending)) db.prepare('INSERT INTO pending_bodies VALUES (?,?)').run(entry.storageRef,entry.attachmentId);
      writeSync(1, "wal-written");
      process.kill(process.pid, 'SIGKILL');
    `,
        file,
        JSON.stringify(records),
        JSON.stringify(pendingBodies),
        JSON.stringify(ATTACHMENT_CATALOG.legacySqlite),
      ],
      { encoding: "utf8", timeout: 10000 },
    );
    assert.ifError(child.error);
    assert.equal(child.stdout, "wal-written", child.stderr);
    assert.deepEqual(
      { status: child.status, signal: child.signal },
      process.platform === "win32"
        ? { status: 1, signal: null }
        : { status: null, signal: "SIGKILL" },
      child.stderr,
    );
    assert.ok((await stat(`${file}-wal`)).size > 0);
    const snapshot = readAttachmentSqliteSource(file, scope);
    const adapter = getFsAdapter();
    let fired = false;
    const failure = Object.assign(new Error(`interrupted at ${boundary}`), { code: "EIO" });
    setFsAdapter({
      ...adapter,
      rename: async (from, to) => {
        await adapter.rename(from, to);
        if (
          !fired &&
          ((boundary === "backup" && to === backup) ||
            (boundary === "publication" && to === target))
        ) {
          fired = true;
          throw failure;
        }
      },
      rm: async (entry, ...options) => {
        if (!fired && boundary === "retirement" && entry === file) {
          fired = true;
          throw failure;
        }
        return adapter.rm(entry, ...options);
      },
    });
    const upgrade = () => upgradeAttachmentCatalogs({ base, backupBase, onSessionProcessed() {} });
    try {
      await assert.rejects(upgrade(), { code: "EIO" });
    } finally {
      setFsAdapter(adapter);
    }
    assert.ok(fired);
    assert.deepEqual(readAttachmentSqliteSource(file, scope), snapshot);
    await assert.rejects(readAttachmentRecords(base, scope, ["z"]), {
      code: ATTACHMENT_CATALOG_ERROR.UPGRADE_REQUIRED,
    });
    const restarted = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        `
      import "@noobot/shared/testing/runtime-params";
      import { upgradeAttachmentCatalogs } from ${JSON.stringify(new URL("../src/workspace-lifecycle/attachment-catalog-upgrade.js", import.meta.url).href)};
      const [base, backupBase] = process.argv.slice(1);
      const result = await upgradeAttachmentCatalogs({ base, backupBase, onSessionProcessed() {} });
      process.stdout.write(JSON.stringify(result));
    `,
        base,
        backupBase,
      ],
      { encoding: "utf8", timeout: 10000 },
    );
    assert.ifError(restarted.error);
    assert.equal(restarted.status, 0, restarted.stderr);
    assert.deepEqual(JSON.parse(restarted.stdout), { migrated: 1 });
    assert.deepEqual(readAttachmentSqliteSource(backup, scope), snapshot);
    for (const source of [file, `${file}-wal`, `${file}-shm`])
      await assert.rejects(stat(source), { code: "ENOENT" });
    await withAttachmentCatalog(
      target,
      { basePath: base, scope, writable: false },
      async (catalog) => {
        assert.deepEqual(
          (await catalog.list()).map((record) => record.attachmentId),
          ["z", "a"],
        );
        assert.deepEqual(await catalog.pendingBodies(), pendingBodies);
        assert.equal((await catalog.readClient("client-a")).attachmentId, "a");
      },
    );
    assert.deepEqual(await upgrade(), { migrated: 0 });
  });
}
