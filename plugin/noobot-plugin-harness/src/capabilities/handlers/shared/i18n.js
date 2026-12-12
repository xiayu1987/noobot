/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  DEFAULT_TASK_OWNER,
  DEFAULT_TASK_TEMPLATE,
  HARNESS_I18N_KEYSET,
  normalizeHarnessLocale,
  translateI18nText,
} from "../../../i18n.js";
import { text } from "@noobot/shared/value";
export { HARNESS_I18N_KEYSET, translateI18nText };

export function resolveLocale(ctx = {}) {
  const runtime = ctx?.agentContext?.bindings?.runtime;
  const localeCandidates = [
    ctx?.locale,
    runtime?.systemRuntime?.config?.locale,
    runtime?.userConfig?.locale,
    runtime?.globalConfig?.locale,
    runtime?.runConfig?.locale,
  ];
  return normalizeHarnessLocale(localeCandidates.find((value) => text(value)));
}

export function getDefaultTaskOwner(locale) {
  return DEFAULT_TASK_OWNER[normalizeHarnessLocale(locale)];
}

export function getTaskTemplate(locale) {
  return DEFAULT_TASK_TEMPLATE[normalizeHarnessLocale(locale)];
}
