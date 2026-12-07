/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { hash } from "node:crypto";
import { filePath as path } from "@noobot/path-resolver";
import { WORKSPACE_LAYOUT } from "@noobot/workspace-protocol";
import { classifyHistoricalMigrationQuarantine } from "@noobot/workspace-protocol/migration-quarantine";
import { fsLstat, fsRealpath, fsRm } from "@noobot/storage-engine/fs-adapter";
import { syncStorageDirectory, writeDurableJsonFile } from "@noobot/storage-engine/durable-file";
import {
  readQuarantineIdentity,
  readQuarantineInventory,
  withQuarantineMutation,
} from "./migration-quarantine.js";
import { readQuarantineSessionTitle } from "./quarantine-session-title.js";

async function* sessionInventory(base) {
  for await (const entry of readQuarantineInventory(base)) {
    const { file, held, relativePath, reason, quarantinePath } = entry;
    if (!reason.moved || reason.restored) continue;
    if (reason.path.startsWith(`${WORKSPACE_LAYOUT.SCOPED_ATTACH_DIR}/`)) continue;
    const record = classifyHistoricalMigrationQuarantine(reason);
    if (!record.sessionStorage) continue;
    const id = hash(
      "sha256",
      JSON.stringify([reason.kind, relativePath, reason.moveIdentity, reason.quarantinedAt]),
    );
    yield { file, held, relativePath, quarantinePath, record, id };
  }
}

async function readSessionTitle(base, held, sessionId, record) {
  if (record.deleting) return "";
  let parent;
  try {
    parent = await verifyRetainedPath(base, held);
    if (!(await fsLstat(held)).isDirectory()) return "";
    if (record.moveIdentity && (await readQuarantineIdentity(held)) !== record.moveIdentity)
      return "";
  } catch (error) {
    if (["ENOENT", "ENOTDIR", "WORKSPACE_MIGRATION_QUARANTINE_CONFLICT"].includes(error.code))
      return "";
    throw error;
  }
  return readQuarantineSessionTitle(
    path.join(parent, path.basename(held)),
    sessionId,
    record.sessionStorage.format,
  );
}

export function listQuarantinedSessions(base) {
  return withQuarantineMutation(base, async () => {
    const sessions = [];
    for await (const { held, relativePath, quarantinePath, record, id } of sessionInventory(base)) {
      const sessionId = path.basename(relativePath);
      sessions.push({
        id,
        sessionId,
        title: await readSessionTitle(base, held, sessionId, record),
        quarantinedAt: record.quarantinedAt,
        quarantinePath,
        status: record.sessionStorage.status,
        errorCode: record.error.code,
        deleting: record.deleting === true,
      });
    }
    return sessions.sort(
      (left, right) => Date.parse(right.quarantinedAt) - Date.parse(left.quarantinedAt),
    );
  });
}

async function verifyRetainedPath(base, held) {
  const root = path.join(base, WORKSPACE_LAYOUT.MIGRATION_QUARANTINE_DIR);
  const realBase = await fsRealpath(base);
  const expectedParent = path.join(realBase, path.relative(base, path.dirname(held)));
  const parent = await fsRealpath(path.dirname(held));
  const relative = path.relative(path.join(realBase, path.relative(base, root)), parent);
  if (
    path.relative(expectedParent, parent) ||
    !relative ||
    relative.split(path.sep)[0] === ".." ||
    path.isAbsolute(relative)
  )
    throw Object.assign(new Error("Invalid retained quarantine directory"), {
      code: "WORKSPACE_MIGRATION_QUARANTINE_CONFLICT",
    });
  return parent;
}

export async function deleteQuarantinedSession(base, id) {
  const entry = await withQuarantineMutation(base, async () => {
    for await (const candidate of sessionInventory(base)) {
      if (candidate.id !== id) continue;
      const { file, held, record } = candidate;
      await verifyRetainedPath(base, held);
      const identity = await readQuarantineIdentity(held);
      if (identity !== record.moveIdentity && !(record.deleting && identity === null))
        throw Object.assign(new Error("Quarantined session data has changed"), {
          code: "WORKSPACE_MIGRATION_QUARANTINE_CONFLICT",
        });
      if (!record.deleting)
        await writeDurableJsonFile(file, JSON.stringify({ ...record, deleting: true }));
      return candidate;
    }
    return null;
  });
  if (!entry) return false;

  await fsRm(entry.held, { recursive: true, force: true });
  const directory = path.dirname(entry.file);
  await syncStorageDirectory(directory);
  await withQuarantineMutation(base, async () => {
    await fsRm(entry.file);
    await syncStorageDirectory(directory);
  });
  return true;
}
