/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { isPlainObject, text } from "@noobot/shared/value";

export function normalizeConfigParamList(input = []) {
  const source = Array.isArray(input) ? input : [];
  const values = new Map();
  for (const item of source) {
    const key = text(item?.key);
    if (!key) continue;
    values.set(key, text(item?.value));
  }
  return Array.from(values.entries())
    .map(([key, value]) => ({ key, value }))
    .sort((left, right) => left.key.localeCompare(right.key));
}

export function configParamsFromCatalog({ catalog, values }) {
  if (!Array.isArray(catalog) || !isPlainObject(values))
    throw new TypeError("Config parameter projection requires a catalog and persisted values");
  return normalizeConfigParamList(
    catalog.map((item) => ({
      key: text(item?.key),
      value: text(values[item?.key]),
    })),
  );
}

export function assertConfigParamListMatchesCatalog(list = [], catalog = []) {
  const allowedKeys = new Set(
    (Array.isArray(catalog) ? catalog : []).map((item) => text(item?.key)).filter(Boolean),
  );
  const unknownKeys = normalizeConfigParamList(list)
    .map((item) => item.key)
    .filter((key) => !allowedKeys.has(key));
  if (unknownKeys.length) {
    const error = new Error(`Unknown config param key: ${unknownKeys[0]}`);
    error.code = "UNKNOWN_CONFIG_PARAM_KEY";
    error.key = unknownKeys[0];
    throw error;
  }
  return true;
}
