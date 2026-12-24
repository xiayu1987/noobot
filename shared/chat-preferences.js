/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isPlainObject } from "./value.js";

export const CHAT_PREFERENCES_ROUTE = "/internal/preferences/chat";
export const CHAT_PREFERENCES_VERSION = 1;
export const emptyPreferences = () => ({
  version: CHAT_PREFERENCES_VERSION,
  revision: 0,
  values: {},
});
export const preferenceFlags = [
  "streamOutput",
  "allowUserInteraction",
  "sanitizeOutput",
  "safeConfirm",
];
const maps = ["models", "memoryModels", "pluginOptions", "quickSettings"];
const string = (value) => typeof value === "string" && value.length <= 512;
const dictionary = (value, check) => isPlainObject(value) && Object.values(value).every(check);

function safeTree(value, depth = 0) {
  if (depth > 16) return false;
  if (Array.isArray(value)) return value.every((item) => safeTree(item, depth + 1));
  if (!isPlainObject(value))
    return typeof value === "string" || typeof value === "boolean" || Number.isFinite(value);
  return Object.entries(value).every(
    ([key, item]) =>
      key.trim() &&
      !Object.hasOwn(Object.prototype, key) &&
      !/^(prototype|api[_-]?key|connectCode|password|secret|token|authorization)$/i.test(key) &&
      safeTree(item, depth + 1),
  );
}

export function validPreferences(values, { levels, quickSelection }) {
  if (!isPlainObject(values) || !safeTree(values) || JSON.stringify(values).length > 65536)
    return false;
  return Object.entries(values).every(([key, value]) => {
    if (preferenceFlags.includes(key)) return typeof value === "boolean";
    switch (key) {
      case "safeConfirmLevel":
        return levels.includes(value);
      case "botScenario":
        return string(value);
      case "selectedPlugins":
        return (
          Array.isArray(value) &&
          value.every((item) => string(item) && item.trim()) &&
          new Set(value).size === value.length
        );
      case "models":
        return dictionary(
          value,
          (item) =>
            isPlainObject(item) &&
            Object.keys(item).length === 2 &&
            string(item.value) &&
            item.source === "user",
        );
      case "memoryModels":
        return dictionary(value, string);
      case "pluginOptions":
        return dictionary(value, isPlainObject);
      case "quickSettings":
        return dictionary(value, quickSelection);
      default:
        return false;
    }
  });
}

function validEnvelope(record) {
  return (
    isPlainObject(record) &&
    Object.keys(record).length === 3 &&
    record.version === CHAT_PREFERENCES_VERSION &&
    Number.isSafeInteger(record.revision) &&
    record.revision >= 0
  );
}

export function validPreferenceSnapshot(record, validators) {
  return (
    validEnvelope(record) &&
    validPreferences(record.values, validators) &&
    (record.revision === 0) === (Object.keys(record.values).length === 0)
  );
}

export function validPreferenceUpdate(record, validators) {
  return (
    validEnvelope(record) &&
    record.revision < Number.MAX_SAFE_INTEGER &&
    validPreferences(record.changes, validators) &&
    Object.keys(record.changes).length > 0
  );
}

export function mergePreferences(values, changes) {
  const next = { ...values, ...changes };
  for (const key of maps)
    if (Object.hasOwn(changes, key)) next[key] = { ...values[key], ...changes[key] };
  return next;
}
