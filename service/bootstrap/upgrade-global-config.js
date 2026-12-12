/* Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { readFile, copyFile } from "node:fs/promises";
import {
  CONFIG_DOCUMENT_SCOPE,
  repairConfigDocument,
  requireConfigDocumentValues,
  upgradeConfigModelLibrary,
} from "@noobot/agent-config-protocol";
import { partitionCollectionReadMinimumBytes } from "@noobot/session-protocol/partition-journal-budget";
import { isPlainObject } from "@noobot/shared/value";

function resolveBackupKind(libraryChanged, needsReadBudget, configChanged) {
  if (libraryChanged) return "model-library";
  if (needsReadBudget) return "partition-storage";
  if (configChanged) return "config-repair";
  return null;
}

export async function upgradeGlobalConfig(source) {
  const target = await source.loadRawConfig();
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
  const { issues } = repaired.report;
  const backupKind = resolveBackupKind(report.changed, needsReadBudget, repaired.report.changed);
  if (!backupKind) return { ...report, issues };

  const filePath = source.getResolvedPath();
  await copyFile(filePath, `${filePath}.${backupKind}-${Date.now()}.bak`);
  await source.saveRawConfig(repaired.document);
  return { ...report, changed: true, issues };
}
