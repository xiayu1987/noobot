/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  contributionsForSurface,
  manifestContributesToSurface,
  pluginRuntimeParamKey,
  pluginRuntimeParamsOfKind,
  PLUGIN_RUNTIME_PARAM_KIND,
  PLUGIN_PROTOCOL_VERSION,
  PLUGIN_RUNTIME_HOST_CONSTRAINT,
  PLUGIN_RUNTIME_PARAM_CONSUMER_STATE,
  PLUGIN_SURFACE,
  requirePluginSurface,
} from "@noobot/plugin-protocol";
import {
  loadPluginManifestCatalog,
  resolvePluginLocalModule,
  scanPluginManifests,
} from "@noobot/plugin-protocol/manifest-node";
import { text, isFunction } from "@noobot/shared/value";
import { deepFreeze } from "@noobot/shared/deep-freeze";
import { RUNTIME_PARAM_CATALOG, runtimeParamValue } from "@noobot/shared/runtime-params";
import { initializeRuntimeParams } from "@noobot/shared/runtime-params-node";

export * from "./core.js";
export * from "./contributions.js";

const runtimeCache = new Map();
const bootstrappedRoots = new Map();

function normalizePluginIds(pluginIds = []) {
  return Array.from(
    new Set((Array.isArray(pluginIds) ? pluginIds : []).map((item) => text(item)).filter(Boolean)),
  ).sort((left, right) => left.localeCompare(right));
}

function normalizeLoadOptions({
  pluginRootDir = "",
  pluginIds = [],
  surface = PLUGIN_SURFACE.AGENT,
} = {}) {
  return Object.freeze({
    pluginRootDir: path.resolve(text(pluginRootDir) || resolveDefaultPluginRootDir()),
    pluginIds: normalizePluginIds(pluginIds),
    surface: requirePluginSurface(surface),
  });
}

function runtimeCacheKey(options = {}) {
  return JSON.stringify(normalizeLoadOptions(options));
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function resolveDefaultPluginRootDir() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../plugin");
}

async function readManifestBatch(pluginRootDir) {
  return deepFreeze(await loadPluginManifestCatalog(pluginRootDir));
}

const HOST_CONSTRAINTS = Object.freeze({
  [PLUGIN_RUNTIME_HOST_CONSTRAINT.AGENT_HOOK_DEADLINE]: {
    atLeastCore: "time.capability.harnessHookMinTimeoutMs",
    unit: "milliseconds",
  },
});

function runtimeParamDefinition(manifest, { atMost, reserve, hostConstraint, ...definition }) {
  const constraint = hostConstraint === undefined ? null : HOST_CONSTRAINTS[hostConstraint];
  if (constraint && definition.unit !== constraint.unit) {
    throw new TypeError(`invalid unit for plugin host constraint: ${manifest.id}/${definition.id}`);
  }
  return {
    ...definition,
    ...(atMost === undefined ? {} : { atMost: pluginRuntimeParamKey(manifest.id, atMost) }),
    ...(reserve === undefined ? {} : { reserve: pluginRuntimeParamKey(manifest.id, reserve) }),
    ...(constraint?.atLeastCore ? { atLeastCore: constraint.atLeastCore } : {}),
    key: pluginRuntimeParamKey(manifest.id, definition.id),
    category: "plugins",
    module: manifest.id,
    moduleLabel: manifest.name,
    editable: true,
    fixedReason: null,
    activation: "restart",
  };
}

function runtimeParamDefinitions(items, kind) {
  return items.flatMap(({ manifest }) =>
    pluginRuntimeParamsOfKind(manifest, kind).map((definition) =>
      kind === PLUGIN_RUNTIME_PARAM_KIND.OPERATOR
        ? runtimeParamDefinition(manifest, definition)
        : {
            key: pluginRuntimeParamKey(manifest.id, definition.id),
            pluginId: manifest.id,
            minimum: definition.minimum,
            maximum: definition.maximum,
            defaultValue: definition.defaultValue,
            scenarios: definition.scenarios,
            control: definition.control,
            messages: definition.messages,
          },
    ),
  );
}

export function readRegisteredPluginQuickSettings(pluginRootDir) {
  const { pluginRootDir: root } = normalizeLoadOptions({ pluginRootDir });
  const registered = bootstrappedRoots.get(root);
  if (!registered) throw new Error("plugin quick settings catalog not initialized");
  return registered.quickSettings;
}

async function preparePluginRuntimeParams(pluginRootDir) {
  const root = normalizeLoadOptions({ pluginRootDir }).pluginRootDir;
  const items = await readManifestBatch(root);
  const definitions = runtimeParamDefinitions(items, PLUGIN_RUNTIME_PARAM_KIND.OPERATOR);
  const catalog = deepFreeze([...RUNTIME_PARAM_CATALOG, ...definitions]);
  return { root, items, definitions, catalog };
}

export async function readPluginRuntimeParamCatalog(pluginRootDir) {
  return (await preparePluginRuntimeParams(pluginRootDir)).catalog;
}

export async function readPluginRuntimeParamMigrationSources(pluginRootDir) {
  const { catalog, items } = await preparePluginRuntimeParams(pluginRootDir);
  return { catalog, manifests: items.map(({ manifest }) => manifest) };
}

export async function initializePluginRuntimeParams({ pluginRootDir, filePath, pendingCommit }) {
  const { root, items, definitions, catalog } = await preparePluginRuntimeParams(pluginRootDir);
  const document = initializeRuntimeParams(filePath, { catalog, pendingCommit });
  const values = new Map(
    definitions.map((definition) => [definition.key, runtimeParamValue(document, definition)]),
  );
  const quickSettings = deepFreeze(runtimeParamDefinitions(items, PLUGIN_RUNTIME_PARAM_KIND.QUICK));
  bootstrappedRoots.set(root, {
    items,
    definitions,
    quickSettings,
    values,
    revision: document.revision,
  });
}

function runtimeParamsForSurface(manifest, surface, values) {
  const definitions = pluginRuntimeParamsOfKind(
    manifest,
    PLUGIN_RUNTIME_PARAM_KIND.OPERATOR,
  ).filter((item) => item.consumers.includes(surface));
  if (!definitions.length) return undefined;
  return Object.freeze(
    Object.fromEntries(
      definitions.map(({ id }) => {
        const key = pluginRuntimeParamKey(manifest.id, id);
        if (!values?.has(key))
          throw new Error(`runtime parameter snapshot missing ${key} for ${surface}`);
        return [id, values.get(key)];
      }),
    ),
  );
}

function pluginLifecycleEvent(event, manifest, surface) {
  return Object.freeze({
    event,
    pluginId: manifest.id,
    pluginVersion: manifest.version,
    protocolVersion: manifest.protocolVersion,
    surface,
  });
}

function resolveSkipReason(manifest, { include, surface }) {
  if (include.size && !include.has(manifest.id)) return "not_selected";
  if (!manifest.enabledByDefault && !include.has(manifest.id)) return "not_enabled";
  if (!manifestContributesToSurface(manifest, surface)) return `no_${surface}_contributions`;
  return "";
}

async function importPluginSurfaceEntry(item, manifest, surface) {
  const entryPath = await resolvePluginLocalModule(item.pluginDir, manifest.entries[surface]);
  const moduleNamespace = await import(pathToFileURL(entryPath).href);
  if (!isFunction(moduleNamespace.activate)) {
    throw new Error(`plugin surface entry must export activate: ${manifest.id}/${surface}`);
  }
  return { entryPath, activate: moduleNamespace.activate };
}

async function loadDiscoveredPlugin(
  item,
  { include, surface, registry, skipped, lifecycleEvents, values },
) {
  const { manifest, error, ...location } = item;
  if (error) throw error;
  if (!Object.isFrozen(manifest)) deepFreeze(manifest);
  lifecycleEvents.push(pluginLifecycleEvent("plugin.manifest_validated", manifest, surface));
  const reason = resolveSkipReason(manifest, { include, surface });
  if (reason) {
    skipped.push({ pluginId: manifest.id, reason, ...location });
    return;
  }
  const runtimeParams = runtimeParamsForSurface(manifest, surface, values);
  const { entryPath, activate } = await importPluginSurfaceEntry(item, manifest, surface);
  lifecycleEvents.push(pluginLifecycleEvent("plugin.module_loaded", manifest, surface));
  registry.set(
    manifest.id,
    Object.freeze({
      pluginId: manifest.id,
      pluginDir: item.pluginDir,
      manifestPath: item.manifestPath,
      manifest,
      surface,
      entryPath,
      activate,
      runtimeParams,
    }),
  );
}

async function loadPluginRuntime(normalized, registered) {
  const include = new Set(normalized.pluginIds);
  const discovered = registered?.items ?? (await scanPluginManifests(normalized.pluginRootDir));
  const registry = new Map();
  const skipped = [];
  const errors = [];
  const lifecycleEvents = discovered.map((item) =>
    Object.freeze({
      event: "plugin.discovered",
      directoryName: item.directoryName,
      surface: normalized.surface,
    }),
  );

  for (const item of discovered) {
    try {
      await loadDiscoveredPlugin(item, {
        include,
        surface: normalized.surface,
        registry,
        skipped,
        lifecycleEvents,
        values: registered?.values,
      });
    } catch (error) {
      const failure = {
        pluginId: item.manifest?.id ?? null,
        manifestPath: item.manifestPath,
        message: errorMessage(error),
      };
      lifecycleEvents.push(
        Object.freeze({
          ...failure,
          event: "plugin.failed",
          surface: normalized.surface,
          errorCode: "PLUGIN_LOAD_FAILED",
        }),
      );
      errors.push({
        ...failure,
        stage: "load",
        pluginDir: item.pluginDir,
      });
    }
  }

  return Object.freeze({
    protocolVersion: PLUGIN_PROTOCOL_VERSION,
    pluginRootDir: normalized.pluginRootDir,
    surface: normalized.surface,
    pluginIds: normalized.pluginIds,
    discoveredCount: discovered.length,
    loadedCount: registry.size,
    skippedCount: skipped.length,
    skipped: Object.freeze(skipped),
    registry,
    errors: Object.freeze(errors),
    runtimeParamsRevision: registered?.revision ?? null,
    lifecycleEvents: Object.freeze(lifecycleEvents),
    loadedAt: new Date().toISOString(),
  });
}

export async function loadNoobotPlugins(options = {}) {
  const normalized = normalizeLoadOptions(options);
  return loadPluginRuntime(normalized, bootstrappedRoots.get(normalized.pluginRootDir));
}

export async function getNoobotPluginRuntime(options = {}) {
  const key = runtimeCacheKey(options);
  if (!runtimeCache.has(key)) runtimeCache.set(key, loadNoobotPlugins(options));
  return runtimeCache.get(key);
}

export function readPluginRuntimeParamReceipt(runtime, pluginId, paramId, isActive) {
  const states = PLUGIN_RUNTIME_PARAM_CONSUMER_STATE;
  const revision = runtime?.runtimeParamsRevision;
  if (revision != null) {
    const params = runtime.registry.get(pluginId)?.runtimeParams;
    if (params && Object.hasOwn(params, paramId)) {
      const state = isActive ? states.ACTIVE : states.LOADED;
      return { state, revision, value: params[paramId] };
    }
    if (runtime.errors.some((entry) => entry.pluginId === pluginId))
      return { state: states.FAILED };
    if (
      runtime.skipped.some((entry) => entry.pluginId === pluginId && entry.reason === "not_enabled")
    ) {
      return { state: states.DISABLED };
    }
  }
  return { state: states.UNCONFIRMED };
}

export async function collectNoobotPluginScopedSessionRootDeclarations({
  pluginRootDir = "",
} = {}) {
  const root = normalizeLoadOptions({ pluginRootDir }).pluginRootDir;
  const discovered = bootstrappedRoots.get(root)?.items ?? (await readManifestBatch(root));
  const declarations = [];
  for (const item of discovered) {
    const { manifest } = item;
    const scopedSessionRoots = contributionsForSurface(
      manifest,
      PLUGIN_SURFACE.AGENT,
    )?.scopedSessionRoots;
    if (!scopedSessionRoots?.length) continue;
    declarations.push(Object.freeze({ pluginId: manifest.id, scopedSessionRoots }));
  }
  return Object.freeze(declarations);
}

export async function loadNoobotPluginRuntimeCandidate(options = {}) {
  const normalized = normalizeLoadOptions(options);
  const { pluginRootDir } = normalized;
  const registered = bootstrappedRoots.get(pluginRootDir);
  if (registered) {
    const items = await readManifestBatch(pluginRootDir);
    if (
      JSON.stringify(runtimeParamDefinitions(items, PLUGIN_RUNTIME_PARAM_KIND.OPERATOR)) !==
        JSON.stringify(registered.definitions) ||
      JSON.stringify(runtimeParamDefinitions(items, PLUGIN_RUNTIME_PARAM_KIND.QUICK)) !==
        JSON.stringify(registered.quickSettings)
    ) {
      throw new Error("plugin runtime parameter catalog changed; restart required");
    }
    return loadPluginRuntime(normalized, { ...registered, items });
  }
  return loadPluginRuntime(normalized);
}

export function listLoadedNoobotPluginEntries(runtime = null) {
  return runtime?.registry instanceof Map ? Array.from(runtime.registry.values()) : [];
}

export function resolveLoadedNoobotPlugin(runtime = null, pluginId = "") {
  const normalized = text(pluginId);
  return normalized && runtime?.registry instanceof Map
    ? runtime.registry.get(normalized) || null
    : null;
}

export function resolvePluginExecutionIntent(runtime = null, pluginId = "") {
  const plugin = resolveLoadedNoobotPlugin(runtime, pluginId);
  const declaration = contributionsForSurface(
    plugin?.manifest,
    PLUGIN_SURFACE.AGENT,
  )?.executionIntent;
  if (!declaration) return null;
  return Object.freeze({ ...declaration, pluginId: plugin.pluginId });
}

export function buildNoobotPluginDiagnostics(runtime = null) {
  return Object.freeze({
    protocolVersion: PLUGIN_PROTOCOL_VERSION,
    pluginRootDir: String(runtime?.pluginRootDir || ""),
    surface: String(runtime?.surface || ""),
    discoveredCount: Number(runtime?.discoveredCount || 0),
    loadedCount: Number(runtime?.loadedCount || 0),
    pluginIds: listLoadedNoobotPluginEntries(runtime).map((entry) => entry.pluginId),
    skippedCount: Number(runtime?.skippedCount || 0),
    loaded: listLoadedNoobotPluginEntries(runtime).map((entry) => ({
      id: entry.pluginId,
      name: entry.manifest.name,
      version: entry.manifest.version,
      protocolVersion: entry.manifest.protocolVersion,
      entries: { ...entry.manifest.entries },
      surface: entry.surface,
    })),
    errors: Array.isArray(runtime?.errors) ? runtime.errors.map((item) => ({ ...item })) : [],
    skipped: Array.isArray(runtime?.skipped) ? runtime.skipped.map((item) => ({ ...item })) : [],
  });
}
