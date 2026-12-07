/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { assertHookManager, createPluginRuntimeContext } from "./context.js";
import { registerHarnessHooks } from "./hooks.js";
import { normalizeOptions } from "./options.js";
import { text } from "@noobot/shared/value";

export function createHarnessRegistration(deps = {}) {
  const createPluginRuntimeContextFn =
    deps.createPluginRuntimeContext || createPluginRuntimeContext;
  const assertHookManagerFn = deps.assertHookManager || assertHookManager;
  const registerHarnessHooksFn = deps.registerHarnessHooks || registerHarnessHooks;

  return function registerHarnessCore(api, userOptions, plugin) {
    const { options, hookManager, capabilityRuntime } = createPluginRuntimeContextFn(
      api,
      userOptions,
    );
    const locale = text(options?.locale) || "en-US";
    const { name, version } = plugin;
    assertHookManagerFn(hookManager, { locale, pluginName: name });
    if (!options.enabled) return { name, version, disposers: [] };
    if (
      api?.policy &&
      typeof api.policy.patch === "function" &&
      Array.isArray(options?.denyToolNames) &&
      options.denyToolNames.length
    ) {
      api.policy.patch({ denyToolNames: options.denyToolNames });
    }

    const disposers = registerHarnessHooksFn({
      hookManager,
      options,
      capabilityRuntime,
      plugin,
    });

    return { name, version, disposers };
  };
}

const registerHarnessCore = createHarnessRegistration();

export function createHarnessCoreFactory(plugin, deps = {}) {
  const normalizeOptionsFn = deps.normalizeOptions || normalizeOptions;
  const registerHarnessCoreFn = deps.registerHarnessCore || registerHarnessCore;

  return function createHarnessCore(userOptions = {}) {
    const options = normalizeOptionsFn(userOptions);
    return {
      name: plugin.name,
      version: plugin.version,
      options,
      register(api = {}) {
        return registerHarnessCoreFn(api, options, plugin);
      },
    };
  };
}
