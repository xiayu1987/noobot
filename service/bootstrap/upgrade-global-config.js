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

export async function upgradeGlobalConfig(source) {
  const target = await source.loadRawConfig();
  const { document, report } = upgradeConfigModelLibrary(target);
  const storage = document.partitionSessionStorage;
  const limits = storage?.journalLimits;
  const needsReadBudget = isPlainObject(limits) && !Object.hasOwn(limits, "queryReadBytes");
  if (!report.changed && !needsReadBudget) return report;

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

  let issues = report.issues;
  if (report.changed) {
    const repaired = repairConfigDocument({
      scope: CONFIG_DOCUMENT_SCOPE.GLOBAL,
      baseValues,
      target: upgraded,
    });
    upgraded = repaired.document;
    issues = repaired.report.issues;
  }
  const filePath = source.getResolvedPath();
  const backupKind = report.changed ? "model-library" : "partition-storage";
  await copyFile(filePath, `${filePath}.${backupKind}-${Date.now()}.bak`);
  await source.saveRawConfig(upgraded);
  return { ...report, changed: true, issues };
}
