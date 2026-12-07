/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { z } from "zod";
import { PLUGIN_SURFACE } from "./activation.js";
import { isPlainObject } from "@noobot/shared/value";

const identifier = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_-]*$/);
const label = z.string().trim().min(1);
const messages = z.object({ name: label, description: label }).strict();
const integer = z.number().int();

export const PLUGIN_RUNTIME_HOST_CONSTRAINT = Object.freeze({
  AGENT_HOOK_DEADLINE: "agentHookDeadline",
});

export const PLUGIN_RUNTIME_PARAM_CONSUMER_STATE = Object.freeze({
  LOADED: "loaded",
  ACTIVE: "active",
  DISABLED: "disabled",
  FAILED: "failed",
  UNCONFIRMED: "unconfirmed",
});

export const PLUGIN_RUNTIME_PARAM_KIND = Object.freeze({
  OPERATOR: "operatorSetting",
  QUICK: "quickSetting",
});

const common = {
  id: identifier,
  type: z.literal("integer"),
  unit: z.enum(["milliseconds", "seconds", "days", "bytes", "characters", "count", "pixels"]),
  minimum: integer,
  maximum: integer,
  defaultValue: integer,
  retiredOptionPaths: z
    .array(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*(?:\.[a-zA-Z][a-zA-Z0-9_]*)+$/))
    .min(1)
    .optional(),
  messages: z.object({ "en-US": messages, "zh-CN": messages }).strict(),
};

export const pluginRuntimeParamsSchema = z
  .array(
    z.discriminatedUnion("kind", [
      z.strictObject({
        ...common,
        kind: z.literal(PLUGIN_RUNTIME_PARAM_KIND.OPERATOR),
        atMost: identifier.optional(),
        reserve: identifier.optional(),
        hostConstraint: z.enum(Object.values(PLUGIN_RUNTIME_HOST_CONSTRAINT)).optional(),
        consumers: z.array(z.enum([PLUGIN_SURFACE.AGENT, PLUGIN_SURFACE.SERVICE])).min(1),
      }),
      z.strictObject({
        ...common,
        kind: z.literal(PLUGIN_RUNTIME_PARAM_KIND.QUICK),
        consumers: z.tuple([z.literal(PLUGIN_SURFACE.AGENT)]),
        scenarios: z.array(identifier).min(1).optional(),
        control: z.enum(["slider", "inverseSlider"]),
      }),
    ]),
  )
  .min(1);

export function pluginRuntimeParamKey(pluginId, id) {
  return `plugin:${pluginId}:${id}`;
}

export function pluginRuntimeParamsOfKind(manifest, kind) {
  return (manifest.contributes?.runtimeParams ?? []).filter((item) => item.kind === kind);
}

export function pluginQuickSettingApplies(definition, scenario) {
  return definition.scenarios === undefined || definition.scenarios.includes(scenario);
}

export function isPluginQuickSettingValue(definition, value) {
  return Number.isSafeInteger(value) && value >= definition.minimum && value <= definition.maximum;
}

export function isPluginQuickSettingsSelection(value) {
  return (
    isPlainObject(value) &&
    Object.entries(value).every(
      ([key, selected]) =>
        /^plugin:[a-zA-Z][a-zA-Z0-9_-]*:[a-zA-Z][a-zA-Z0-9_-]*$/.test(key) &&
        Number.isSafeInteger(selected),
    )
  );
}

function takeRetiredPreference(options, parts) {
  const [key, ...rest] = parts;
  if (!isPlainObject(options) || !Object.hasOwn(options, key)) return null;
  if (!rest.length) {
    const value = options[key];
    delete options[key];
    return { value };
  }
  const result = takeRetiredPreference(options[key], rest);
  if (result && !Object.keys(options[key]).length) delete options[key];
  return result;
}

function migrateQuickSettingDefinition(pluginId, definition, scenario, options) {
  const matches = (definition.retiredOptionPaths ?? [])
    .map((path) => takeRetiredPreference(options, path.split(".")))
    .filter(Boolean);
  if (!matches.length) return [];
  const key = pluginRuntimeParamKey(pluginId, definition.id);
  const [{ value }] = matches;
  if (matches.length !== 1 || !isPluginQuickSettingValue(definition, value)) {
    throw new TypeError(`invalid legacy plugin quick setting: ${scenario}:${key}`);
  }
  return [[key, value]];
}

export function migratePluginQuickSettingPreferences(entries, scenario, preferences) {
  const options = structuredClone(preferences);
  const selections = entries.flatMap(({ manifest }) => {
    if (!Object.hasOwn(options, manifest.id) || !isPlainObject(options[manifest.id])) return [];
    const pluginOptions = options[manifest.id];
    const definitions = pluginRuntimeParamsOfKind(manifest, PLUGIN_RUNTIME_PARAM_KIND.QUICK);
    const migrated = definitions.flatMap((definition) =>
      migrateQuickSettingDefinition(manifest.id, definition, scenario, pluginOptions),
    );
    if (migrated.length && !Object.keys(pluginOptions).length) delete options[manifest.id];
    return migrated;
  });
  return { options, selection: Object.fromEntries(selections) };
}

function resolveQuickSettingValues({ manifest, scenario, selection, available }) {
  const definitions = pluginRuntimeParamsOfKind(manifest, PLUGIN_RUNTIME_PARAM_KIND.QUICK);
  if (!definitions.length) return null;
  const values = [];
  for (const definition of definitions) {
    if (!pluginQuickSettingApplies(definition, scenario)) continue;
    const key = pluginRuntimeParamKey(manifest.id, definition.id);
    available.add(key);
    const value = Object.hasOwn(selection, key) ? selection[key] : definition.defaultValue;
    if (!isPluginQuickSettingValue(definition, value))
      throw new TypeError(`invalid_plugin_quick_setting:${key}`);
    values.push([definition.id, value]);
  }
  return Object.freeze(Object.fromEntries(values));
}

export function resolvePluginQuickSettings(entries, scenario, selection = {}) {
  if (!isPluginQuickSettingsSelection(selection))
    throw new TypeError("invalid_plugin_quick_settings");
  const available = new Set();
  const resolved = new Map();
  for (const { manifest } of entries) {
    const values = resolveQuickSettingValues({ manifest, scenario, selection, available });
    if (values) resolved.set(manifest.id, values);
  }
  for (const key of Object.keys(selection)) {
    if (!available.has(key)) throw new TypeError(`unavailable_plugin_quick_setting:${key}`);
  }
  return resolved;
}

function configuredRuntimeParamOptionPaths(definition, options) {
  return [definition.id, ...(definition.retiredOptionPaths ?? [])].filter((path) => {
    let scope = options;
    for (const key of path.split(".")) {
      if (scope == null || !Object.hasOwn(scope, key)) return false;
      scope = scope[key];
    }
    return true;
  });
}

function* configuredPluginRuntimeOptionConflicts(manifest, options) {
  const removed = (manifest.configuration?.removedOptions ?? []).filter((key) =>
    Object.hasOwn(options ?? {}, key),
  );
  if (removed.length) yield { paths: removed };
  for (const definition of manifest.contributes?.runtimeParams ?? []) {
    const paths = configuredRuntimeParamOptionPaths(definition, options);
    if (paths.length)
      yield { paths, runtimeParamKey: pluginRuntimeParamKey(manifest.id, definition.id) };
  }
}

function* invalidBooleanOptionGroup(key, defaults, value) {
  if (!isPlainObject(value)) {
    yield { paths: [key], message: "expected a boolean options object" };
    return;
  }
  for (const [field, selected] of Object.entries(value)) {
    const path = `${key}.${field}`;
    if (!Object.hasOwn(defaults, field)) yield { paths: [path], message: "unsupported option" };
    else if (selected !== true && selected !== false)
      yield { paths: [path], message: "expected a boolean" };
  }
}

function* invalidBooleanOptionGroups(manifest, options) {
  for (const [key, defaults] of Object.entries(manifest.configuration?.booleanOptionGroups ?? {})) {
    if (options == null || !Object.hasOwn(options, key)) continue;
    yield* invalidBooleanOptionGroup(key, defaults, options[key]);
  }
}

export function* configuredPluginOptionIssues(manifest, options) {
  yield* configuredPluginRuntimeOptionConflicts(manifest, options);
  yield* invalidBooleanOptionGroups(manifest, options);
}

export function resolvePluginOptions(manifest, options = {}) {
  for (const { paths, message, runtimeParamKey } of configuredPluginOptionIssues(
    manifest,
    options,
  )) {
    const listed = paths.join(", ");
    if (runtimeParamKey) {
      throw new TypeError(
        `configure ${runtimeParamKey} through runtime parameters, not plugin options (${listed})`,
      );
    }
    if (message)
      throw new TypeError(`invalid plugin option for ${manifest.id}: ${listed}: ${message}`);
    throw new TypeError(`remove unsupported plugin options for ${manifest.id}: ${listed}`);
  }
  const groups = manifest.configuration?.booleanOptionGroups;
  if (!groups) return options;
  return {
    ...options,
    ...Object.fromEntries(
      Object.entries(groups).map(([key, defaults]) => [key, { ...defaults, ...options?.[key] }]),
    ),
  };
}

function validateRuntimeParamRelations(definition, byId, issue) {
  const { id, atMost, reserve, defaultValue, unit } = definition;
  const isPeer = (peer) =>
    peer && peer !== definition && peer.kind === definition.kind && peer.unit === unit;
  const reserved = byId.get(reserve);
  if (reserve !== undefined && (!isPeer(reserved) || atMost === undefined || reserve === atMost)) {
    issue(`invalid runtime parameter reserve: ${reserve}`);
  }
  if (atMost === undefined) return;
  const upper = byId.get(atMost);
  if (!isPeer(upper) || defaultValue + (reserved?.defaultValue ?? 0) > upper.defaultValue) {
    issue(`invalid runtime parameter upper bound: ${id} <= ${atMost}`);
  }
}

function validateRuntimeParamBinding({ consumers, hostConstraint }, bindings, issue) {
  if (hostConstraint === undefined) return;
  if (!consumers.includes(PLUGIN_SURFACE.AGENT) || bindings.has(hostConstraint)) {
    issue(`invalid host constraint assignment: ${hostConstraint}`);
  }
  bindings.add(hostConstraint);
}

export function validatePluginRuntimeParams(manifest, context) {
  const definitions = manifest.contributes.runtimeParams;
  if (!definitions) return;
  const byId = new Map(definitions.map((definition) => [definition.id, definition]));
  const ids = new Set();
  const bindings = new Set();
  for (const [index, definition] of definitions.entries()) {
    const { id, minimum, maximum, defaultValue, consumers } = definition;
    const issue = (message) =>
      context.addIssue({ code: "custom", path: ["contributes", "runtimeParams", index], message });
    if (!identifier.safeParse(manifest.id).success)
      issue("invalid plugin id for runtime parameters");
    if (ids.has(id)) issue(`duplicate runtime parameter: ${id}`);
    ids.add(id);
    if (minimum < 0 || defaultValue < minimum || defaultValue > maximum)
      issue(`invalid runtime parameter range: ${id}`);
    if (definition.scenarios && new Set(definition.scenarios).size !== definition.scenarios.length)
      issue(`duplicate quick setting scenario: ${id}`);
    validateRuntimeParamBinding(definition, bindings, issue);
    validateRuntimeParamRelations(definition, byId, issue);
    if (
      new Set(consumers).size !== consumers.length ||
      consumers.some((surface) => !manifest.entries[surface] || !manifest.contributes[surface])
    ) {
      issue(`runtime parameter requires unique declared consumer surfaces: ${id}`);
    }
    if (configuredRuntimeParamOptionPaths(definition, manifest.configuration?.defaults).length)
      issue(`runtime parameter cannot be a plugin option: ${id}`);
    if (
      configuredRuntimeParamOptionPaths(definition, manifest.configuration?.booleanOptionGroups)
        .length
    )
      issue(`runtime parameter cannot be a boolean option: ${id}`);
  }
}
