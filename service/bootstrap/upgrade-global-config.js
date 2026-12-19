/* Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { link, readFile, readdir, rm, writeFile } from "node:fs/promises";
import {
  publishFileExclusive,
  writeFileAtomic,
} from "@noobot/platform-compatibility/atomic-file-write";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { isMigrationCommitError } from "@noobot/shared/migration";
import {
  CONFIG_DOCUMENT_SCOPE,
  repairConfigDocument,
  requireConfigDocumentValues,
  upgradeConfigModelLibrary,
} from "@noobot/agent-config-protocol";
import { partitionCollectionReadMinimumBytes } from "@noobot/session-protocol/partition-journal-budget";
import { isPlainObject } from "@noobot/shared/value";

const kinds = { model: "model-library", storage: "partition-storage", repair: "config-repair" };

function resolveBackupKind(libraryChanged, needsReadBudget, configChanged) {
  if (libraryChanged) return kinds.model;
  if (needsReadBudget) return kinds.storage;
  if (configChanged) return kinds.repair;
  return null;
}

async function latestBackup(file) {
  const directory = path.dirname(file);
  const prefix = `${path.basename(file)}.`;
  const pattern = new RegExp(`^(${Object.values(kinds).join("|")})-([0-9]+)\\.bak$`);
  let latest;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.startsWith(prefix)) continue;
    const match = pattern.exec(entry.name.slice(prefix.length));
    if (match && (!latest || Number(match[2]) > latest.time)) {
      latest = { time: Number(match[2]), file: path.join(directory, entry.name) };
    }
  }
  return latest;
}

async function preserveUpgradeSource(file, kind, original) {
  const content = await readFile(file);
  if (!isDeepStrictEqual(JSON.parse(content.toString()), original)) {
    throw new Error("Global configuration changed during upgrade planning");
  }
  const latest = await latestBackup(file);
  if (latest && content.equals(await readFile(latest.file))) return content;
  const time = latest ? Math.max(Date.now(), latest.time + 1) : Date.now();
  await writeFileAtomic({
    filePath: `${file}.${kind}-${time}.bak`,
    content,
    writeFile: (temporary, bytes) =>
      writeFile(temporary, bytes, { mode: 0o600, flag: "wx", flush: true }),
    rename: (temporary, target) => publishFileExclusive(temporary, target, { link, remove: rm }),
    remove: rm,
  });
  return content;
}

export async function recoverUnreadableConfig(source, approval, validate) {
  const file = source.getResolvedPath();
  let original;
  try {
    original = await readFile(file);
    JSON.parse(original.toString());
    return null;
  } catch (error) {
    if (!(error instanceof SyntaxError) && error.code !== "ENOENT") throw error;
  }
  const latest = await latestBackup(file);
  if (!latest) return { restored: false };
  const backup = await readFile(latest.file);
  const { document } = upgradeConfigModelLibrary(JSON.parse(backup.toString()));
  await validate(document);
  const digest = createHash("sha256");
  digest.update(JSON.stringify([original?.length, latest.file]));
  if (original) digest.update(original);
  digest.update(backup);
  const fingerprint = digest.digest("hex");
  if (approval !== fingerprint) return { restored: false, fingerprint };
  if (original) {
    if (!original.equals(await readFile(file))) {
      throw new Error("Global configuration changed during recovery");
    }
    await writeFile(`${file}.damaged-${randomUUID()}`, original, {
      flag: "wx",
      mode: 0o600,
      flush: true,
    });
  }
  await source.saveRawConfig(document, { createOnly: !original, expectedContent: original });
  return { restored: true };
}

async function planUpgrade(target) {
  const { document, report } = upgradeConfigModelLibrary(target);
  const storage = document.partitionSessionStorage;
  const limits = storage?.journalLimits;
  const needsReadBudget = isPlainObject(limits) && !Object.hasOwn(limits, "queryReadBytes");

  const baseValues = JSON.parse(
    await readFile(new URL("../config/global.config.example.json", import.meta.url), "utf8"),
  );
  let upgraded = document;
  if (needsReadBudget) {
    const defaultReadBytes = baseValues.partitionSessionStorage.journalLimits.queryReadBytes;
    const queryReadBytes = Math.max(defaultReadBytes, partitionCollectionReadMinimumBytes(limits));
    const partitionSessionStorage = { ...storage, journalLimits: { ...limits, queryReadBytes } };
    requireConfigDocumentValues({ partitionSessionStorage });
    upgraded = { ...document, partitionSessionStorage };
  }

  const repaired = repairConfigDocument({
    scope: CONFIG_DOCUMENT_SCOPE.GLOBAL,
    baseValues,
    target: upgraded,
  });
  const backupKind = resolveBackupKind(report.changed, needsReadBudget, repaired.report.changed);
  return { repaired, report, backupKind };
}

export async function upgradeGlobalConfig(source) {
  const original = await source.loadRawConfig();
  const { repaired, report, backupKind } = await planUpgrade(original);
  const { issues } = repaired.report;
  if (!backupKind) return { ...report, issues };

  const filePath = source.getResolvedPath();
  try {
    const expectedContent = await preserveUpgradeSource(filePath, backupKind, original);
    await source.saveRawConfig(repaired.document, { expectedContent });
  } catch (error) {
    if (!isMigrationCommitError(error)) throw error;
    if (!isDeepStrictEqual(original, await source.loadRawConfig())) throw error;
    const deferred = source.deferUpgradeCommit(repaired.document, error);
    return { ...report, changed: false, issues: [...issues, deferred] };
  }
  return { ...report, changed: true, issues };
}
