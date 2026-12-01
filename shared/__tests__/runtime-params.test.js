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
import {
  createDefaultRuntimeParamsDocument,
  migrateRuntimeParamsDocument,
  RUNTIME_PARAM_CATALOG,
  RUNTIME_PARAMS_SCHEMA_VERSION,
  validateRuntimeOverrides,
  validateRuntimeParamsDocument,
} from "../runtime-params.js";
import {
  createRuntimeParamsStore,
  readRuntimeParamsDocument,
  assertRuntimeParamsFileWriteAllowed,
} from "../runtime-params-node.js";
import { runtimeParamsZhCN } from "../../i18n/src/client/locales/runtime-params-zh-CN.js";
import { runtimeParamsEnUS } from "../../i18n/src/client/locales/runtime-params-en-US.js";

const key = "quantity.memory.maxItems";
const retiredV3Keys = [
  "length.artifact.artifactEventJournalCacheBytes",
  "length.artifact.authorityOutboxJournalTailGuardBytes",
  "length.artifact.turnMaterializerIdentityCacheBytes",
  "length.artifact.turnMaterializerPayloadCacheBytes",
  "length.artifact.verifiedCheckpointIdentityCacheBytes",
  "length.artifact.verifiedSnapshotCacheBytes",
  "length.contextPreview.planningCompactTextChars",
  "length.toolIO.connectorCommandFileBytes",
  "quantity.agentProxy.maxReplayEvents",
  "quantity.artifact.checkpointVerificationConcurrency",
  "quantity.eventProtocol.authorityOutboxProjectionCacheSessions",
  "quantity.web.readableExtractMaxLines",
  "time.agent.snapshotIdentityGuardMs",
  "turn.subTasks.processConnectorToolMaxToolLoopTurns",
  "turn.subTasks.processContentTaskMaxToolLoopTurns",
];
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "runtime-params-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "runtime-params.json");
  return { file, store: createRuntimeParamsStore(file) };
}

test("catalog has unique keys, valid defaults, and translated names and descriptions", () => {
  assert.equal(
    new Set(RUNTIME_PARAM_CATALOG.map((item) => item.key)).size,
    RUNTIME_PARAM_CATALOG.length,
  );
  assert.deepEqual(validateRuntimeOverrides({}), {});
  for (const item of RUNTIME_PARAM_CATALOG) {
    assert.ok(Number.isSafeInteger(item.defaultValue));
    assert.ok(item.defaultValue >= item.minimum, item.key);
    assert.ok(item.defaultValue <= item.maximum, item.key);
    if (["time", "length"].includes(item.category)) assert.notEqual(item.unit, "count", item.key);
    for (const messages of [runtimeParamsZhCN, runtimeParamsEnUS]) {
      for (const translationKey of [
        item.nameKey,
        item.descriptionKey,
        `runtimeParams.categories.${item.category}`,
        `runtimeParams.modules.${item.module}`,
      ]) {
        const text = translationKey
          .split(".")
          .slice(1)
          .reduce((value, part) => value?.[part], messages);
        assert.equal(typeof text, "string", translationKey);
        assert.ok(text.trim(), translationKey);
      }
    }
  }
});

test("invalid values, unknown keys, fixed constraints and inconsistent bounds are rejected", () => {
  for (const overrides of [
    { [key]: -1 },
    { [key]: 1.5 },
    { [key]: "4" },
    { [key]: null },
    { missing: 4 },
    { "length.connectorSecrets.keyBytes": 64 },
    { "quantity.eventProtocol.thinkingToolEventLimit": 20 },
    { "time.agent.minRunTimeoutMs": 2000, "time.agent.runTimeoutMs": 1000 },
  ])
    assert.throws(() => validateRuntimeOverrides(overrides));
});

test("override keys come from the catalog and cannot inject object properties", () => {
  for (const name of ["__proto__", "constructor", "prototype", "toString"]) {
    assert.throws(() => validateRuntimeOverrides(JSON.parse(`{"${name}":42}`)), {
      code: "UNKNOWN_RUNTIME_PARAM",
    });
  }
  const overrides = validateRuntimeOverrides({ [key]: 42 });
  assert.equal(Object.getPrototypeOf(overrides), Object.prototype);
  assert.deepEqual(overrides, { [key]: 42 });
  const definition = RUNTIME_PARAM_CATALOG.find((item) => item.key === key);
  assert.deepEqual(validateRuntimeOverrides({ [key]: definition.defaultValue }), {});
});

test("save is atomic, audited, revision guarded, and does not change the active snapshot", (t) => {
  const { file, store } = fixture(t);
  const saved = store.save({ revision: 0, overrides: { [key]: 42 } }, "admin");
  assert.equal(saved.revision, 1);
  assert.equal(saved.activeRevision, 0);
  assert.equal(saved.restartRequired, true);
  assert.equal(saved.catalog.find((item) => item.key === key).savedValue, 42);
  assert.notEqual(saved.catalog.find((item) => item.key === key).activeValue, 42);
  const before = fs.readFileSync(file, "utf8");
  assert.throws(() => store.save({ revision: 0, overrides: {} }, "admin"), {
    code: "RUNTIME_PARAMS_CONFLICT",
    statusCode: 409,
  });
  assert.throws(() => store.save({ revision: 1, overrides: { [key]: -1 } }, "admin"));
  assert.equal(fs.readFileSync(file, "utf8"), before);
  const lockRecord = "00000000-0000-4000-8000-000000000000";
  fs.writeFileSync(`${file}.lock`, lockRecord);
  assert.throws(() => store.save({ revision: 1, overrides: {} }, "admin"), {
    code: "RUNTIME_PARAMS_BUSY",
    statusCode: 409,
  });
  fs.writeFileSync(`${file}.lock`, `${process.pid}:${lockRecord}`);
  assert.throws(() => store.save({ revision: 1, overrides: {} }, "admin"), {
    code: "RUNTIME_PARAMS_BUSY",
    statusCode: 409,
  });
  fs.writeFileSync(`${file}.lock`, "");
  assert.throws(() => store.save({ revision: 1, overrides: {} }, "admin"), {
    code: "RUNTIME_PARAMS_LOCK_CORRUPTED",
    statusCode: 500,
  });
  assert.equal(fs.readFileSync(file, "utf8"), before);
  fs.writeFileSync(`${file}.lock`, lockRecord);
  const expired = new Date(Date.now() - 120000);
  fs.utimesSync(`${file}.lock`, expired, expired);
  const restored = store.save({ revision: 1, overrides: {} }, "admin");
  assert.equal(restored.revision, 2);
  assert.deepEqual(restored.overrides, {});
  const document = readRuntimeParamsDocument(file);
  assert.equal(document.history.length, 2);
  assert.equal(document.history[0].changes[0].after, 42);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), [path.basename(file)]);
});

test("a lock replaced during save reports corruption and keeps the work failure as cause", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "runtime-params-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "runtime-params.json");
  const workFailure = new Error("active snapshot unavailable");
  const store = createRuntimeParamsStore(file, {
    active: () => {
      fs.writeFileSync(`${file}.lock`, "00000000-0000-4000-8000-000000000001");
      throw workFailure;
    },
  });
  assert.throws(
    () => store.save({ revision: 0, overrides: { [key]: 42 } }, "admin"),
    (error) => error.code === "RUNTIME_PARAMS_LOCK_CORRUPTED" && error.cause === workFailure,
  );
});

test("invalid requests never create a parameter document", (t) => {
  const { file, store } = fixture(t);
  assert.throws(() => store.save({ revision: 0, overrides: { [key]: -1 } }, "admin"));
  assert.throws(() => fs.readFileSync(file), { code: "ENOENT" });
  assert.throws(() =>
    validateRuntimeParamsDocument({ ...createDefaultRuntimeParamsDocument(), revision: 1 }),
  );
  fs.writeFileSync(file, "{", { flag: "wx" });
  assert.throws(
    () => readRuntimeParamsDocument(file),
    (error) =>
      error.code === "INVALID_RUNTIME_PARAMS_DOCUMENT" &&
      error.statusCode === 400 &&
      error.message.includes(file) &&
      error.cause instanceof SyntaxError,
  );
});

test("malformed audit changes are rejected instead of accepted as authoritative history", () => {
  for (const changes of [
    [null],
    [{ key: "missing", before: 1, after: 2 }],
    [{ key, before: "1", after: 2 }],
    [{ key, before: 2, after: 2 }],
    [
      { key, before: 1, after: 2 },
      { key, before: 2, after: 3 },
    ],
  ]) {
    assert.throws(
      () =>
        validateRuntimeParamsDocument({
          schemaVersion: RUNTIME_PARAMS_SCHEMA_VERSION,
          revision: 1,
          overrides: { [key]: 2 },
          history: [{ revision: 1, actor: "admin", at: new Date().toISOString(), changes }],
        }),
      { code: "INVALID_RUNTIME_PARAMS_DOCUMENT" },
    );
  }
});

test("fixed thresholds read before initialization; editable thresholds require the snapshot", () => {
  const script = `
    import {QUANTITY_THRESHOLDS} from ${JSON.stringify(new URL("../quantity-thresholds.js", import.meta.url).href)};
    import {TIME_THRESHOLDS} from ${JSON.stringify(new URL("../time-thresholds.js", import.meta.url).href)};
    import {LENGTH_THRESHOLDS} from ${JSON.stringify(new URL("../length-thresholds.js", import.meta.url).href)};
    import {activateRuntimeParams, RUNTIME_PARAMS_SCHEMA_VERSION} from ${JSON.stringify(new URL("../runtime-params.js", import.meta.url).href)};
    const fixed = [QUANTITY_THRESHOLDS.attachments.maxFileCount, TIME_THRESHOLDS.service.startupStallTimeoutMs, LENGTH_THRESHOLDS.desktopLogging.maxFileBytes];
    let rejected = false;
    try { void LENGTH_THRESHOLDS.modelProxy.logFileBytes; } catch { rejected = true; }
    if (!rejected) throw new Error('uninitialized editable read was accepted');
    activateRuntimeParams({schemaVersion: RUNTIME_PARAMS_SCHEMA_VERSION, revision: 7, overrides: {'quantity.memory.maxItems': 17, 'length.modelProxy.logFileBytes': 4096}});
    console.log(JSON.stringify({fixed: fixed.every(Number.isSafeInteger), value: QUANTITY_THRESHOLDS.memory.maxItems, proxy: LENGTH_THRESHOLDS.modelProxy.logFileBytes}));
  `;
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
  });
  assert.equal(child.status, 0, child.stderr);
  assert.deepEqual(JSON.parse(child.stdout), { fixed: true, value: 17, proxy: 4096 });
  for (const fixedKey of [
    "quantity.attachments.maxFileCount",
    "time.service.startupStallTimeoutMs",
    "length.desktopLogging.maxFileBytes",
  ])
    assert.throws(() => validateRuntimeOverrides({ [fixedKey]: 1 }), fixedKey);
});

test("generic writes reject protected file, temporary siblings and symlink aliases", (t) => {
  const { file } = fixture(t);
  fs.writeFileSync(file, "{}");
  const aliasRoot = fs.mkdtempSync(path.join(os.tmpdir(), "runtime-params-alias-"));
  t.after(() => fs.rmSync(aliasRoot, { recursive: true, force: true }));
  const directoryAlias = path.join(aliasRoot, "managed");
  fs.symlinkSync(
    path.dirname(file),
    directoryAlias,
    process.platform === "win32" ? "junction" : "dir",
  );
  const alias = path.join(directoryAlias, path.basename(file));
  for (const target of [
    file,
    `${file}.lock`,
    `${file}.test.tmp`,
    alias,
    `${alias}.lock`,
    `${alias}.test.tmp`,
  ]) {
    assert.throws(() => assertRuntimeParamsFileWriteAllowed(target, file), { statusCode: 403 });
  }
  assert.doesNotThrow(() =>
    assertRuntimeParamsFileWriteAllowed(path.join(path.dirname(file), "other.json"), file),
  );
});

test("v1 and v2 retire all unused overrides without losing live values or audit history", () => {
  for (const schemaVersion of [1, 2]) {
    const document = {
      schemaVersion,
      revision: 1,
      overrides: { [key]: 42, ...Object.fromEntries(retiredV3Keys.map((name) => [name, 2])) },
      history: [
        {
          revision: 1,
          actor: "admin",
          at: "2026-12-01T00:00:00Z",
          changes: retiredV3Keys.map((name) => ({ key: name, before: 1, after: 2 })),
        },
      ],
    };
    const migrated = migrateRuntimeParamsDocument(document);
    assert.deepEqual(validateRuntimeParamsDocument(migrated).overrides, { [key]: 42 });
    assert.equal(migrated.history, document.history);
    assert.equal(migrateRuntimeParamsDocument(migrated), migrated);
    assert.equal(Object.keys(document.overrides).length, 16);
    for (const retired of retiredV3Keys) {
      assert.throws(() => validateRuntimeOverrides({ [retired]: 2 }), {
        code: "UNKNOWN_RUNTIME_PARAM",
      });
      assert.throws(
        () => migrateRuntimeParamsDocument({ ...document, overrides: { [retired]: -1 } }),
        { code: "INVALID_RUNTIME_PARAM_VALUE" },
      );
    }
    assert.throws(() => validateRuntimeParamsDocument({ ...migrated, overrides: { unknown: 2 } }), {
      code: "UNKNOWN_RUNTIME_PARAM",
    });
  }
});

test("startup removes retired overrides once and preserves audit history across restarts", (t) => {
  const { file, store } = fixture(t);
  store.save({ revision: 0, overrides: { [key]: 42 } }, "admin");
  const retiredKey = "quantity.client.executionLogDisplayLimit";
  const stored = JSON.parse(fs.readFileSync(file, "utf8"));
  stored.schemaVersion = 1;
  stored.overrides[retiredKey] = 25;
  for (const retired of retiredV3Keys) stored.overrides[retired] = 2;
  stored.history[0].changes.push({ key: retiredKey, before: 10, after: 25 });
  for (const retired of retiredV3Keys)
    stored.history[0].changes.push({ key: retired, before: 1, after: 2 });
  fs.writeFileSync(file, JSON.stringify(stored));
  assert.throws(() => readRuntimeParamsDocument(file), { code: "INVALID_RUNTIME_PARAMS_DOCUMENT" });
  const script = `import {initializeRuntimeParams} from ${JSON.stringify(new URL("../runtime-params-node.js", import.meta.url).href)};
    initializeRuntimeParams(${JSON.stringify(file)});
    const {activeRuntimeParams} = await import(${JSON.stringify(new URL("../runtime-params.js", import.meta.url).href)});
    const {QUANTITY_THRESHOLDS} = await import(${JSON.stringify(new URL("../quantity-thresholds.js", import.meta.url).href)});
    console.log(JSON.stringify({revision: activeRuntimeParams().revision, value: QUANTITY_THRESHOLDS.memory.maxItems}));`;
  for (let index = 0; index < 2; index += 1) {
    const child = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
      encoding: "utf8",
    });
    assert.equal(child.status, 0, child.stderr);
    assert.deepEqual(JSON.parse(child.stdout), { revision: 1, value: 42 });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), {
      ...stored,
      schemaVersion: RUNTIME_PARAMS_SCHEMA_VERSION,
      overrides: { [key]: 42 },
    });
  }
  assert.throws(() => store.save({ revision: 1, overrides: { [retiredKey]: 25 } }, "admin"), {
    code: "UNKNOWN_RUNTIME_PARAM",
  });
  store.save({ revision: 1, overrides: { [key]: 43 } }, "admin");
  assert.deepEqual(readRuntimeParamsDocument(file).history[0], stored.history[0]);
  const current = JSON.parse(fs.readFileSync(file, "utf8"));
  current.overrides[retiredKey] = 25;
  fs.writeFileSync(file, JSON.stringify(current));
  const rejected = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
  });
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /parameter is not editable/);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")), current);
});
