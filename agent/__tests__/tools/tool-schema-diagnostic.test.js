/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../../scripts/check-openai-tool-schema.js", import.meta.url));

async function diagnosticFixture(t, { globalConfig = {}, userConfig = {} } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), "tool-schema-diagnostic-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "admin"));
  const configPath = path.join(root, "global.json");
  await writeFile(configPath, JSON.stringify(globalConfig));
  await writeFile(path.join(root, "admin", "config.json"), JSON.stringify(userConfig));
  return (...args) => {
    const result = spawnSync(
      process.execPath,
      [
        script,
        "--global-config-path",
        configPath,
        "--workspace-root",
        root,
        "--tool",
        "help",
        ...args,
      ],
      { encoding: "utf8" },
    );
    if (result.error) throw result.error;
    return result;
  };
}

test("schema diagnostic converts a built-in tool without requesting a model", async (t) => {
  const run = await diagnosticFixture(t);
  const result = run();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /convert pass: 1/);
  assert.match(result.stdout, /skip live validation/);
});

test("live schema diagnostic rejects a disabled provider instead of bypassing its configuration", async (t) => {
  const run = await diagnosticFixture(t, {
    globalConfig: {
      providers: {
        disabled: { enabled: false, model: "gpt-4o", api_key: "diagnostic-test-key" },
      },
    },
  });
  const result = run("--live", "--model", "disabled");
  assert.equal(result.status, 1);
  assert.match(result.stdout, /convert pass: 1/);
  assert.match(result.stderr, /requires an enabled model/);
  assert.doesNotMatch(result.stderr, /using it anyway/);
});

test("live schema diagnostic honors the user disabling the configured default provider", async (t) => {
  const run = await diagnosticFixture(t, {
    globalConfig: {
      defaultProvider: "configured",
      providers: {
        configured: { enabled: true, model: "gpt-4o", api_key: "diagnostic-test-key" },
      },
    },
    userConfig: { providers: { configured: { enabled: false } } },
  });
  const result = run("--live");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /requires an enabled model/);
});

test("live schema diagnostic reports missing credentials through the supported configuration contract", async (t) => {
  const run = await diagnosticFixture(t, {
    globalConfig: {
      providers: {
        configured: {
          enabled: true,
          model: "gpt-4o",
          reasoning_effort_parameter: "reasoning_effort",
          reasoning_effort_options: ["none", "low", "medium", "high"],
        },
      },
    },
  });
  const result = run("--live", "--model", "configured");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /requires model\+api_key/);
  assert.match(result.stderr, /config-params\.json/);
  assert.doesNotMatch(result.stderr, /--apiKey/);
});
