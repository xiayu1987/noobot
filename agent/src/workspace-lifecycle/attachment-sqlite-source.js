/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { DatabaseSync, backup } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import {
  ATTACHMENT_CATALOG,
  ATTACHMENT_CATALOG_ERROR,
  AttachmentProtocolError,
  requireAttachmentCatalogRecord,
} from "@noobot/attachment-protocol";
import { fsOpen, fsRename, fsRm } from "@noobot/storage-engine/fs-adapter";
import { syncStorageDirectory, withStorageCleanup } from "@noobot/storage-engine/durable-file";
import { filePath as path } from "@noobot/path-resolver";

function validatePendingBodies(records, pendingBodies, invalid) {
  const storageRefs = new Set(records.map((record) => record.storageRef.ref));
  const attachmentIds = new Set(records.map((record) => record.identity.attachmentId));
  for (const pending of pendingBodies) {
    if (
      typeof pending.storageRef !== "string" ||
      typeof pending.attachmentId !== "string" ||
      storageRefs.has(pending.storageRef) ||
      attachmentIds.has(pending.attachmentId)
    )
      throw invalid();
  }
}

export function readAttachmentSqliteSource(file, scope) {
  const database = new DatabaseSync(file, { readOnly: true });
  try {
    const legacy = ATTACHMENT_CATALOG.legacySqlite;
    const invalid = () => new AttachmentProtocolError(ATTACHMENT_CATALOG_ERROR.INVALID, { file });
    if (
      database.prepare("PRAGMA application_id").get().application_id !== legacy.applicationId ||
      database.prepare("PRAGMA user_version").get().user_version !== legacy.version
    )
      throw invalid();
    database.exec("BEGIN");
    const owners = database
      .prepare("SELECT sessionId, attachmentSource, migrationDigest FROM catalog")
      .all();
    const owner = owners[0];
    if (
      owners.length !== 1 ||
      owner.sessionId !== scope.sessionId ||
      owner.attachmentSource !== scope.attachmentSource
    )
      throw invalid();
    const records = database
      .prepare(
        "SELECT attachmentId, clientAttachmentId, storageRef, json FROM records ORDER BY ordinal",
      )
      .all()
      .map((row) => {
        const record = requireAttachmentCatalogRecord(JSON.parse(row.json), scope);
        if (
          record.identity.attachmentId !== row.attachmentId ||
          (record.descriptor.clientAttachmentId ?? null) !== row.clientAttachmentId ||
          record.storageRef.ref !== row.storageRef
        )
          throw invalid();
        return record;
      });
    const pendingBodies = database
      .prepare("SELECT storageRef, attachmentId FROM pending_bodies ORDER BY storageRef")
      .all()
      .map((row) => ({ ...row }));
    validatePendingBodies(records, pendingBodies, invalid);
    return { owner: { ...owner }, records, pendingBodies };
  } finally {
    database.close();
  }
}

export async function backupAttachmentSqliteSource(file, target, scope, expected) {
  const database = new DatabaseSync(file, { readOnly: true });
  const stage = `${target}.stage`;
  await withStorageCleanup(
    async () => {
      await fsRm(stage, { force: true });
      await backup(database, stage);
      const actual = readAttachmentSqliteSource(stage, scope);
      if (!isDeepStrictEqual(actual, expected))
        throw new AttachmentProtocolError(ATTACHMENT_CATALOG_ERROR.INVALID, { file: stage });
      const handle = await fsOpen(stage, "r+");
      await withStorageCleanup(
        () => handle.sync(),
        () => handle.close(),
      );
      await fsRename(stage, target);
      await syncStorageDirectory(path.dirname(target));
    },
    () => database.close(),
  );
}

export async function retireAttachmentSqliteSource(file) {
  const database = new DatabaseSync(file);
  try {
    const { busy } = database.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
    if (busy !== 0) throw new Error("Attachment SQLite source is still in use");
  } finally {
    database.close();
  }
  const handle = await fsOpen(file, "r+");
  await withStorageCleanup(
    () => handle.sync(),
    () => handle.close(),
  );
  await fsRm(`${file}-wal`, { force: true });
  await fsRm(`${file}-shm`, { force: true });
  await syncStorageDirectory(path.dirname(file));
  await fsRm(file);
}
