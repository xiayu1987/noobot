/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
import os from "node:os";
import test from "node:test";
import { promisify } from "node:util";
import { clientFilePath as path } from "../../path-resolver.js";
import {
  createDefaultRuntimeParamsDocument,
  RUNTIME_PARAMS_SCHEMA_VERSION,
} from "@noobot/shared/runtime-params";
import { WORKSPACE_ROOT_LAYOUT } from "@noobot/workspace-protocol/layout";

const execute = promisify(execFile);
const entry = new URL("../../electron/main.js", import.meta.url).href;
const thresholds = new URL("../../../../shared/time-thresholds.js", import.meta.url).href;
const source = `
  import assert from 'node:assert/strict';
  import { EventEmitter } from 'node:events';
  import { registerHooks } from 'node:module';
  const [, root, globalConfigPath, profile] = process.argv;
  const handlers = new Map();
  const app = Object.assign(new EventEmitter(), {
    isPackaged: false, getPath: () => root,
    whenReady: () => new Promise(() => {}), isReady: () => false,
  });
  globalThis.desktopTest = { app, handlers, config: { workspaceRootPath: root, globalConfigPath } };
  process.resourcesPath = root;
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === 'electron') return { url: 'test:electron', shortCircuit: true };
      return next(specifier, context);
    },
    load(url, context, next) {
      if (url === 'test:electron') return {
        format: 'module', shortCircuit: true,
        source: 'export const app = globalThis.desktopTest.app; export const dialog = {}; export const ipcMain = { handle: (name, handler) => globalThis.desktopTest.handlers.set(name, handler) };',
      };
      if (url.endsWith('/runtime/logging.js')) return {
        format: 'module', shortCircuit: true,
        source: 'export function appendEarlyLog() {} export function installEarlyDiagnostics() {} export function createStartupLogger() { return new Proxy({}, { get: () => () => {} }); }',
      };
      if (url.endsWith('/runtime/config.js')) return {
        format: 'module', shortCircuit: true,
        source: 'export function createDesktopConfigManager() { return { ensureDesktopGlobalConfig: () => globalThis.desktopTest.config, saveConfigParamValues: () => {} }; }',
      };
      if (url.endsWith('/runtime/services.js')) return {
        format: 'module', shortCircuit: true,
        source: 'export function createDesktopServiceManager({ prepareRuntimeParams }) { globalThis.desktopTest.prepare = prepareRuntimeParams; return { setBackendRecoveredHandler() {} }; }',
      };
      return next(url, context);
    },
  });
  await import(${JSON.stringify(entry)});
  const { TIME_THRESHOLDS } = await import(${JSON.stringify(thresholds)});
  assert.throws(() => TIME_THRESHOLDS.tools.processSettleGraceMs, /must be initialized/);
  const save = handlers.get('noobot:save-config-params');
  save(null, {});
  assert.throws(() => TIME_THRESHOLDS.tools.processSettleGraceMs, /must be initialized/);
  const prepare = () => globalThis.desktopTest.prepare(globalThis.desktopTest.config, { offline: profile !== 'running' });
  const expectations = { invalid: /invalid JSON/, conflict: /Resolve scoped plugin runtime options/, running: /offline runtime parameter migration/ };
  const startupError = expectations[profile];
  if (startupError) {
    await assert.rejects(prepare, startupError);
    assert.throws(() => TIME_THRESHOLDS.tools.processSettleGraceMs, /must be initialized/);
    process.exit(0);
  }
  await prepare();
  assert.equal(TIME_THRESHOLDS.tools.processSettleGraceMs, 7000);
  await prepare();
  await assert.rejects(
    () => globalThis.desktopTest.prepare({ ...globalThis.desktopTest.config, workspaceRootPath: root + '-other' }, { offline: true }),
    /Restart Noobot before switching/,
  );
  save(null, {});
  assert.equal(TIME_THRESHOLDS.tools.processSettleGraceMs, 7000);
  process.exit(0);
`;

const validDocument = {
  ...createDefaultRuntimeParamsDocument(),
  overrides: { "time.tools.processSettleGraceMs": 7000 },
};
const legacyContents = JSON.stringify({ ...validDocument, schemaVersion: 3 });
for (const [profile, contents] of Object.entries({
  valid: JSON.stringify(validDocument),
  invalid: "{invalid",
  outdated: legacyContents,
  conflict: legacyContents,
  running: legacyContents,
})) {
  test(`desktop entry handles ${profile} runtime parameters during startup preparation`, async (context) => {
    const root = await mkdtemp(path.join(os.tmpdir(), "noobot-desktop-runtime-"));
    context.after(() => rm(root, { recursive: true, force: true }));
    const store = path.join(root, WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE);
    await writeFile(store, contents);
    const config =
      profile === "conflict" ? { plugins: { workflow: { nodeAgentTimeoutMs: 1000 } } } : {};
    const globalConfigPath = path.join(root, "global.json");
    await writeFile(globalConfigPath, JSON.stringify(config));
    const sourceEntryEnv = { ...process.env };
    delete sourceEntryEnv.NODE_OPTIONS;
    delete sourceEntryEnv.NOOBOT_DESKTOP_REPO_ROOT;
    await execute(
      process.execPath,
      ["--input-type=module", "-e", source, root, globalConfigPath, profile],
      { env: sourceEntryEnv },
    );
    const after = await readFile(store, "utf8");
    if (profile === "outdated") {
      assert.equal(JSON.parse(after).schemaVersion, RUNTIME_PARAMS_SCHEMA_VERSION);
    } else {
      assert.equal(after, contents);
    }
  });
}
