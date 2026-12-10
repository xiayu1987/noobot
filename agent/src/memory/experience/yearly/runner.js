/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path } from "@noobot/path-resolver";
import { buildYearlySummaryPrompt } from "../../prompts/builders.js";
import { buildSubcategoryModelEntries } from "../model-entry-builder.js";
import { summarizeDomainBatch } from "../domain-summary-batch.js";

export async function runYearlySummaryIfNeeded({
  storage,
  invokeModel = null,
  promptI18n = {},
  fields,
  abortSignal,
  basePath = "",
  listMonthDirs,
  mergeDomainText,
  normalizeYearlySummary,
  saveYearlySummary,
  readExperienceModel,
  upsertModelEntries,
} = {}) {
  if (!basePath || typeof invokeModel !== "function") return false;
  let hasWrittenSummary = false;
  while (true) {
    const monthDirs = await listMonthDirs(basePath);
    if (monthDirs.length < 12) break;

    const targetMonths = monthDirs.slice(0, 12);
    const yearKey =
      String(targetMonths[0] || "").slice(0, 4) || new Date().toISOString().slice(0, 4);
    const mergedDomainMap = await mergeDomainText(basePath, targetMonths);
    if (!mergedDomainMap.size) break;

    const savedCount = await summarizeDomainBatch({
      abortSignal,
      basePath,
      mergedDomainMap,
      readExperienceModel,
      upsertModelEntries,
      async summarizeDomain(domainName, mergedText, knownDomain) {
        const prompt = buildYearlySummaryPrompt({
          promptI18n,
          fields,
          domainName,
          knownTreeText: JSON.stringify(knownDomain, null, 2),
          mergedText,
        });
        const output = await invokeModel({
          prompt,
          flow: "memory.experience.yearly",
          purpose: "memory_experience_yearly",
        });
        const parsedSummary = await normalizeYearlySummary(output.text, domainName, { basePath });
        const saved = await saveYearlySummary({
          basePath,
          yearKey,
          domainName: parsedSummary.domain || domainName,
          categories: parsedSummary.categories,
          createdAt: new Date().toISOString(),
          sourceMonths: targetMonths,
        });
        return saved ? buildSubcategoryModelEntries(parsedSummary, domainName) : null;
      },
    });
    if (savedCount !== mergedDomainMap.size) break;
    for (const monthKey of targetMonths) {
      await storage.removeDir(path.join(storage.monthlySummaryDir(basePath), monthKey));
    }
    hasWrittenSummary = true;
  }
  return hasWrittenSummary;
}
