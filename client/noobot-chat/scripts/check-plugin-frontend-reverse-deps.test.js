/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { tmpdir } from "node:os";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { clientFilePath as path } from "@noobot/client-shared/path-resolver";
import {
  checkPluginFrontendBoundaries,
  inspectFrontendSource,
} from "./check-plugin-frontend-reverse-deps.js";
import { discoverPluginFrontendDirectories } from "./plugin-frontend-directories.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(projectRoot, "../..");
const fixtureImporter = path.resolve(repoRoot, "plugin/example/frontend/index.js");

test("discovers a new plugin frontend without registering its name in the guards", async (t) => {
  const pluginRoot = await fs.mkdtemp(path.join(tmpdir(), "noobot-plugin-frontends-"));
  t.after(() => fs.rm(pluginRoot, { recursive: true }));
  const frontend = path.join(pluginRoot, "new-plugin", "frontend");
  await fs.mkdir(frontend, { recursive: true });
  await fs.mkdir(path.join(pluginRoot, "server-only"));
  assert.deepEqual(discoverPluginFrontendDirectories(pluginRoot), [frontend]);
});

test("scans nested frontend sources once without entering generated directories", async (t) => {
  const pluginRoot = await fs.mkdtemp(path.join(tmpdir(), "noobot-plugin-frontends-"));
  t.after(() => fs.rm(pluginRoot, { recursive: true }));
  const frontend = path.join(pluginRoot, "new-plugin", "frontend");
  const nested = path.join(frontend, "src", "components");
  const ignored = path.join(nested, "dist");
  await fs.mkdir(ignored, { recursive: true });
  const specifier = "noobot-chat/src/internal.js";
  const source = `import "${specifier}";`;
  const filePath = path.join(nested, "entry.JS");
  await fs.writeFile(filePath, source);
  await fs.writeFile(path.join(ignored, "bundle.js"), source);
  await fs.writeFile(path.join(nested, "notes.txt"), source);
  assert.deepEqual(await checkPluginFrontendBoundaries(pluginRoot), [
    {
      filePath,
      specifier,
      reason: "plugin frontend must use an exported noobot-chat/plugin-api subpath",
    },
  ]);
});

test("accepts exported plugin API imports and ignores incidental source text", async () => {
  const source = [
    'import { BaseEmptyHint } from "noobot-chat/plugin-api/ui";',
    'import { ref } from "vue";',
    '// import value from "../../client/noobot-chat/src/internal.js";',
  ].join("\n");
  assert.deepEqual(await inspectFrontendSource(fixtureImporter, source), []);
});

test("rejects relative client source imports and private host subpaths", async () => {
  const source = [
    'import value from "../../../client/noobot-chat/src/public/ui.js";',
    'import internal from "noobot-chat/src/shared/internal.js";',
  ].join("\n");
  assert.deepEqual(
    (await inspectFrontendSource(fixtureImporter, source)).map(({ reason }) => reason),
    [
      "plugin frontend must not import client source by relative file path",
      "plugin frontend must use an exported noobot-chat/plugin-api subpath",
    ],
  );
});

test("the guard accepts the manifest's plugin API exports and rejects undeclared subpaths", async () => {
  const packageJson = JSON.parse(
    await fs.readFile(path.resolve(projectRoot, "package.json"), "utf8"),
  );
  assert.ok(Object.hasOwn(packageJson.exports, "./plugin-api"));
  const specifiers = Object.keys(packageJson.exports).map((key) => {
    assert.match(key, /^\.\/plugin-api(?:\/[^*]+)?$/);
    return `${packageJson.name}${key.slice(1)}`;
  });
  assert.deepEqual(
    await inspectFrontendSource(
      fixtureImporter,
      specifiers.map((specifier) => `import ${JSON.stringify(specifier)};`).join("\n"),
    ),
    [],
  );
  for (const specifier of specifiers) {
    assert.match(import.meta.resolve(specifier), /client\/noobot-chat\/src\/public\/.+\.js$/);
  }
  const undeclared = `${packageJson.name}/plugin-api/not-exported`;
  assert.deepEqual(await inspectFrontendSource(fixtureImporter, `import "${undeclared}";`), [
    {
      specifier: undeclared,
      reason: "plugin frontend must use an exported noobot-chat/plugin-api subpath",
    },
  ]);
  assert.throws(
    () => import.meta.resolve("noobot-chat/src/shared/ui/index.js"),
    (error) => error?.code === "ERR_PACKAGE_PATH_NOT_EXPORTED",
  );
});
