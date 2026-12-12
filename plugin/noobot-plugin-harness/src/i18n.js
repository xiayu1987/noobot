/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { text } from "@noobot/shared/value";
import { LOCALE } from "./i18n/locale.js";
import { I18N_TOOL_COPY } from "./i18n/tool-copy.js";
import { I18N_RUNTIME_LABELS } from "./i18n/runtime-labels.js";

export { LOCALE } from "./i18n/locale.js";
export { HARNESS_DEFAULT_SCENARIO_POLICY_TEXTS } from "./i18n/scenario-policy-texts.js";
export { HARNESS_I18N_KEYSET } from "./i18n/keyset.js";
export { DEFAULT_TASK_OWNER, DEFAULT_TASK_TEMPLATE } from "./i18n/defaults.js";

export const I18N_TEXT = Object.freeze({
  [LOCALE.ZH_CN]: Object.freeze({
    ...I18N_TOOL_COPY[LOCALE.ZH_CN],
    ...I18N_RUNTIME_LABELS[LOCALE.ZH_CN],
  }),
  [LOCALE.EN_US]: Object.freeze({
    ...I18N_TOOL_COPY[LOCALE.EN_US],
    ...I18N_RUNTIME_LABELS[LOCALE.EN_US],
  }),
});

export function normalizeHarnessLocale(locale) {
  return text(locale).toLowerCase().startsWith("en") ? LOCALE.EN_US : LOCALE.ZH_CN;
}

export function translateI18nText(locale, key, params) {
  const dictionary = I18N_TEXT[normalizeHarnessLocale(locale)];
  if (!Object.hasOwn(dictionary, key)) throw new TypeError(`Unknown harness message: ${key}`);
  return dictionary[key].replace(/\{\w+\}/g, (placeholder) => {
    const token = placeholder.slice(1, -1);
    if (!params || !Object.hasOwn(params, token) || params[token] == null) {
      throw new TypeError(`Missing ${placeholder} for harness message: ${key}`);
    }
    return String(params[token]);
  });
}
