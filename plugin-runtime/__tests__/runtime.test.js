/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs, { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  createContributionTransaction,
  createDeclaredFrontendComponentLoader,
  createPluginActivationScope,
  createPluginActivationScopeSync,
  createExtensionRegistry,
  createPluginHostFacade,
  collectNoobotPluginScopedSessionRootDeclarations,
  loadNoobotPlugins,
  resolveLoadedNoobotPlugin,
} from "../src/index.js";

test("frontend component loaders are resolved from manifest declarations", async () => {
  const component = { name: "ExampleCard" };
  const manifest = {
    id: "example",
    contributes: {
      frontend: {
        extensions: [
          {
            id: "example-card",
            point: "message.card.pre",
            component: { module: "./frontend/ExampleCard.vue", export: "default" },
          },
        ],
      },
    },
  };
  const loader = createDeclaredFrontendComponentLoader({
    manifest,
    componentLoaders: { "example-card": async () => ({ default: component }) },
    contributionId: "example-card",
    point: "message.card.pre",
  });
  assert.equal(await loader(), component);
  assert.throws(
    () =>
      createDeclaredFrontendComponentLoader({
        manifest,
        componentLoaders: {},
        contributionId: "example-card",
        point: "message.card.pre",
      }),
    /loader mismatch; missing: example-card/,
  );
});

test("extension registry publishes candidate generations atomically", () => {
  const registry = createExtensionRegistry({ pointDefinitions: { point: { strategy: "multi" } } });
  registry.replacePlugin("demo", [{ point: "point", contribution: { id: "old", value: "old" } }]);
  const candidate = registry.createGeneration();
  candidate.replacePlugin("demo", [{ point: "point", contribution: { id: "new", value: "new" } }]);
  assert.equal(registry.list("point")[0].id, "old");
  registry.publish(candidate);
  candidate.removePlugin("demo");
  assert.equal(registry.list("point")[0].id, "new");
});

function registryIds(registry, point) {
  return registry.resolve(point).map(({ id }) => id);
}

function createOwnedRegistry() {
  const registry = createExtensionRegistry({
    pointDefinitions: { pre: { strategy: "multi" }, post: { strategy: "multi" } },
  });
  registry.contribute("pre", { id: "owned-pre", pluginId: "owned" });
  registry.contribute("post", { id: "owned-post", pluginId: "owned" });
  registry.contribute("pre", { id: "other-pre", pluginId: "other" });
  return registry;
}

test("extension registry removes every contribution owned by a plugin", () => {
  const registry = createOwnedRegistry();
  registry.removePlugin("owned");
  assert.deepEqual(registryIds(registry, "pre"), ["other-pre"]);
  assert.deepEqual(registryIds(registry, "post"), []);
});

test("extension registry replaces only the owning plugin contributions in one commit", () => {
  const registry = createOwnedRegistry();
  registry.replacePlugin("owned", [{ point: "post", contribution: { id: "owned-new" } }]);
  assert.deepEqual(registryIds(registry, "pre"), ["other-pre"]);
  assert.deepEqual(registryIds(registry, "post"), ["owned-new"]);
});

test("extension registry keeps the previous registration when a replacement is invalid", () => {
  const registry = createOwnedRegistry();
  assert.throws(
    () =>
      registry.replacePlugin("owned", [
        { point: "pre", contribution: { id: "new-pre" } },
        { point: "unknown", contribution: { id: "invalid" } },
      ]),
    /unknown extension point "unknown"/,
  );
  assert.deepEqual(registryIds(registry, "pre"), ["other-pre", "owned-pre"]);
  assert.deepEqual(registryIds(registry, "post"), ["owned-post"]);
});

async function writeIndexedManifest(pluginDir, { entries, contributes, requires, ...identity }) {
  const fragments = { requires: "./requires.json" };
  const write = (name, value) => writeFile(path.join(pluginDir, name), JSON.stringify(value));
  await write(fragments.requires, requires);
  for (const [surface, entry] of Object.entries(entries)) {
    fragments[surface] = `./${surface}.json`;
    await write(fragments[surface], { entry, contributes: contributes[surface] });
  }
  if (contributes.runtimeParams) {
    fragments.runtimeParams = ["./parameters.json"];
    await write(fragments.runtimeParams[0], contributes.runtimeParams);
  }
  const manifestPath = path.join(pluginDir, "manifest.json");
  await write("manifest.json", { manifestFormatVersion: 1, ...identity, fragments });
  return manifestPath;
}

test("runtime loads only Manifest V2 activate entries", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "noobot-plugin-runtime-"));
  const pluginDir = path.join(root, "example");
  await mkdir(pluginDir);
  await writeIndexedManifest(pluginDir, {
    protocolVersion: 2,
    id: "example",
    name: "example",
    version: "1.0.0",
    entries: { agent: "agent.mjs" },
    contributes: {
      agent: {
        hooks: { registers: [{ id: "before-turn", point: "agent.before_turn" }], emits: [] },
      },
    },
    requires: { ports: ["hooks.register"], permissions: [], authenticatedRoutes: [] },
    enabledByDefault: true,
  });
  await writeFile(
    path.join(pluginDir, "agent.mjs"),
    `export function activate(){return {protocolVersion:2,pluginId:"example",surface:"agent",dispose(){}}}`,
  );
  const runtime = await loadNoobotPlugins({ pluginRootDir: root, surface: "agent" });
  assert.equal(runtime.loadedCount, 1);
  assert.equal(runtime.errors.length, 0);
  const entry = resolveLoadedNoobotPlugin(runtime, "example");
  assert.equal(entry.pluginId, "example");
  assert.equal(typeof entry.activate, "function");
});

async function createExternalRuntimeParamPlugin(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "noobot-plugin-snapshot-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const pluginDir = path.join(root, "example");
  await mkdir(pluginDir);
  const manifest = {
    protocolVersion: 2,
    id: "example",
    name: "Example",
    version: "1.0.0",
    entries: { agent: "agent.mjs" },
    contributes: {
      agent: {
        hooks: { registers: [{ id: "before-turn", point: "agent.before_turn" }], emits: [] },
      },
      runtimeParams: [
        {
          kind: "operatorSetting",
          id: "limit",
          type: "integer",
          unit: "count",
          minimum: 1,
          maximum: 10,
          defaultValue: 2,
          consumers: ["agent"],
          messages: {
            "en-US": { name: "Limit", description: "Operation limit" },
            "zh-CN": { name: "上限", description: "操作上限" },
          },
        },
      ],
    },
    requires: { ports: ["hooks.register"], permissions: [], authenticatedRoutes: [] },
    enabledByDefault: true,
  };
  const manifestPath = await writeIndexedManifest(pluginDir, manifest);
  return { root, pluginDir, manifestPath, manifest };
}

test("a consumer without an initialized parameter snapshot is rejected before importing its entry", async (t) => {
  const { root, pluginDir } = await createExternalRuntimeParamPlugin(t);
  await writeFile(path.join(pluginDir, "agent.mjs"), 'throw new Error("entry was imported");');
  const runtime = await loadNoobotPlugins({ pluginRootDir: root, surface: "agent" });
  assert.equal(runtime.loadedCount, 0);
  assert.deepEqual(
    runtime.errors.map(({ message }) => message),
    ["runtime parameter snapshot missing plugin:example:limit for agent"],
  );
});

test("external plugin parameters register before entry import and survive rejected refreshes", async (t) => {
  const { root, manifestPath } = await createExternalRuntimeParamPlugin(t);
  const probe = fileURLToPath(
    new URL("./helpers/runtime-params-lifecycle-probe.js", import.meta.url),
  );
  for (const phase of ["register", "uninstalled"]) {
    const child = spawnSync(process.execPath, [probe, root, manifestPath, phase], {
      encoding: "utf8",
      timeout: 10000,
    });
    assert.equal(child.error, undefined, phase);
    assert.equal(child.status, 0, `${phase}: ${child.stderr}`);
  }
});

test("capability facade exposes only surface-declared host ports", () => {
  const entry = {
    pluginId: "example",
    surface: "service",
    manifest: {
      requires: { ports: ["hooks.register", "routes.bind", "model.invoke"] },
    },
  };
  const host = createPluginHostFacade({
    entry,
    capabilityAdapters: {
      "hooks.register": { path: ["hooks", "register"], value: () => "hook" },
      "routes.bind": { path: ["routes", "bind"], value: () => "route" },
      "model.invoke": { path: ["model", "invoke"], value: () => "model" },
    },
  });
  assert.deepEqual(Object.keys(host).sort(), ["hooks", "routes"]);
  assert.equal(host.hooks.register(), "hook");
  assert.equal(host.routes.bind(), "route");
});

test("capability facade freezes owned containers without freezing host-owned capabilities", () => {
  const logger = { info() {} };
  const service = { read() {} };
  const publicContext = { metadata: { name: "demo" }, logger };
  const entry = {
    pluginId: "example",
    surface: "service",
    manifest: { requires: { ports: ["service.sessions.read"] } },
  };
  const host = createPluginHostFacade({
    entry,
    publicContext,
    capabilityAdapters: {
      "service.sessions.read": { path: ["services", "sessions"], value: service },
    },
  });

  assert.equal(Object.isFrozen(host), true);
  assert.equal(Object.isFrozen(publicContext.metadata), false);
  assert.equal(Object.isFrozen(logger), false);
  assert.equal(host.metadata, publicContext.metadata);
  assert.equal(host.logger, logger);
  assert.equal(host.services.sessions, service);
  assert.equal(Object.isFrozen(host.services), true);
  assert.equal(Object.isFrozen(service), false);
});

test("capability facade rejects paths that would mutate public context", () => {
  const entry = {
    pluginId: "example",
    surface: "service",
    manifest: { requires: { ports: ["service.sessions.read"] } },
  };
  assert.throws(
    () =>
      createPluginHostFacade({
        entry,
        publicContext: { services: {} },
        capabilityAdapters: {
          "service.sessions.read": { path: ["services", "sessions"], value: {} },
        },
      }),
    /conflicts with public context/,
  );
});

test("capability facade defines dynamic path segments without invoking object prototype setters", () => {
  const entry = {
    pluginId: "example",
    surface: "service",
    manifest: { requires: { ports: ["service.sessions.read"] } },
  };
  const host = createPluginHostFacade({
    entry,
    capabilityAdapters: {
      "service.sessions.read": { path: ["__proto__", "polluted"], value: "owned" },
    },
  });
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(Object.hasOwn(host, "__proto__"), true);
  assert.equal(host.__proto__.polluted, "owned");
});

test("activation scope rolls back committed contributions and disposes in reverse order", async () => {
  const calls = [];
  const entry = (pluginId, fail = false) => ({
    pluginId,
    surface: "service",
    manifest: { id: pluginId, version: "1.0.0", protocolVersion: 2, requires: { ports: [] } },
    activate() {
      calls.push(`activate:${pluginId}`);
      if (fail) throw new Error(`failed:${pluginId}`);
      return {
        protocolVersion: 2,
        pluginId,
        surface: "service",
        dispose: () => calls.push(`dispose:${pluginId}`),
      };
    },
  });
  await assert.rejects(
    () =>
      createPluginActivationScope({
        entries: [entry("one"), entry("two", true)],
        hostFactory: () => Object.freeze({}),
        transactionFactory: (item) =>
          createContributionTransaction({
            commit: () => calls.push(`commit:${item.pluginId}`),
            rollback: () => calls.push(`rollback:${item.pluginId}`),
          }),
      }),
    /failed:two/,
  );
  assert.deepEqual(calls, [
    "activate:one",
    "commit:one",
    "activate:two",
    "rollback:two",
    "rollback:one",
    "dispose:one",
  ]);
});

test("activation rollback attempts every plugin once and preserves the activation failure", async () => {
  const calls = [];
  const entry = (pluginId, fail = false) => ({
    pluginId,
    surface: "service",
    manifest: { id: pluginId, version: "1.0.0", protocolVersion: 2, requires: { ports: [] } },
    activate() {
      if (fail) throw new Error("activation failed");
      return {
        protocolVersion: 2,
        pluginId,
        surface: "service",
        dispose() {
          calls.push(`dispose:${pluginId}`);
          if (pluginId === "two") throw new Error("dispose failed");
        },
      };
    },
  });

  let error;
  try {
    await createPluginActivationScope({
      entries: [entry("one"), entry("two"), entry("three", true)],
      hostFactory: () => Object.freeze({}),
      transactionFactory: (item) =>
        createContributionTransaction({
          commit() {},
          rollback() {
            calls.push(`rollback:${item.pluginId}`);
            if (item.pluginId === "one") throw new Error("rollback failed");
          },
        }),
    });
  } catch (caught) {
    error = caught;
  }

  assert.equal(error instanceof AggregateError, true);
  assert.equal(error.cause?.message, "activation failed");
  assert.deepEqual(calls, [
    "rollback:three",
    "rollback:two",
    "dispose:two",
    "rollback:one",
    "dispose:one",
  ]);
});

test("scope disposal is failure-isolated, terminal, and records deactivation", async () => {
  const calls = [];
  const entries = ["one", "two"].map((pluginId) => ({
    pluginId,
    surface: "service",
    manifest: { id: pluginId, version: "1.0.0", protocolVersion: 2, requires: { ports: [] } },
    activate() {
      return {
        protocolVersion: 2,
        pluginId,
        surface: "service",
        dispose() {
          calls.push(`dispose:${pluginId}`);
          if (pluginId === "two") throw new Error("dispose failed");
        },
      };
    },
  }));
  const scope = await createPluginActivationScope({
    entries,
    hostFactory: () => Object.freeze({}),
    transactionFactory: (entry) =>
      createContributionTransaction({
        commit() {},
        rollback() {
          calls.push(`rollback:${entry.pluginId}`);
        },
      }),
  });

  await assert.rejects(() => scope.dispose(), /dispose failed/);
  await assert.rejects(() => scope.dispose(), /dispose failed/);
  assert.equal(scope.disposed, true);
  assert.deepEqual(calls, ["rollback:two", "dispose:two", "rollback:one", "dispose:one"]);
  assert.equal(scope.getActivation("one"), undefined);
  assert.equal(
    scope.lifecycleEvents.filter((event) => event.event === "plugin.deactivated").length,
    1,
  );
  assert.equal(scope.lifecycleEvents.filter((event) => event.event === "plugin.failed").length, 1);
});

test("synchronous scope disposal attempts every plugin exactly once after failure", () => {
  const calls = [];
  const entries = ["one", "two"].map((pluginId) => ({
    pluginId,
    surface: "service",
    manifest: { id: pluginId, version: "1.0.0", protocolVersion: 2, requires: { ports: [] } },
    activate() {
      return {
        protocolVersion: 2,
        pluginId,
        surface: "service",
        dispose() {
          calls.push(pluginId);
          if (pluginId === "two") throw new Error("sync dispose failed");
        },
      };
    },
  }));
  const scope = createPluginActivationScopeSync({ entries, hostFactory: () => Object.freeze({}) });
  assert.throws(() => scope.dispose(), /sync dispose failed/);
  scope.dispose();
  assert.deepEqual(calls, ["two", "one"]);
});

test("synchronous scope defers disposal until the final execution lease is released", () => {
  const calls = [];
  const entry = {
    pluginId: "leased",
    surface: "service",
    manifest: {
      id: "leased",
      version: "1.0.0",
      protocolVersion: 2,
      requires: { ports: [] },
    },
    activate() {
      return {
        protocolVersion: 2,
        pluginId: "leased",
        surface: "service",
        dispose() {
          calls.push("dispose");
        },
      };
    },
  };
  const scope = createPluginActivationScopeSync({
    entries: [entry],
    hostFactory: () => Object.freeze({}),
  });
  const releaseFirst = scope.retain();
  const releaseSecond = scope.retain();

  scope.dispose();
  assert.equal(scope.disposed, false);
  assert.deepEqual(calls, []);
  assert.throws(() => scope.retain(), /closing/);

  releaseFirst();
  releaseFirst();
  assert.equal(scope.disposed, false);
  releaseSecond();
  releaseSecond();

  assert.equal(scope.disposed, true);
  assert.deepEqual(calls, ["dispose"]);
});

test("lifecycle reporting failures do not interrupt scope cleanup", async () => {
  const calls = [];
  const entries = ["one", "two"].map((pluginId) => ({
    pluginId,
    surface: "service",
    manifest: { id: pluginId, version: "1.0.0", protocolVersion: 2, requires: { ports: [] } },
    activate() {
      return {
        protocolVersion: 2,
        pluginId,
        surface: "service",
        dispose() {
          calls.push(pluginId);
        },
      };
    },
  }));
  const scope = await createPluginActivationScope({
    entries,
    hostFactory: () => Object.freeze({}),
    lifecycleSink(record) {
      if (record.event === "plugin.deactivating" && record.pluginId === "two") {
        throw new Error("lifecycle sink failed");
      }
    },
  });

  await assert.rejects(() => scope.dispose(), /lifecycle sink failed/);
  assert.deepEqual(calls, ["two", "one"]);
  await assert.rejects(() => scope.dispose(), /lifecycle sink failed/);
  assert.deepEqual(calls, ["two", "one"]);
});

test("concurrent asynchronous disposal shares one completion and one failure", async () => {
  let release;
  let disposalCalls = 0;
  const entry = {
    pluginId: "one",
    surface: "service",
    manifest: { id: "one", version: "1.0.0", protocolVersion: 2, requires: { ports: [] } },
    activate() {
      return {
        protocolVersion: 2,
        pluginId: "one",
        surface: "service",
        dispose() {
          disposalCalls += 1;
          return new Promise((_, reject) => {
            release = () => reject(new Error("cleanup failed"));
          });
        },
      };
    },
  };
  const scope = await createPluginActivationScope({
    entries: [entry],
    hostFactory: () => Object.freeze({}),
  });
  const first = scope.dispose();
  const second = scope.dispose();
  assert.equal(first, second);
  await new Promise((resolve) => setImmediate(resolve));
  release();
  await assert.rejects(() => first, /cleanup failed/);
  await assert.rejects(() => second, /cleanup failed/);
  assert.equal(disposalCalls, 1);
});

test("scope disposal preserves a primary failure when cleanup also fails", async () => {
  const entry = {
    pluginId: "one",
    surface: "service",
    manifest: { id: "one", version: "1.0.0", protocolVersion: 2, requires: { ports: [] } },
    activate() {
      return {
        protocolVersion: 2,
        pluginId: "one",
        surface: "service",
        dispose() {
          throw new Error("cleanup failed");
        },
      };
    },
  };
  const scope = await createPluginActivationScope({
    entries: [entry],
    hostFactory: () => Object.freeze({}),
  });
  const primary = new Error("publication failed");
  let error;
  try {
    await scope.dispose({ cause: primary });
  } catch (caught) {
    error = caught;
  }
  assert.equal(error instanceof AggregateError, true);
  assert.equal(error.cause, primary);
  assert.deepEqual(
    error.errors.map((item) => item.message),
    ["publication failed", "cleanup failed"],
  );
});

test("runtime rejects legacy manifests instead of translating them", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "noobot-plugin-runtime-legacy-"));
  const pluginDir = path.join(root, "legacy");
  await mkdir(pluginDir);
  await writeFile(
    path.join(pluginDir, "manifest.json"),
    JSON.stringify({
      id: "legacy",
      name: "legacy",
      version: "1.0.0",
      apiVersion: "1",
      capabilities: ["agent.register"],
      entries: { agent: "agent.mjs" },
      enabledByDefault: true,
    }),
  );
  await writeFile(path.join(pluginDir, "agent.mjs"), "export function registerNoobotPlugin(){}\n");
  const runtime = await loadNoobotPlugins({ pluginRootDir: root, surface: "agent" });
  assert.equal(runtime.loadedCount, 0);
  assert.match(runtime.errors[0].message, /protocolVersion|unrecognized/i);
});

test("scoped session root declarations come from every installed manifest without loading entries", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "noobot-plugin-runtime-roots-"));
  const writeManifest = async (id, agent, extra = {}) => {
    await mkdir(path.join(root, id));
    await writeIndexedManifest(path.join(root, id), {
      protocolVersion: 2,
      id,
      name: id,
      version: "1.0.0",
      enabledByDefault: true,
      entries: { agent: "missing-entry.mjs" },
      contributes: { agent },
      requires: { ports: [], permissions: [], authenticatedRoutes: [] },
      ...extra,
    });
  };
  try {
    await writeManifest(
      "disabled",
      { scopedSessionRoots: ["session"] },
      { enabledByDefault: false },
    );
    await writeManifest("plain", {});
    assert.deepEqual(
      await collectNoobotPluginScopedSessionRootDeclarations({ pluginRootDir: root }),
      [{ pluginId: "disabled", scopedSessionRoots: ["session"] }],
    );
    await writeManifest("invalid", { scopedSessionRoots: ["a", "a"] });
    await assert.rejects(
      collectNoobotPluginScopedSessionRootDeclarations({ pluginRootDir: root }),
      /scoped session roots must be unique/,
    );
    const emptyRoot = path.join(root, "empty");
    await mkdir(emptyRoot);
    assert.deepEqual(
      await collectNoobotPluginScopedSessionRootDeclarations({ pluginRootDir: emptyRoot }),
      [],
    );
    const absentRoot = path.join(root, "absent");
    await assert.rejects(
      collectNoobotPluginScopedSessionRootDeclarations({ pluginRootDir: absentRoot }),
      {
        code: "ENOENT",
      },
    );
    await assert.rejects(loadNoobotPlugins({ pluginRootDir: absentRoot, surface: "agent" }), {
      code: "ENOENT",
    });

    const obstructedRoot = path.join(root, "obstructed-root");
    await writeFile(obstructedRoot, "obstruction");
    for (const pluginRootDir of [obstructedRoot, path.join(obstructedRoot, "plugins")]) {
      const nativeError = await fs.readdir(pluginRootDir, { withFileTypes: true }).then(
        () => assert.fail(`Expected native directory scan to reject ${pluginRootDir}`),
        (error) => error,
      );
      const expected = {
        code: nativeError.code,
        path: nativeError.path,
        syscall: nativeError.syscall,
      };
      await assert.rejects(loadNoobotPlugins({ pluginRootDir, surface: "agent" }), expected);
      await assert.rejects(
        collectNoobotPluginScopedSessionRootDeclarations({ pluginRootDir }),
        expected,
      );
    }

    const lockedRoot = path.join(root, "locked-root");
    await mkdir(lockedRoot);
    const readdir = fs.readdir.bind(fs);
    const denied = Object.assign(new Error("plugin root access denied"), {
      code: "EACCES",
      path: lockedRoot,
      syscall: "scandir",
    });
    const accessFailure = t.mock.method(fs, "readdir", async (target, ...args) => {
      if (target === lockedRoot) throw denied;
      return readdir(target, ...args);
    });
    try {
      await assert.rejects(
        collectNoobotPluginScopedSessionRootDeclarations({ pluginRootDir: lockedRoot }),
        (error) => error === denied,
      );
      await assert.rejects(
        loadNoobotPlugins({ pluginRootDir: lockedRoot, surface: "agent" }),
        (error) => error === denied,
      );
    } finally {
      accessFailure.mock.restore();
    }

    const loopRoot = path.join(root, "loop-root");
    await symlink(loopRoot, loopRoot, "junction");
    await assert.rejects(loadNoobotPlugins({ pluginRootDir: loopRoot, surface: "agent" }), {
      code: "ELOOP",
    });
    await assert.rejects(
      collectNoobotPluginScopedSessionRootDeclarations({ pluginRootDir: loopRoot }),
      { code: "ELOOP" },
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("duplicate plugin ids are rejected before selecting or importing a surface", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "noobot-plugin-duplicate-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const surface of ["agent", "service"]) {
    const pluginDir = path.join(root, surface);
    await mkdir(pluginDir);
    await writeIndexedManifest(pluginDir, {
      protocolVersion: 2,
      id: "duplicate",
      name: "Duplicate",
      version: "1.0.0",
      enabledByDefault: true,
      entries: { [surface]: "not-imported.mjs" },
      contributes: { [surface]: {} },
      requires: {},
    });
  }
  await assert.rejects(
    loadNoobotPlugins({ pluginRootDir: root }),
    /duplicate plugin id: duplicate/,
  );
  await assert.rejects(
    collectNoobotPluginScopedSessionRootDeclarations({ pluginRootDir: root }),
    /duplicate plugin id: duplicate/,
  );
});
