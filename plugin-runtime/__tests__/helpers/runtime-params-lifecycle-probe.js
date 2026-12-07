/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { createRuntimeParamsStore } from "@noobot/shared/runtime-params-node";
import { loadPluginManifest } from "@noobot/plugin-protocol/manifest-node";
import { PLUGIN_HOST_PORT } from "@noobot/plugin-protocol";
import {
  createPluginHostFacade,
  getNoobotPluginRuntime,
  initializePluginRuntimeParams,
  loadNoobotPlugins,
  loadNoobotPluginRuntimeCandidate,
  resolveLoadedNoobotPlugin,
} from "../../src/index.js";

const [root, manifestPath, phase] = process.argv.slice(2);
const filePath = path.join(root, "runtime-params.json");
const options = { pluginRootDir: root, surface: "agent" };
const initialize = () => initializePluginRuntimeParams({ ...options, filePath });
const key = "plugin:example:limit";
await initialize();
const store = createRuntimeParamsStore(filePath);
const initial = store.read();

async function registerAndRemove() {
  assert.equal(initial.catalog.find((definition) => definition.key === key).savedValue, 2);
  const pluginDir = path.dirname(manifestPath);
  const manifest = await loadPluginManifest(pluginDir);
  const index = JSON.parse(await readFile(manifestPath, "utf8"));
  const paramsPath = path.join(pluginDir, index.fragments.runtimeParams[0]);
  const agentPath = path.join(pluginDir, index.fragments.agent);
  await writeFile(
    path.join(path.dirname(manifestPath), manifest.entries.agent),
    "export function activate(host) { return host.runtimeParams.limit; }",
  );
  const load = async () => {
    const runtime = await loadNoobotPlugins(options);
    assert.deepEqual(runtime.errors, []);
    return resolveLoadedNoobotPlugin(runtime, "example");
  };
  const current = await load();
  const host = createPluginHostFacade({
    entry: current,
    capabilityAdapters: {
      [PLUGIN_HOST_PORT.HOOKS_REGISTER]: { path: ["hooks", "register"], value() {} },
    },
  });
  assert.equal(Object.isFrozen(host.runtimeParams), true);
  const save = (state, overrides) =>
    store.save(
      {
        revision: state.revision,
        catalogRevision: state.catalogRevision,
        overrides,
      },
      "admin",
    );
  assert.equal(save(initial, { [key]: 7 }).restartRequired, true);
  assert.equal(current.activate(host), 2);

  const cached = await getNoobotPluginRuntime(options);
  const agent = JSON.parse(await readFile(agentPath, "utf8"));
  await writeFile(agentPath, JSON.stringify({ ...agent, entry: "./missing-agent.mjs" }));
  const invalidCandidate = await loadNoobotPluginRuntimeCandidate(options);
  assert.match(invalidCandidate.errors[0].message, /missing-agent\.mjs/);
  assert.equal(await getNoobotPluginRuntime(options), cached);
  assert.equal((await load()).entryPath, current.entryPath);

  await writeFile(manifestPath, JSON.stringify({ ...index, version: "2.0.0" }));
  await writeFile(agentPath, JSON.stringify(agent));
  const validCandidate = await loadNoobotPluginRuntimeCandidate(options);
  assert.deepEqual(validCandidate.errors, []);
  assert.equal(resolveLoadedNoobotPlugin(validCandidate, "example").manifest.version, "2.0.0");
  assert.equal((await load()).manifest.version, current.manifest.version);
  assert.equal(await getNoobotPluginRuntime(options), cached);

  await rm(paramsPath);
  await assert.rejects(loadNoobotPluginRuntimeCandidate(options), /parameters\.json.*ENOENT/);
  assert.equal((await load()).runtimeParams.limit, 2);

  manifest.contributes.runtimeParams[0].maximum = 6;
  await writeFile(paramsPath, JSON.stringify(manifest.contributes.runtimeParams));
  await assert.rejects(
    loadNoobotPluginRuntimeCandidate(options),
    /catalog changed; restart required/,
  );
  await assert.rejects(initialize(), { code: "INVALID_RUNTIME_PARAM_VALUE" });
  assert.equal((await load()).runtimeParams.limit, 2);

  await rm(manifestPath);
  await assert.rejects(
    loadNoobotPluginRuntimeCandidate(options),
    /catalog changed; restart required/,
  );
  await assert.rejects(initialize(), { code: "UNKNOWN_RUNTIME_PARAM" });
  assert.equal(store.read().overrides[key], 7);
  save(store.read(), {});
}

if (phase === "register") {
  await registerAndRemove();
} else {
  assert.equal(phase, "uninstalled");
  assert.equal((await loadNoobotPlugins(options)).loadedCount, 0);
  assert.ok(!initial.catalog.some((definition) => definition.key === key));
  assert.equal(initial.lastChange.actor, "admin");
}
