/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { assertNotAborted } from "../../shared/utils/error-utils.js";

export async function summarizeDomainBatch({
  abortSignal,
  basePath,
  mergedDomainMap,
  readExperienceModel,
  upsertModelEntries,
  summarizeDomain,
}) {
  assertNotAborted(abortSignal);
  const model = await readExperienceModel(basePath);
  const entries = [];
  let savedCount = 0;
  const commit = async () => {
    if (entries.length) await upsertModelEntries(basePath, entries);
  };
  try {
    for (const [domainName, mergedText] of mergedDomainMap) {
      assertNotAborted(abortSignal);
      const knownDomain = Object.hasOwn(model, domainName) ? model[domainName] : {};
      const savedEntries = await summarizeDomain(domainName, mergedText, knownDomain);
      if (savedEntries === null) continue;
      entries.push(...savedEntries);
      savedCount += 1;
    }
  } catch (summaryError) {
    try {
      await commit();
    } catch (modelError) {
      throw new AggregateError([summaryError, modelError], "Experience summary batch failed");
    }
    throw summaryError;
  }
  await commit();
  return savedCount;
}
