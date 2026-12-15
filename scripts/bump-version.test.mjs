/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { replaceJsonVersion, withLockVersion } from "./bump-version.mjs";

test("lock versions keep npm field order on initial and repeated bumps", () => {
  const dependencies = { dep: "1.0.0" };
  const name = "@demo/client";
  for (const entry of [
    { name, dependencies },
    { name, dependencies, version: "1.0.0" },
  ]) {
    const next = withLockVersion(entry, "2.0.0");
    const expected = JSON.stringify({ name, version: "2.0.0", dependencies });
    assert.equal(JSON.stringify(next), expected);
    assert.equal(JSON.stringify(withLockVersion(next, "2.0.0")), expected);
  }
  assert.deepEqual(Object.keys(withLockVersion({ dependencies }, "2.0.0")), [
    "version",
    "dependencies",
  ]);
});

test("version bump keeps the original JSON layout", () => {
  const source = [
    "{",
    '  "name": "demo",',
    '  "version": "1.0.0",',
    '  "preferences": {',
    '    "profile": {',
    '      "planning": { "enabled": false }',
    "    }",
    "  }",
    "}",
    "",
  ].join("\n");
  const nextSource = replaceJsonVersion(source, "1.0.1");
  assert.equal(nextSource, source.replace('"1.0.0"', '"1.0.1"'));
});

test("version bump only replaces the top-level version field", () => {
  const source = '{\n  "version": "1.0.0",\n  "dependencies": { "dep": "1.0.0" }\n}\n';
  const nextSource = replaceJsonVersion(source, "2.0.0");
  assert.deepEqual(JSON.parse(nextSource), {
    version: "2.0.0",
    dependencies: { dep: "1.0.0" },
  });
});

test("version bump rejects files without a version field", () => {
  assert.throws(() => replaceJsonVersion('{\n  "name": "demo"\n}\n', "1.0.1"), /version field/);
});

test("version bump skips nested version fields declared before the top-level one", () => {
  const source = '{\n  "meta": {\n    "version": "0.1.0"\n  },\n  "version": "1.0.0"\n}\n';
  assert.deepEqual(JSON.parse(replaceJsonVersion(source, "1.0.1")), {
    meta: { version: "0.1.0" },
    version: "1.0.1",
  });
});

test("updating only the manifest updates standalone plugin identity", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "noobot-plugin-version-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const repository = fileURLToPath(new URL("../", import.meta.url));
  await symlink(path.join(repository, "node_modules"), path.join(root, "node_modules"), "junction");
  const pluginRootDir = path.join(root, "plugins");
  for (const name of ["noobot-plugin-harness", "noobot-plugin-workflow"]) {
    const source = path.join(repository, "plugin", name);
    const target = path.join(pluginRootDir, name);
    await cp(source, target, {
      recursive: true,
      filter: (file) =>
        ["", "package.json", "manifest.json", "manifest", "src"].includes(
          path.relative(source, file).split(path.sep)[0],
        ),
    });
    const index = path.join(target, "manifest.json");
    const version = "99.1.2-audit";
    await writeFile(index, replaceJsonVersion(await readFile(index, "utf8"), version));
    const { PLUGIN_NAME, PLUGIN_VERSION } = await import(
      pathToFileURL(path.join(target, "src/index.js")).href
    );
    assert.equal(PLUGIN_NAME, name);
    assert.equal(PLUGIN_VERSION, version);
  }
  const probe = fileURLToPath(new URL("./lib/harness-refresh-identity-probe.mjs", import.meta.url));
  await promisify(execFile)(process.execPath, [probe, pluginRootDir, root]);
});
