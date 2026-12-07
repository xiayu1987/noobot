/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { fileURLToPath } from "node:url";
import { projectPluginIdentity, resolvePluginOptions } from "@noobot/plugin-protocol";
import { loadPluginManifest } from "@noobot/plugin-protocol/manifest-node";
import { createPluginRuntimeContextFactory as createContext } from "./core/context.js";
import {
  createHarnessCoreFactory as createCore,
  createHarnessRegistration as createRegistration,
} from "./core/plugin.js";
import { normalizeOptions } from "./core/options.js";

const harnessManifest = await loadPluginManifest(fileURLToPath(new URL("../", import.meta.url)));
const identity = projectPluginIdentity(harnessManifest);
export const { name: PLUGIN_NAME, version: PLUGIN_VERSION } = identity;
export { registerHarnessHooks, createRegisterHarnessHooks } from "./core/hooks.js";
export { resolveHarnessDenyToolNames } from "./core/options.js";

function withStandaloneOptionValidation(normalize = normalizeOptions) {
  return (options) => normalize(resolvePluginOptions(harnessManifest, options));
}

export function createPluginRuntimeContextFactory(deps = {}) {
  return createContext({
    ...deps,
    normalizeOptions: withStandaloneOptionValidation(deps.normalizeOptions),
  });
}

export const createPluginRuntimeContext = createPluginRuntimeContextFactory();

export function createHarnessRegistration(deps = {}) {
  const register = createRegistration(deps);
  return (api, options) => register(api, resolvePluginOptions(harnessManifest, options), identity);
}

export const registerHarnessCore = createHarnessRegistration();

export function createHarnessCoreFactory(deps = {}) {
  return createCore(identity, {
    ...deps,
    normalizeOptions: withStandaloneOptionValidation(deps.normalizeOptions),
  });
}

export const createHarnessCore = createHarnessCoreFactory();
export default createHarnessCore;
