/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  localizeBuiltinScenarios,
  localizeScenarioProfile,
  resolveBuiltinScenarios,
} from "@noobot/agent-config-protocol";
import { resolveSystemLocale, tSystem } from "noobot-i18n/agent/system-text";

export function resolveLocalizedBuiltinScenarios(
  globalScenarios = {},
  userScenarios = {},
  { locale = "" } = {},
) {
  return localizeBuiltinScenarios(resolveBuiltinScenarios(globalScenarios, userScenarios), {
    locale: resolveSystemLocale(locale),
    translate: tSystem,
  });
}

export function resolveLocalizedScenarioProfile(scenarioProfile = {}, { locale = "" } = {}) {
  return localizeScenarioProfile(scenarioProfile, {
    locale: resolveSystemLocale(locale),
    translate: tSystem,
  });
}
