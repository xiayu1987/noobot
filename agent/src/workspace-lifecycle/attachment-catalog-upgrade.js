/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { hash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { filePath as path } from "@noobot/path-resolver";
import {
  ATTACHMENT_CATALOG_ERROR,
  AttachmentProtocolError,
  parsePersistedAttachmentIndex,
} from "@noobot/attachment-protocol";
import { fsLstat, fsReadFile, fsReaddir, fsRm } from "@noobot/storage-engine/fs-adapter";
import {
  ensureDurableStorageDirectory,
  syncStorageDirectory,
  writeDurableJsonFile,
} from "@noobot/storage-engine/durable-file";
import { publishAttachmentCatalog, recoverAttachmentScope } from "../artifacts/index-manager.js";
import { withAttachmentCatalog } from "../artifacts/attachment-catalog.js";
import {
  attachScopedRoot,
  attachmentScopeIndexPath,
  decodeAttachmentStorageSegment,
  legacyAttachmentScopeIndexPath,
  sqliteAttachmentScopeIndexPath,
} from "../artifacts/service/attachment-storage-layout.js";
import { fromPersistedAttachmentRecord } from "../artifacts/service/persisted-record-adapter.js";
import {
  readAttachmentSqliteSource,
  backupAttachmentSqliteSource,
  retireAttachmentSqliteSource,
} from "./attachment-sqlite-source.js";

async function listDirectories(directory) {
  try {
    const entries = await fsReaddir(directory, { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory());
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

async function readLegacyIndex(file) {
  try {
    const info = await fsLstat(file);
    if (!info.isFile())
      throw new AttachmentProtocolError(ATTACHMENT_CATALOG_ERROR.INVALID, { file });
    return await fsReadFile(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function verifyCatalog(basePath, scope, { records, pendingBodies, digest }) {
  const file = attachmentScopeIndexPath(basePath, scope);
  const expected = new Map(
    records.map((record) => [
      record.identity.attachmentId,
      fromPersistedAttachmentRecord(basePath, record),
    ]),
  );
  await withAttachmentCatalog(file, { basePath, scope, writable: false }, async (catalog) => {
    const actual = await catalog.list();
    const pending = await catalog.pendingBodies();
    const orderPending = (entries) =>
      [...entries].sort((a, b) => a.storageRef.localeCompare(b.storageRef));
    if (
      catalog.migrationDigest !== digest ||
      actual.length !== expected.size ||
      !isDeepStrictEqual(
        actual.map((record) => record.attachmentId),
        [...expected.keys()],
      ) ||
      !isDeepStrictEqual(orderPending(pending), orderPending(pendingBodies)) ||
      !actual.every((record) => isDeepStrictEqual(record, expected.get(record.attachmentId)))
    )
      throw new AttachmentProtocolError(ATTACHMENT_CATALOG_ERROR.INVALID, { file });
  });
  await syncStorageDirectory(path.dirname(file));
}

async function ensureCatalog(basePath, scope, { records, pendingBodies, digest }) {
  const file = attachmentScopeIndexPath(basePath, scope);
  let hasCatalog;
  try {
    const info = await fsLstat(file);
    if (!info.isDirectory())
      throw new AttachmentProtocolError(ATTACHMENT_CATALOG_ERROR.INVALID, { file });
    hasCatalog = true;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    hasCatalog = false;
  }
  if (!hasCatalog)
    await publishAttachmentCatalog(basePath, scope, {
      records,
      pendingBodies,
      migrationDigest: digest,
    });
  await verifyCatalog(basePath, scope, { records, pendingBodies, digest });
}

async function* walkAttachmentScopes(base) {
  const scopedRoot = attachScopedRoot(base);
  for (const session of await listDirectories(scopedRoot)) {
    for (const source of await listDirectories(path.join(scopedRoot, session.name))) {
      yield {
        sessionId: decodeAttachmentStorageSegment(session.name, "sessionId"),
        attachmentSource: decodeAttachmentStorageSegment(source.name, "attachmentSource"),
      };
    }
  }
}

export async function recoverWorkspaceAttachmentCatalogs(base) {
  for await (const scope of walkAttachmentScopes(base)) await recoverAttachmentScope(base, scope);
}

async function upgradeAttachmentScope(base, backupBase, scope) {
  const legacy = legacyAttachmentScopeIndexPath(base, scope);
  const raw = await readLegacyIndex(legacy);
  const sqlite = sqliteAttachmentScopeIndexPath(base, scope);
  let hasSqlite;
  try {
    const info = await fsLstat(sqlite);
    if (!info.isFile())
      throw new AttachmentProtocolError(ATTACHMENT_CATALOG_ERROR.INVALID, { file: sqlite });
    hasSqlite = true;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    hasSqlite = false;
  }
  if (raw !== null && hasSqlite)
    throw new AttachmentProtocolError(ATTACHMENT_CATALOG_ERROR.INVALID, { file: sqlite });
  if (raw === null && !hasSqlite) return false;
  const source = hasSqlite ? sqlite : legacy;
  const snapshot = hasSqlite
    ? readAttachmentSqliteSource(sqlite, scope)
    : {
        records: Object.values(parsePersistedAttachmentIndex(JSON.parse(raw), scope).attachments),
        pendingBodies: [],
      };
  const digest = hash("sha256", hasSqlite ? JSON.stringify(snapshot) : raw);
  const backup = path.join(backupBase, path.relative(base, source));
  await ensureDurableStorageDirectory(path.dirname(backup));
  if (hasSqlite) await backupAttachmentSqliteSource(sqlite, backup, scope, snapshot);
  else {
    await writeDurableJsonFile(backup, raw);
    if ((await fsReadFile(backup, "utf8")) !== raw)
      throw new AttachmentProtocolError(ATTACHMENT_CATALOG_ERROR.INVALID, { file: backup });
  }
  await ensureCatalog(base, scope, { ...snapshot, digest });
  if (hasSqlite) await retireAttachmentSqliteSource(sqlite);
  else await fsRm(legacy);
  await syncStorageDirectory(path.dirname(source));
  return true;
}

export async function upgradeAttachmentCatalogs({ base, backupBase, onSessionProcessed }) {
  let migrated = 0;
  for await (const scope of walkAttachmentScopes(base)) {
    if (!(await upgradeAttachmentScope(base, backupBase, scope))) continue;
    migrated += 1;
    onSessionProcessed();
  }
  return { migrated };
}
