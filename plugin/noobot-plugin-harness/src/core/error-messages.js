/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { HARNESS_I18N_KEYSET, LOCALE, translateI18nText } from "../i18n.js";

export const HARNESS_CORE_ERROR = HARNESS_I18N_KEYSET.CORE_ERROR;

export function formatHarnessCoreError(key, { locale = LOCALE.EN_US, params } = {}) {
  return translateI18nText(locale, key, params);
}
