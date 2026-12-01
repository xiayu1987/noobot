/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { readFile, readdir } from "node:fs/promises";
import { createHash } from "node:crypto";
import { filePath as path } from "@noobot/path-resolver";
import { WORKSPACE_LAYOUT } from "@noobot/workspace-protocol";
import {
  classifyHistoricalMigrationQuarantine,
  normalizeMigrationQuarantinePath,
  readWorkspaceMigrationQuarantineRecord,
} from "@noobot/workspace-protocol/migration-quarantine";
import { fsLstat, fsRename, fsRm } from "@noobot/storage-engine/fs-adapter";
import { sessionMutationCoordinator } from "../session/session-mutation-coordinator.js";
import {
  durableJsonPublicationTarget,
  ensureDurableStorageDirectory,
  syncStorageDirectory,
  withStorageCleanup,
  writeDurableJsonFile,
} from "@noobot/storage-engine/durable-file";

const REASON_SUFFIX = ".reason.json";

export function withQuarantineMutation(base, operation) {
  const root = path.join(base, WORKSPACE_LAYOUT.MIGRATION_QUARANTINE_DIR);
  return sessionMutationCoordinator.run(`${root}.lock`, operation);
}

function describeError(error) {
  return {
    code: String(error?.code || ""),
    message: String(error?.message || error || ""),
    ...(error?.details ? { details: error.details } : {}),
  };
}

export async function quarantineMigrationUnit({
  base,
  kind,
  relativePath,
  error,
  move = false,
  sessionStorage,
}) {
  const quarantineRoot = quarantineOwnerRoot(base, kind);
  const normalizedPath = normalizeMigrationQuarantinePath(relativePath);
  const original = path.join(base, normalizedPath);
  const moveIdentity = move ? await readQuarantineIdentity(original) : undefined;
  if (moveIdentity === null) throw quarantineMissing(original);
  const quarantineId =
    sessionStorage === undefined
      ? undefined
      : createHash("sha256").update(`${normalizedPath}\0${moveIdentity}`).digest("hex");
  const target = path.join(quarantineRoot, quarantineId ?? normalizedPath);
  await ensureDurableStorageDirectory(path.dirname(target));
  const reasonPath = `${target}${REASON_SUFFIX}`;
  if (move && (await readQuarantineIdentity(target)) !== null) throw quarantineConflict(target);
  const reason = readWorkspaceMigrationQuarantineRecord({
    kind,
    path: normalizedPath,
    moved: move,
    quarantinedAt: new Date().toISOString(),
    error: describeError(error),
    ...(moveIdentity === undefined ? {} : { moveIdentity }),
    ...(sessionStorage === undefined ? {} : { sessionStorage }),
    ...(quarantineId === undefined ? {} : { quarantineId }),
  });
  await writeDurableJsonFile(reasonPath, `${JSON.stringify(reason, null, 2)}\n`);
  if (move) await moveQuarantineEntry(original, target);
  return {
    path: normalizedPath,
    quarantinePath: workspaceRelativePath(base, move ? target : reasonPath),
    error: reason.error,
    ...(reason.sessionStorage === undefined ? {} : { sessionStorage: reason.sessionStorage }),
  };
}

async function readEntries(directory) {
  try {
    return await readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}

function quarantineOwnerRoot(base, kind) {
  if (normalizeMigrationQuarantinePath(kind) !== path.basename(kind))
    throw quarantineConflict(kind);
  return path.join(base, WORKSPACE_LAYOUT.MIGRATION_QUARANTINE_DIR, kind);
}

async function readQuarantineRecords({ base, kind, staged }) {
  const root = quarantineOwnerRoot(base, kind);
  const directories = [root];
  const records = [];
  for (const directory of directories) {
    const entries = await readEntries(directory);
    const { receipts, held } = await readDirectoryReceipts({ root, kind, directory, entries });
    records.push(...receipts);
    const receiptFiles = new Set(receipts.map(({ file }) => file));
    for (const entry of entries) {
      const file = path.join(directory, entry.name);
      if (held.has(file) || receiptFiles.has(file)) continue;
      const target = durableJsonPublicationTarget(entry.name);
      if (entry.isFile() && target?.endsWith(REASON_SUFFIX)) staged?.push(file);
      else if (entry.isDirectory()) directories.push(file);
      else throw quarantineBlocked(base, [file]);
    }
  }
  return records.sort((left, right) => left.file.localeCompare(right.file));
}

async function readDirectoryReceipts({ root, kind, directory, entries }) {
  const receipts = [];
  const heldPaths = new Set();
  const candidates = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(REASON_SUFFIX))
    .sort((left, right) => right.name.length - left.name.length);
  for (const entry of candidates) {
    const file = path.join(directory, entry.name);
    if (heldPaths.has(file)) continue;
    const held = file.slice(0, -REASON_SUFFIX.length);
    const reason = await readQuarantineReason(file);
    const relativePath = reason.path;
    if (reason.kind !== kind || path.join(root, reason.quarantineId ?? relativePath) !== held)
      throw quarantineConflict(file);
    receipts.push({ file, held, relativePath, reason });
    if (reason.moved && !reason.restored) heldPaths.add(held);
  }
  return { receipts, held: heldPaths };
}

async function readQuarantineReason(file) {
  try {
    return readWorkspaceMigrationQuarantineRecord(JSON.parse(await readFile(file, "utf8")));
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError)
      throw Object.assign(quarantineConflict(file), { cause: error });
    throw error;
  }
}

function workspaceRelativePath(base, target) {
  return normalizeMigrationQuarantinePath(path.relative(base, target));
}

export async function readQuarantineIdentity(file) {
  try {
    const { dev, ino } = await fsLstat(file, { bigint: true });
    return `${dev}:${ino}`;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function quarantineConflict(destination) {
  return Object.assign(new Error(`Quarantine move cannot establish ownership of: ${destination}`), {
    code: "WORKSPACE_MIGRATION_QUARANTINE_CONFLICT",
    details: { destination },
  });
}

function quarantineMissing(file) {
  return Object.assign(new Error(`Missing quarantine source: ${file}`), { code: "ENOENT" });
}

async function syncMoveDirectories(from, to) {
  const directories = new Set([path.dirname(from), path.dirname(to)]);
  for (const directory of directories) await syncStorageDirectory(directory);
}

async function moveQuarantineEntry(from, to) {
  await fsRename(from, to);
  await syncMoveDirectories(from, to);
}

async function restoreQuarantinedEntry(reasonPath, reason, original) {
  const held = reasonPath.slice(0, -REASON_SUFFIX.length);
  const originalIdentity = await readQuarantineIdentity(original);
  const heldIdentity = await readQuarantineIdentity(held);
  if (heldIdentity === null) {
    if (originalIdentity === null) throw quarantineMissing(held);
    if (originalIdentity !== reason.moveIdentity) throw quarantineConflict(original);
    await syncMoveDirectories(held, original);
    return;
  }
  if (originalIdentity !== null) throw quarantineConflict(original);
  if (reason.moveIdentity !== heldIdentity) throw quarantineConflict(held);
  await ensureDurableStorageDirectory(path.dirname(original));
  await moveQuarantineEntry(held, original);
}

export async function restoreQuarantinedUnits({ base, kind, released }) {
  for (const { file, relativePath, reason } of await readQuarantineRecords({ base, kind })) {
    if (reason.deleting) throw quarantineConflict(file);
    if (reason.moved && reason.restored !== true) {
      await restoreQuarantinedEntry(file, reason, path.join(base, relativePath));
    }
    if (reason.restored !== true)
      await writeDurableJsonFile(file, JSON.stringify({ ...reason, restored: true }));
    released.push(relativePath);
  }
}

export async function completeQuarantineRestores({ base, kind }) {
  const staged = [];
  for (const { file, reason } of await readQuarantineRecords({ base, kind, staged })) {
    if (reason.restored !== true) continue;
    await fsRm(file);
    await syncStorageDirectory(path.dirname(file));
  }
  for (const file of staged) {
    await fsRm(file);
    await syncStorageDirectory(path.dirname(file));
  }
}

export async function* readQuarantineInventory(base) {
  const quarantineRoot = path.join(base, WORKSPACE_LAYOUT.MIGRATION_QUARANTINE_DIR);
  const owners = (await readEntries(quarantineRoot)).sort((a, b) => a.name.localeCompare(b.name));
  for (const owner of owners) {
    if (!owner.isDirectory())
      throw quarantineBlocked(base, [path.join(quarantineRoot, owner.name)]);
    for (const entry of await readQuarantineRecords({ base, kind: owner.name })) {
      const { file, held, reason } = entry;
      yield {
        ...entry,
        quarantinePath: workspaceRelativePath(base, reason.moved && !reason.restored ? held : file),
      };
    }
  }
}

export async function listQuarantinedUnits({ base }) {
  const units = [];
  for await (const { reason, quarantinePath } of readQuarantineInventory(base)) {
    units.push({ ...reason, quarantinePath });
  }
  return units;
}

function quarantineBlocked(base, files) {
  return Object.assign(
    new Error("Resolve workspace migration quarantines before using partition storage"),
    {
      code: "SESSION_STORAGE_UPGRADE_BLOCKED",
      details: { quarantinePaths: files.map((file) => path.relative(base, file)) },
    },
  );
}

export function assertWorkspaceQuarantineEmpty(base) {
  return withQuarantineMutation(base, () => assertRetainedQuarantines(base));
}

async function assertRetainedQuarantines(base) {
  const directories = new Set();
  return withStorageCleanup(
    async () => {
      for await (const { file, held, reason: stored } of readQuarantineInventory(base)) {
        const record = classifyHistoricalMigrationQuarantine(stored);
        if (record.sessionStorage === undefined)
          throw quarantineBlocked(base, [stored.moved && !stored.restored ? held : file]);
        if (record !== stored) {
          await writeDurableJsonFile(file, `${JSON.stringify(record, null, 2)}\n`);
        }
        if (record.moved && !record.restored && !record.deleting)
          await completeSessionStorageQuarantine(base, held, record, directories);
      }
    },
    async () => {
      for (const directory of directories) await syncStorageDirectory(directory);
    },
  );
}

async function completeSessionStorageQuarantine(base, held, record, directories) {
  const original = path.join(base, record.path);
  const heldIdentity = await readQuarantineIdentity(held);
  if (heldIdentity === record.moveIdentity) {
    directories.add(path.dirname(held));
  } else if (
    heldIdentity === null &&
    (await readQuarantineIdentity(original)) === record.moveIdentity
  ) {
    await fsRename(original, held);
    directories.add(path.dirname(original));
    directories.add(path.dirname(held));
  } else throw quarantineConflict(held);
}

export async function listWorkspaceBackups({ base }) {
  try {
    const entries = await readdir(path.join(base, WORKSPACE_LAYOUT.WORKSPACE_BACKUPS_DIR), {
      withFileTypes: true,
    });
    return entries
      .filter((entry) => entry.isDirectory())
      .map((entry) =>
        normalizeMigrationQuarantinePath(`${WORKSPACE_LAYOUT.WORKSPACE_BACKUPS_DIR}/${entry.name}`),
      )
      .sort();
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}
