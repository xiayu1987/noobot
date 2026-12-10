/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { sanitizeFileName } from "@noobot/memory-protocol/text";
import {
  parseExperienceModelText,
  renderExperienceModelText,
} from "@noobot/memory-protocol/experience/model-text";

export async function readExperienceModel(storage, basePath = "") {
  if (!basePath) return {};
  return parseExperienceModelText(
    await storage.readText(storage.experienceModelPath(basePath), ""),
  );
}

export async function updateExperienceModel(storage, basePath, entries) {
  if (!basePath) return false;
  const modelPath = storage.experienceModelPath(basePath);
  return storage.updateText(modelPath, (existing) => {
    const model = parseExperienceModelText(existing);
    if (!mergeExperienceModelEntries(model, entries)) return null;
    return renderExperienceModelText(model);
  });
}

function mergeExperienceModelEntries(tree, entries) {
  let changed = false;
  for (const entry of Array.isArray(entries) ? entries : []) {
    const domainName = sanitizeFileName(entry?.domain, "");
    if (!domainName) continue;
    if (!Object.hasOwn(tree, domainName)) {
      Object.defineProperty(tree, domainName, { value: {}, enumerable: true });
      changed = true;
    }
    const categoryName = sanitizeFileName(entry?.category, "");
    if (!categoryName) continue;
    const categories = tree[domainName];
    if (!Object.hasOwn(categories, categoryName)) {
      Object.defineProperty(categories, categoryName, { value: [], enumerable: true });
      changed = true;
    }
    const subcategoryName = sanitizeFileName(entry?.subcategory, "");
    if (!subcategoryName) continue;
    const subcategories = categories[categoryName];
    if (!subcategories.includes(subcategoryName)) {
      subcategories.push(subcategoryName);
      changed = true;
    }
  }
  return changed;
}
