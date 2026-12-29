/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { WORKSPACE_LAYOUT, WORKSPACE_ROOT_LAYOUT } from "@noobot/workspace-protocol/layout";
import { RUNTIME_PARAMS_SCHEMA_VERSION } from "@noobot/shared/runtime-params";

const from = "time.workflow.nodeAgentTimeoutMs";
const to = "plugin:workflow:nodeAgentTimeoutMs";
const script = fileURLToPath(new URL("./migrate-plugin-runtime-params.mjs", import.meta.url));
const serviceDir = fileURLToPath(new URL("../service", import.meta.url));
const migrationEnv = (config) => ({ ...process.env, NOOBOT_GLOBAL_CONFIG_PATH: config });

test("Workflow migration validates conflicts before writing and preserves audit history", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "workflow-runtime-params-migration-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE);
  const config = path.join(root, "config.json");
  const userDir = path.join(root, "user-1");
  const userConfig = path.join(userDir, WORKSPACE_LAYOUT.CONFIG_FILE);
  const runConfig = path.join(root, "run-config-export.json");
  fs.mkdirSync(userDir);
  const document = {
    schemaVersion: 3,
    revision: 1,
    overrides: { [from]: 2345 },
    history: [
      {
        revision: 1,
        actor: "admin",
        at: "2026-12-01T00:00:00Z",
        changes: [{ key: from, before: 18000000, after: 2345 }],
      },
    ],
  };
  const stored = JSON.stringify(document);
  const read = () => fs.readFileSync(file, "utf8");
  const run = (...args) =>
    spawnSync(process.execPath, [script, "--service-dir", serviceDir, ...args], {
      encoding: "utf8",
      timeout: 10000,
      env: migrationEnv(config),
    });
  fs.writeFileSync(file, stored);
  fs.writeFileSync(config, JSON.stringify({ workspace_root: root }));
  fs.writeFileSync(
    runConfig,
    JSON.stringify({ pluginModelConfig: { workflow: { nodeAgentTimeoutMs: 1234 } } }),
  );
  const exportedConflict = run("--config", runConfig, "--write");
  assert.equal(exportedConflict.status, 1);
  assert.ok(
    exportedConflict.stderr.includes(`${runConfig}: pluginModelConfig.workflow.nodeAgentTimeoutMs`),
  );
  assert.equal(read(), stored);
  fs.writeFileSync(runConfig, "{}");
  for (const [plugin, scope, configFile, args] of [
    ["harness", "plugins", userConfig, []],
    ["workflow", "pluginModelConfig", runConfig, ["--config", runConfig]],
  ]) {
    fs.writeFileSync(
      configFile,
      JSON.stringify({ [scope]: { [plugin]: { miniRunnerMaxTurns: 2 } } }),
    );
    for (const mode of [[], ["--write"]]) {
      const conflict = run(...args, ...mode);
      assert.equal(conflict.status, 1);
      assert.ok(conflict.stderr.includes(`${configFile}: ${scope}.${plugin}.miniRunnerMaxTurns`));
      assert.equal(read(), stored);
    }
    fs.writeFileSync(configFile, "{}");
  }
  for (const [scope, mode] of [
    ["plugins", "--write"],
    ["pluginModelConfig", "--startup"],
  ]) {
    fs.writeFileSync(
      userConfig,
      JSON.stringify({ [scope]: { workflow: { nodeAgentTimeoutMs: 1234 } } }),
    );
    const conflict = run(mode);
    assert.equal(conflict.status, 1);
    assert.match(conflict.stderr, /Resolve scoped plugin runtime options/);
    assert.equal(read(), stored);
  }
  for (const [option, harness] of [
    ["jsonlFlushStrategy.maxSize", { jsonlFlushStrategy: { maxSize: 1 } }],
    [
      "jsonlFlushStrategy.onError: expected a boolean",
      { jsonlFlushStrategy: { onError: "false" } },
    ],
    ["jsonlFlushStrategy: expected a boolean options object", { jsonlFlushStrategy: null }],
    ["guidance.analysis.turnsThreshold", { guidance: { analysis: { turnsThreshold: 2 } } }],
    ["guidance.summary.turnsThreshold", { guidance: { summary: { turnsThreshold: 2 } } }],
    [
      "planning.planUpdate.triggerTurnsThreshold",
      { planning: { planUpdate: { triggerTurnsThreshold: 2 } } },
    ],
    [
      "acceptance.phase.triggerTurnsThreshold",
      { acceptance: { phase: { triggerTurnsThreshold: 2 } } },
    ],
  ]) {
    fs.writeFileSync(userConfig, JSON.stringify({ plugins: { harness } }));
    const conflict = run("--write");
    assert.equal(conflict.status, 1);
    assert.ok(conflict.stderr.includes(`plugins.harness.${option}`), conflict.stderr);
    assert.equal(read(), stored);
  }
  const validUserConfig = JSON.stringify({
    plugins: { harness: { jsonlFlushStrategy: { onError: false } } },
  });
  fs.writeFileSync(userConfig, validUserConfig);
  const collision = JSON.stringify({
    ...document,
    overrides: { ...document.overrides, [to]: 1234 },
  });
  fs.writeFileSync(file, collision);
  const duplicate = run("--write");
  assert.equal(duplicate.status, 1);
  assert.match(duplicate.stderr, /both .* are configured/);
  assert.equal(read(), collision);

  const ineffectiveKey = "length.contextPreview.workflowResultTextChars";
  for (const [removedKey, schemaVersion, reason] of [
    [ineffectiveKey, 3, /did not use this override/],
    ...["harness", "workflow"].flatMap((plugin) => [
      [`turn.${plugin}.miniRunnerMaxTurns`, 3, /did not bind tools/],
      [
        `plugin:${plugin}:miniRunnerMaxTurns`,
        RUNTIME_PARAMS_SCHEMA_VERSION,
        /parameter is not editable/,
      ],
    ]),
  ]) {
    const ineffective = JSON.stringify({
      ...document,
      schemaVersion,
      overrides: { [removedKey]: 2 },
    });
    fs.writeFileSync(file, ineffective);
    for (const args of [[], ["--write"]]) {
      const refusal = run(...args);
      assert.equal(refusal.status, 1);
      assert.ok(refusal.stderr.includes(removedKey));
      assert.match(refusal.stderr, reason);
      assert.equal(read(), ineffective);
    }
  }

  fs.writeFileSync(file, stored);
  const check = run("--config", runConfig);
  assert.equal(check.status, 0, check.stderr);
  assert.deepEqual(JSON.parse(check.stdout), {
    mode: "check",
    checkedSources: [config, userConfig, runConfig].sort(),
    sourceSchemaVersion: 3,
    targetSchemaVersion: RUNTIME_PARAMS_SCHEMA_VERSION,
    moved: [{ from, to, value: 2345 }],
    removed: [],
  });
  assert.equal(read(), stored);
  const write = run("--write");
  assert.equal(write.status, 0, write.stderr);
  assert.equal(fs.readFileSync(userConfig, "utf8"), validUserConfig);
  assert.deepEqual(JSON.parse(read()), {
    ...document,
    schemaVersion: RUNTIME_PARAMS_SCHEMA_VERSION,
    overrides: { [to]: 2345 },
  });
  const after = read();
  const repeat = run("--write");
  assert.equal(repeat.status, 0, repeat.stderr);
  assert.deepEqual(JSON.parse(repeat.stdout), {
    mode: "write",
    checkedSources: [config, userConfig].sort(),
    sourceSchemaVersion: RUNTIME_PARAMS_SCHEMA_VERSION,
    targetSchemaVersion: RUNTIME_PARAMS_SCHEMA_VERSION,
    moved: [],
    removed: [],
  });
  const repeatStartup = run("--startup");
  assert.equal(repeatStartup.status, 0, repeatStartup.stderr);
  assert.equal(repeatStartup.stdout, "");
  assert.equal(read(), after);
  assert.deepEqual(
    fs.readdirSync(root).sort(),
    [
      "config.json",
      WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE,
      "run-config-export.json",
      "user-1",
    ].sort(),
  );
});

test("offline migration upgrades old schemas, reports removals, and preserves startup values", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "legacy-runtime-params-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE);
  const config = path.join(root, "config.json");
  fs.writeFileSync(config, JSON.stringify({ workspace_root: root }));
  const run = (...args) =>
    spawnSync(process.execPath, [script, "--service-dir", serviceDir, ...args], {
      encoding: "utf8",
      timeout: 10000,
      env: migrationEnv(config),
    });
  const start = () =>
    spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `
      import { initializePluginRuntimeParams } from ${JSON.stringify(import.meta.resolve("@noobot/plugin-runtime"))};
      import { activeRuntimeParams } from ${JSON.stringify(import.meta.resolve("@noobot/shared/runtime-params"))};
      await initializePluginRuntimeParams({ filePath: ${JSON.stringify(file)} });
      console.log(JSON.stringify(activeRuntimeParams().overrides));
    `,
      ],
      { encoding: "utf8", timeout: 10000 },
    );
  const key = "quantity.memory.maxItems";
  for (const schemaVersion of [1, 2, 3, 4, 5, RUNTIME_PARAMS_SCHEMA_VERSION]) {
    const keys = [
      "turn.harness.modeThresholds.full.analysisTurns",
      "plugin:harness:programmingAnalysisTurns",
    ];
    const stored = JSON.stringify({
      schemaVersion,
      revision: 0,
      history: [],
      overrides: Object.fromEntries(keys.map((item) => [item, 8])),
    });
    fs.writeFileSync(file, stored);
    for (const args of [[], ["--write"]]) {
      const rejected = run(...args);
      assert.equal(rejected.status, 1, rejected.stderr);
      assert.match(rejected.stderr, /Review and remove these global overrides explicitly/);
      for (const item of keys) assert.ok(rejected.stderr.includes(`${item}=8`));
      assert.equal(fs.readFileSync(file, "utf8"), stored);
    }
  }
  const oldV2 = "quantity.client.executionLogDisplayLimit";
  const oldV3 = "length.artifact.artifactEventJournalCacheBytes";
  const oldV5 = "time.client.panelResizeThrottleMs";
  const history = [
    {
      revision: 1,
      actor: "admin",
      at: "2026-12-01T00:00:00Z",
      changes: [
        { key: oldV2, before: 10, after: 25 },
        { key: oldV3, before: 1, after: 2 },
        { key: oldV5, before: 150, after: 275 },
      ],
    },
  ];
  for (const [schemaVersion, removedOverrides] of [
    [1, { [oldV2]: 25, [oldV3]: 2 }],
    [2, { [oldV3]: 2 }],
    [3, {}],
    [4, { [oldV5]: 275 }],
    [5, { "time.tools.taskHeartbeatMs": 12500, "time.tools.taskStaleMs": 35000 }],
  ]) {
    const document = {
      schemaVersion,
      revision: 1,
      overrides: { [key]: 42, ...removedOverrides },
      history,
    };
    const stored = JSON.stringify(document);
    fs.writeFileSync(file, stored);
    const rejected = start();
    assert.equal(rejected.status, 1, rejected.stderr);
    assert.match(rejected.stderr, /run the offline runtime parameter migration/);
    const checked = run();
    assert.equal(checked.status, 0, checked.stderr);
    assert.deepEqual(
      JSON.parse(checked.stdout).removed,
      Object.entries(removedOverrides).map(([key, value]) => ({ key, value })),
    );
    assert.equal(fs.readFileSync(file, "utf8"), stored);
    const written = run("--startup");
    assert.equal(written.status, 0, written.stderr);
    assert.equal(JSON.parse(written.stdout).mode, "startup");
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), {
      ...document,
      schemaVersion: RUNTIME_PARAMS_SCHEMA_VERSION,
      overrides: { [key]: 42 },
    });
    const started = start();
    assert.equal(started.status, 0, started.stderr);
    assert.deepEqual(JSON.parse(started.stdout), { [key]: 42 });
  }
  const invalidV4 = JSON.stringify({
    schemaVersion: 4,
    revision: 0,
    overrides: { [oldV5]: 0 },
    history: [],
  });
  fs.writeFileSync(file, invalidV4);
  const failedV4 = run("--startup");
  assert.equal(failedV4.status, 1, failedV4.stderr);
  assert.ok(failedV4.stderr.includes(`invalid value for ${oldV5}`));
  assert.equal(fs.readFileSync(file, "utf8"), invalidV4);
  for (const overrides of [{ [oldV2]: -1 }, { [oldV3]: 2147483648 }, { [key]: "42" }, []]) {
    const stored = JSON.stringify({ schemaVersion: 1, revision: 0, overrides, history: [] });
    fs.writeFileSync(file, stored);
    const failure = run("--write");
    assert.equal(failure.status, 1, failure.stderr);
    assert.match(failure.stderr, /invalid value|overrides must be an object/);
    assert.equal(fs.readFileSync(file, "utf8"), stored);
    assert.deepEqual(fs.readdirSync(root).sort(), ["config.json", path.basename(file)].sort());
  }
});

test("preflight and service bootstrap select the same non-default migration target", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "runtime-params-target-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const cwd = path.join(root, "service");
  const workspace = path.join(root, "custom-workspace");
  const pluginRootDir = path.join(root, "custom-plugins");
  const snapshot = path.join(root, "startup.json");
  const config = path.join(root, "custom-config.json");
  const decoyConfig = path.join(root, "decoy-config.json");
  const file = path.join(workspace, WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE);
  for (const dir of [cwd, workspace, path.join(root, "plugin")]) fs.mkdirSync(dir);
  fs.cpSync(
    fileURLToPath(new URL("../plugin/noobot-plugin-workflow", import.meta.url)),
    path.join(pluginRootDir, "noobot-plugin-workflow"),
    { recursive: true, filter: (source) => path.basename(source) !== "node_modules" },
  );
  fs.writeFileSync(config, JSON.stringify({ workspace_root: "../custom-workspace" }));
  fs.writeFileSync(decoyConfig, JSON.stringify({ workspace_root: ".." }));
  const legacy = JSON.stringify({
    schemaVersion: 3,
    revision: 0,
    overrides: { [from]: 2345 },
    history: [],
  });
  fs.writeFileSync(file, legacy);

  const options = { cwd, env: migrationEnv(decoyConfig), encoding: "utf8", timeout: 10000 };
  const setup = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import { writeFileSync } from "node:fs";
    import { createDefaultStartupContext } from ${JSON.stringify(import.meta.resolve("../service/services/startup-context-service.js"))};
    const [snapshot, pluginRootDir, config] = process.argv.slice(1);
    const context = createDefaultStartupContext({ cwd: process.cwd(), env: process.env });
    context.paths.pluginRootDir = pluginRootDir;
    context.runtime.env.NOOBOT_GLOBAL_CONFIG_PATH = config;
    writeFileSync(snapshot, JSON.stringify(context));
  `,
      snapshot,
      pluginRootDir,
      "../custom-config.json",
    ],
    options,
  );
  assert.equal(setup.status, 0, setup.stderr);

  const check = spawnSync(
    process.execPath,
    [script, "--service-dir", cwd, "--startup-context", snapshot],
    options,
  );
  assert.equal(check.status, 0, check.stderr);
  const report = JSON.parse(check.stdout);
  assert.deepEqual(report.checkedSources, [config]);
  assert.deepEqual(report.moved, [{ from, to, value: 2345 }]);
  assert.equal(fs.readFileSync(file, "utf8"), legacy);

  const started = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import { initializeServiceRuntimeParams } from ${JSON.stringify(import.meta.resolve("../service/bootstrap/initialize-runtime-params.js"))};
    import { activeRuntimeParams } from ${JSON.stringify(import.meta.resolve("@noobot/shared/runtime-params"))};
    await initializeServiceRuntimeParams({ argv: process.argv.slice(1), cwd: process.cwd(), env: process.env });
    console.log(JSON.stringify(activeRuntimeParams().overrides));
  `,
      "--",
      "--startup-context",
      snapshot,
    ],
    options,
  );
  assert.equal(started.status, 0, started.stderr);
  assert.deepEqual(JSON.parse(started.stdout), { [to]: 2345 });
  assert.equal(
    JSON.parse(fs.readFileSync(file, "utf8")).schemaVersion,
    RUNTIME_PARAMS_SCHEMA_VERSION,
  );
  assert.equal(fs.existsSync(path.join(root, WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE)), false);
});
