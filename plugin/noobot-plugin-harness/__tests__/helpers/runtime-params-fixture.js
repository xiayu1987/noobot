/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { fileURLToPath } from "node:url";
import { loadPluginManifest } from "@noobot/plugin-protocol/manifest-node";
import { registerHarnessCore as register } from "../../src/index.js";
import { createJsonlFlushStrategy } from "../../src/core/options.js";

const manifest = await loadPluginManifest(fileURLToPath(new URL("../../", import.meta.url)));

export const harnessRuntimeParams = Object.freeze(
  Object.fromEntries(
    manifest.contributes.runtimeParams.map(({ id, defaultValue }) => [id, defaultValue]),
  ),
);

export function registerHarnessCore(api, options) {
  return register({ runtimeParams: harnessRuntimeParams, ...api }, options);
}

export function jsonlStrategy(overrides = {}) {
  return {
    ...createJsonlFlushStrategy(harnessRuntimeParams, { onTerminal: true, onError: true }),
    ...overrides,
  };
}
