/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PLUGIN_PROTOCOL_VERSION } from "../src/activation.js";
import { parsePluginManifest, resolvePluginQuickSettings } from "../src/manifest.js";
import {
  loadPluginManifest,
  PLUGIN_MANIFEST_FORMAT_VERSION,
  resolvePluginLocalModule,
} from "../src/manifest-node.js";

const identity = {
  protocolVersion: PLUGIN_PROTOCOL_VERSION,
  id: "fixture",
  name: "Fixture",
  version: "1.0.0",
  enabledByDefault: true,
};

const agent = { entry: "src/agent.js", contributes: {} };
const requires = {};
const references = {
  agent: "./agent.json",
  requires: "./requires.json",
  runtimeParams: ["./scheduler.json", "./limits.json"],
};

function parameter(id, extra) {
  const messages = { name: "Parameter", description: "Test parameter" };
  return {
    kind: "operatorSetting",
    id,
    type: "integer",
    unit: "count",
    minimum: 0,
    maximum: 20,
    defaultValue: 5,
    consumers: ["agent"],
    messages: { "en-US": messages, "zh-CN": messages },
    ...extra,
  };
}

async function setup(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "noobot-manifest-node-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const plugin = path.join(root, "plugin");
  await mkdir(plugin);
  const write = (file, value) => writeFile(path.join(plugin, file), JSON.stringify(value));
  const index = (fragments = references, extra = {}) =>
    write("manifest.json", {
      manifestFormatVersion: PLUGIN_MANIFEST_FORMAT_VERSION,
      ...identity,
      fragments,
      ...extra,
    });
  const scheduler = parameter("executionLimit", { atMost: "totalLimit", reserve: "reserveLimit" });
  const limits = [parameter("totalLimit", { defaultValue: 10 }), parameter("reserveLimit")];
  await Promise.all([
    index(),
    write("agent.json", agent),
    write("requires.json", requires),
    write("scheduler.json", [scheduler]),
    write("limits.json", limits),
  ]);
  return { root, plugin, write, index, scheduler, limits };
}

test("only applicable quick settings enter the execution snapshot", async (t) => {
  const { plugin, index, write } = await setup(t);
  const quick = { kind: "quickSetting", control: "slider" };
  await index({ ...references, runtimeParams: ["./quick.json"] });
  await write("quick.json", [
    parameter("universal", quick),
    parameter("scoped", { ...quick, scenarios: ["programming"] }),
  ]);
  const entries = [{ manifest: await loadPluginManifest(plugin) }];
  assert.deepEqual(resolvePluginQuickSettings(entries, "custom").get("fixture"), { universal: 5 });
  assert.deepEqual(resolvePluginQuickSettings(entries, "programming").get("fixture"), {
    universal: 5,
    scoped: 5,
  });
  assert.throws(
    () => resolvePluginQuickSettings(entries, "custom", { "plugin:fixture:scoped": 6 }),
    /unavailable_plugin_quick_setting:plugin:fixture:scoped/,
  );
});

test("indexed manifest assembles into the normal protocol object without reordering parameters", async (t) => {
  const { plugin, scheduler, limits } = await setup(t);
  assert.deepEqual(
    await loadPluginManifest(plugin),
    parsePluginManifest({
      ...identity,
      entries: { agent: agent.entry },
      contributes: { agent: agent.contributes, runtimeParams: [scheduler, ...limits] },
      requires,
    }),
  );
});

test("optional discovery skips only a missing index, not a missing fragment", async (t) => {
  const { root, plugin } = await setup(t);
  assert.equal(await loadPluginManifest(root, { optional: true }), null);
  await rm(path.join(plugin, "limits.json"));
  await assert.rejects(loadPluginManifest(plugin, { optional: true }), /limits\.json.*ENOENT/);
});

test("manifest index rejects symbolic links and directories", async (context) => {
  const { root, plugin } = await setup(context);
  const index = path.join(plugin, "manifest.json");
  await rm(index);
  await symlink(path.join(root, "outside.json"), index);
  await writeFile(path.join(root, "outside.json"), "{}");
  await assert.rejects(loadPluginManifest(plugin));
  await rm(index);
  await mkdir(index);
  await assert.rejects(loadPluginManifest(plugin), /regular JSON file/);
});

test("rejects wrong versions, inline overrides, recursive, repeated and escaping references", async (t) => {
  const { plugin, index, write } = await setup(t);
  await index(references, { manifestFormatVersion: 0 });
  await assert.rejects(loadPluginManifest(plugin), /manifestFormatVersion/);
  await index(references, { entries: { agent: "somewhere.js" } });
  await assert.rejects(loadPluginManifest(plugin), /unrecognized_keys/);
  await index({ ...references, requires: "./manifest.json" });
  await assert.rejects(loadPluginManifest(plugin), /self-referencing/);
  await index({ ...references, requires: references.agent });
  await assert.rejects(loadPluginManifest(plugin), /duplicate/);
  for (const ref of [
    "./../escape.json",
    "./dir/../escape.json",
    "./dir\\escape.json",
    "/escape.json",
  ]) {
    await index({ ...references, requires: ref });
    await assert.rejects(loadPluginManifest(plugin), /requires/);
  }
  await index();
  await write("agent.json", { ...agent, fragments: { service: "./sub.json" } });
  await assert.rejects(loadPluginManifest(plugin), /agent\.json.*unrecognized_keys/s);
});

test("rejects symbolic references to files outside or inside the plugin root", async (t) => {
  const { root, plugin, index } = await setup(t);
  const outside = path.join(root, "outside.json");
  await writeFile(outside, "{}");
  await symlink(outside, path.join(plugin, "external.json"));
  await index({ ...references, requires: "./external.json" });
  await assert.rejects(loadPluginManifest(plugin), /external\.json.*escapes plugin directory/);
  await symlink(path.join(plugin, "requires.json"), path.join(plugin, "internal.json"));
  await index({ ...references, requires: "./internal.json" });
  await assert.rejects(loadPluginManifest(plugin), /internal\.json.*symbolic fragment paths/);
});

test("a plugin module must resolve to a regular file inside the plugin", async (t) => {
  const { root, plugin, write } = await setup(t);
  await write("module.js", "");
  assert.equal(
    await resolvePluginLocalModule(plugin, "./module.js"),
    await realpath(path.join(plugin, "module.js")),
  );
  await assert.rejects(resolvePluginLocalModule(plugin, "./missing.js"), /missing\.js.*ENOENT/);
  await assert.rejects(
    resolvePluginLocalModule(plugin, "../outside.js"),
    /escapes plugin directory/,
  );
  await mkdir(path.join(plugin, "directory.js"));
  await assert.rejects(resolvePluginLocalModule(plugin, "directory.js"), /regular module file/);
  const outside = path.join(root, "outside.js");
  await writeFile(outside, "");
  await symlink(outside, path.join(plugin, "link.js"));
  await assert.rejects(resolvePluginLocalModule(plugin, "link.js"), /escapes plugin directory/);
});

test("checks parameter uniqueness and relations across fragments", async (t) => {
  const { plugin, write, scheduler, limits } = await setup(t);
  await write("limits.json", [...limits, scheduler]);
  await assert.rejects(loadPluginManifest(plugin), /duplicate runtime parameter: executionLimit/);
  await write("limits.json", limits.slice(0, 1));
  await assert.rejects(
    loadPluginManifest(plugin),
    /invalid runtime parameter reserve: reserveLimit/,
  );
  await write("limits.json", limits.slice(1));
  await assert.rejects(loadPluginManifest(plugin), /invalid runtime parameter upper bound/);
  await write("limits.json", []);
  await assert.rejects(
    loadPluginManifest(plugin),
    /limits\.json.*nonempty runtime parameter array/,
  );
});
