/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { isPlainObject, normalizeStringList, setConfigOwnProperty } from "../utils.js";
import { text, isFunction } from "@noobot/shared/value";
import { PREFERENCE_LANGUAGE } from "../enums.js";

export const BUILTIN_SCENARIO_KEYS = Object.freeze(["full", "programming", "text"]);
export const PROGRAMMING_SCENARIO_KEY = "programming";
const TEXT_SCENARIO_KEY = "text";

export const PROGRAMMING_REQUIRED_TOOL_NAMES = Object.freeze([
  "read_file",
  "write_file",
  "search",
  "patch_file",
  "execute_script",
  "execute_native_script",
  "multimodal_gen_img",
  "multimodal_gen_vid",
  "multimodal_parse",
]);
export const PROGRAMMING_AUXILIARY_TOOL_NAMES = Object.freeze([
  "execute_adb_shell",
  "execute_android_accessibility",
  "access_connector",
  "user_interaction",
  "task_check",
  "help",
  "do_search_web",
]);
export const PROGRAMMING_TOOL_NAMES = Object.freeze([
  ...PROGRAMMING_REQUIRED_TOOL_NAMES,
  ...PROGRAMMING_AUXILIARY_TOOL_NAMES,
]);

export const BUILTIN_SCENARIOS = Object.freeze({
  default: "full",
  definitions: Object.freeze({
    full: Object.freeze({
      tools: Object.freeze(["*"]),
      context: Object.freeze(["*"]),
      services: Object.freeze(["*"]),
      mcpServers: Object.freeze(["*"]),
    }),
    programming: Object.freeze({
      model: "",
      tools: PROGRAMMING_TOOL_NAMES,
      context: Object.freeze([
        "scenario",
        "system_runtime",
        "base_prompt",
        "long_memory",
        "services",
        "mcp_servers",
      ]),
      services: Object.freeze([]),
      mcpServers: Object.freeze([]),
    }),
    text: Object.freeze({
      model: "",
      tools: PROGRAMMING_TOOL_NAMES,
      context: Object.freeze([
        "scenario",
        "system_runtime",
        "base_prompt",
        "long_memory",
        "services",
        "mcp_servers",
      ]),
      services: Object.freeze([]),
      mcpServers: Object.freeze([]),
    }),
  }),
});

function assertTranslate(translate, caller) {
  if (!isFunction(translate)) {
    throw new TypeError(`${caller} requires an explicit translate function`);
  }
}

export function resolveScenarioLocalization(entry = {}, locale = "") {
  const localized = entry.localizations?.[locale];
  return { name: text(localized?.name), description: text(localized?.description) };
}

function localizeScenarioEntry(scenarioKey, entry, { locale, translate }) {
  if (!BUILTIN_SCENARIO_KEYS.includes(scenarioKey) && !entry.localizations) return entry;
  const localizations = BUILTIN_SCENARIO_KEYS.includes(scenarioKey)
    ? Object.fromEntries(
        Object.values(PREFERENCE_LANGUAGE).map((language) => [
          language,
          {
            name: translate(`scenarios.${scenarioKey}.name`, language),
            description: translate(`scenarios.${scenarioKey}.description`, language),
          },
        ]),
      )
    : entry.localizations;
  return {
    ...entry,
    localizations,
    ...resolveScenarioLocalization({ localizations }, locale),
  };
}

export function localizeBuiltinScenarios(scenarios, { locale = "", translate } = {}) {
  assertTranslate(translate, "localizeBuiltinScenarios");
  const source = isPlainObject(scenarios) ? scenarios : BUILTIN_SCENARIOS;
  const definitions = cloneJson(source.definitions || {});
  for (const scenarioKey of Object.keys(definitions)) {
    setConfigOwnProperty(
      definitions,
      scenarioKey,
      localizeScenarioEntry(scenarioKey, definitions[scenarioKey], {
        locale,
        translate,
      }),
    );
  }
  return { default: source.default, definitions };
}

export function localizeScenarioProfile(scenarioProfile, { locale = "", translate } = {}) {
  assertTranslate(translate, "localizeScenarioProfile");
  if (!isPlainObject(scenarioProfile)) return {};
  return localizeScenarioEntry(String(scenarioProfile.key || ""), scenarioProfile, {
    locale,
    translate,
  });
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function readScenarioModel(sourceScenarios = {}, scenarioKey = "") {
  const source = isPlainObject(sourceScenarios) ? sourceScenarios : {};
  const definitions = isPlainObject(source?.definitions) ? source.definitions : {};
  const scenario = isPlainObject(definitions?.[scenarioKey]) ? definitions[scenarioKey] : {};
  if (!Object.prototype.hasOwnProperty.call(scenario, "model")) {
    return undefined;
  }
  return typeof scenario.model === "string" ? scenario.model : undefined;
}

function sanitizeCustomScenarioDefinition(definition) {
  const localizations = {};
  for (const language of Object.values(PREFERENCE_LANGUAGE)) {
    const localized = resolveScenarioLocalization(definition, language);
    if (!localized.name || !localized.description) return null;
    localizations[language] = localized;
  }
  return {
    localizations,
    model: text(definition.model),
    tools: normalizeStringList(definition.tools),
    context: normalizeStringList(definition.context),
    services: normalizeStringList(definition.services),
    mcpServers: normalizeStringList(definition.mcpServers),
  };
}

export function sanitizeScenarioConfig(input = {}) {
  const source = isPlainObject(input) ? input : {};
  const out = {};
  const defaultScenario = text(source?.default);
  if (defaultScenario) {
    out.default = defaultScenario;
  }
  const definitions = {};
  for (const scenarioKey of [PROGRAMMING_SCENARIO_KEY, TEXT_SCENARIO_KEY]) {
    const model = readScenarioModel(source, scenarioKey);
    if (model !== undefined) {
      definitions[scenarioKey] = { model };
    }
  }
  for (const [scenarioKey, definition] of Object.entries(source.definitions || {})) {
    if (BUILTIN_SCENARIO_KEYS.includes(scenarioKey) || !isPlainObject(definition)) continue;
    const sanitized = sanitizeCustomScenarioDefinition(definition);
    if (sanitized) setConfigOwnProperty(definitions, scenarioKey, sanitized);
  }
  if (Object.keys(definitions).length > 0) {
    out.definitions = definitions;
  }
  return out;
}

function mergeCustomScenarioDefinitions(definitions, source) {
  for (const [scenarioKey, definition] of Object.entries(source.definitions || {})) {
    if (BUILTIN_SCENARIO_KEYS.includes(scenarioKey)) continue;
    setConfigOwnProperty(definitions, scenarioKey, definition);
  }
}

export function resolveBuiltinScenarios(globalScenarios = {}, userScenarios = {}) {
  const builtinScenarios = BUILTIN_SCENARIOS;
  const globalSafe = sanitizeScenarioConfig(globalScenarios);
  const userSafe = sanitizeScenarioConfig(userScenarios);
  const definitions = cloneJson(builtinScenarios.definitions);
  for (const source of [globalSafe, userSafe]) {
    mergeCustomScenarioDefinitions(definitions, source);
  }
  for (const scenarioKey of [PROGRAMMING_SCENARIO_KEY, TEXT_SCENARIO_KEY]) {
    const globalModel = readScenarioModel(globalSafe, scenarioKey);
    const userModel = readScenarioModel(userSafe, scenarioKey);
    const model = userModel || globalModel;
    if (model !== undefined && model !== "") {
      definitions[scenarioKey] = {
        ...definitions[scenarioKey],
        model,
      };
    }
  }
  return {
    default: [userSafe.default, globalSafe.default, builtinScenarios.default].find(
      (scenarioKey) => scenarioKey && Object.hasOwn(definitions, scenarioKey),
    ),
    definitions,
  };
}
