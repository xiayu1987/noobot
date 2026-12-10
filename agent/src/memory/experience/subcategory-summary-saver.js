/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path } from "@noobot/path-resolver";
import { sanitizeFileName } from "@noobot/memory-protocol/text";
import {
  buildExperiencePatchSchema,
  resolveExperienceDocumentSegments,
} from "@noobot/memory-protocol/experience/schema";
import { renderSectionLines } from "../utils/format.js";

function createSummaryRenderer({ schema, createdAt, sourceKeys }) {
  const sourceLine = `${schema.sourceLabel}：${(Array.isArray(sourceKeys) ? sourceKeys : []).join(", ")}`;
  const sectionLayout = { blankLineAfterSection: true };
  return (subcategory) =>
    [
      `${schema.timeLabel}：${createdAt || new Date().toISOString()}`,
      sourceLine,
      "",
      ...renderSectionLines(subcategory, schema, sectionLayout),
    ].join("\n");
}

export async function saveSubcategoryDomainSummary({
  schemaKey = "",
  storage,
  periodKey = "",
  periodDir,
  domainName = "",
  categories = [],
  createdAt = "",
  sourceKeys = [],
  fields,
  locale,
} = {}) {
  const schema = buildExperiencePatchSchema(schemaKey, fields, locale);
  const safeDomainName = sanitizeFileName(domainName, "");
  if (!safeDomainName || !Array.isArray(categories) || !categories.length) return false;

  const renderSummary = createSummaryRenderer({ schema, createdAt, sourceKeys });
  const preparedDirectories = new Set();
  async function saveCategory(category) {
    const safeCategoryName = sanitizeFileName(category?.category, "");
    if (!safeCategoryName) return;
    const subcategories = Array.isArray(category?.subcategories) ? category.subcategories : [];
    for (const subcategory of subcategories) {
      const safeSubcategoryName = sanitizeFileName(subcategory?.subcategory, "");
      if (!safeSubcategoryName) continue;
      const filePath = path.join(
        periodDir,
        periodKey,
        ...resolveExperienceDocumentSegments(schemaKey, {
          domain: safeDomainName,
          category: safeCategoryName,
          subcategory: safeSubcategoryName,
        }),
      );
      const directory = path.dirname(filePath);
      if (!preparedDirectories.has(directory)) {
        await storage.ensureDir(directory);
        preparedDirectories.add(directory);
      }
      const block = renderSummary(subcategory);
      await storage.appendMemoryDocument(schema.documentKind, filePath, block);
    }
  }
  for (const category of categories) await saveCategory(category);
  return preparedDirectories.size > 0;
}
