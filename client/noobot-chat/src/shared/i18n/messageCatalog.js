/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { messages } from "noobot-i18n/client/messages";
import { isObjectLike, text } from "@noobot/shared/value";

const LOCALE_STORAGE_KEY = "noobot_locale";
export const FALLBACK_LOCALE = "zh-CN";
const SUPPORTED_LOCALES = Object.freeze(["zh-CN", "en-US"]);

const SUPPORTED_LOCALE_SET = new Set(SUPPORTED_LOCALES);

export function isSupportedLocale(value = "") {
  return SUPPORTED_LOCALE_SET.has(text(value));
}

function normalizeLocale(value = "") {
  const normalized = text(value);
  return isSupportedLocale(normalized) ? normalized : FALLBACK_LOCALE;
}

export function readStoredLocale() {
  return text(globalThis?.localStorage?.getItem?.(LOCALE_STORAGE_KEY));
}

export function writeStoredLocale(value = "") {
  globalThis?.localStorage?.setItem?.(LOCALE_STORAGE_KEY, normalizeLocale(value));
}

function lookupKey(source, parts) {
  for (const part of parts) {
    if (!isObjectLike(source)) return undefined;
    source = source[part];
  }
  return source;
}

function lookupCatalog(catalog, locale, parts) {
  return lookupKey(catalog[locale], parts) ?? lookupKey(catalog[FALLBACK_LOCALE], parts);
}

function applyParams(inputText = "", params = {}) {
  let output = String(inputText || "");
  for (const [key, value] of Object.entries(params || {})) {
    output = output.replaceAll(`{${key}}`, String(value ?? ""));
  }
  return output;
}

export function translateMessageKey(locale = "", key = "", params = {}, pluginMessages) {
  const normalizedLocale = normalizeLocale(locale);
  const parts = String(key || "")
    .split(".")
    .filter(Boolean);
  const pluginMessage = pluginMessages && lookupCatalog(pluginMessages, normalizedLocale, parts);
  const raw = pluginMessage ?? lookupCatalog(messages, normalizedLocale, parts) ?? key;
  return applyParams(raw, params);
}

export function translateStoredLocaleMessageKey(key = "", params = {}) {
  return translateMessageKey(readStoredLocale(), key, params);
}
