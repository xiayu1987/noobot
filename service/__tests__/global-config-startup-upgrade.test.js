/* Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, open, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MODEL_LIBRARY_VERSION, listModelLibraryOptions } from "@noobot/model-protocol";
import { requireConfigDocumentValues } from "@noobot/agent-config-protocol";
import { partitionCollectionReadMinimumBytes } from "@noobot/session-protocol/partition-journal-budget";
import { upgradeGlobalConfig } from "../bootstrap/upgrade-global-config.js";
import { createServiceGlobalConfigSource } from "../services/global-config-source.js";

async function fileSnapshot(filePath) {
  const handle = await open(filePath, "r");
  try {
    const content = await handle.readFile("utf8");
    const { mtimeMs, ino, dev } = await handle.stat();
    return { content, mtimeMs, ino, dev };
  } finally {
    await handle.close();
  }
}

for (const versioned of [false, true]) {
  test(`direct service startup upgrades ${versioned ? "versioned" : "legacy"} global config once`, async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "noobot-model-library-startup-"));
    const filePath = path.join(root, "global.config.json");
    const source = createServiceGlobalConfigSource({ filePath });
    const alias = listModelLibraryOptions()[0].key;
    const original = `${JSON.stringify({
      ...(versioned ? { model_library_version: MODEL_LIBRARY_VERSION - 1 } : {}),
      default_provider: "retired",
      providers: {
        [alias]: { model: "preserved", api_key: "configured-key", is_custom: false },
        retired: { model: "retired", is_custom: false },
        private: { model: "private", is_custom: true },
      },
    })}\n`;
    try {
      await writeFile(filePath, original);
      const report = await upgradeGlobalConfig(source);
      assert.equal(report.changed, true);
      const upgradedText = await readFile(filePath, "utf8");
      const document = JSON.parse(upgradedText);
      assert.equal(document.model_library_version, MODEL_LIBRARY_VERSION);
      assert.equal(document.providers[alias].api_key, "configured-key");
      assert.equal(document.providers[alias].is_custom, !versioned);
      assert.equal(document.providers.private.is_custom, true);
      assert.equal(Boolean(document.providers.retired), !versioned);
      assert.equal(document.default_provider, "retired");
      assert.equal(
        report.issues.some(
          (issue) =>
            issue.path === "default_provider" && issue.code === "MODEL_REFERENCE_NOT_FOUND",
        ),
        versioned,
      );
      for (const { key } of listModelLibraryOptions()) assert.ok(document.providers[key]);
      const backups = (await readdir(root)).filter((name) => name.endsWith(".bak"));
      assert.equal(backups.length, 1);
      assert.equal(await readFile(path.join(root, backups[0]), "utf8"), original);
      const before = await fileSnapshot(filePath);
      const repeatedReport = await upgradeGlobalConfig(source);
      assert.equal(repeatedReport.changed, false);
      assert.deepEqual(repeatedReport.issues, report.issues);
      assert.deepEqual(await fileSnapshot(filePath), before);
      assert.equal((await readdir(root)).filter((name) => name.endsWith(".bak")).length, 1);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}

test("startup repairs stale custom generation settings even with a current library", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "noobot-provider-repair-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const filePath = path.join(root, "global.config.json");
  const source = createServiceGlobalConfigSource({ filePath });
  const original = JSON.parse(
    await readFile(new URL("../config/global.config.example.json", import.meta.url), "utf8"),
  );
  assert.equal(original.model_library_version, MODEL_LIBRARY_VERSION);
  original.providers.nano_banana = {
    is_custom: true,
    model: "private-image",
    api_key: "custom-key",
    base_url: "https://images.example.test/v1",
    multimodal_generation: {
      support_generation: { enabled: true, support_scope: ["image"], api_type: "images_async" },
    },
  };
  const originalText = JSON.stringify(original);
  await writeFile(filePath, originalText);
  assert.throws(() => requireConfigDocumentValues(original), {
    details: { path: "providers.nano_banana.multimodal_generation.support_generation.api_type" },
  });
  assert.equal((await upgradeGlobalConfig(source)).changed, true);
  const repaired = await source.loadRawConfig();
  requireConfigDocumentValues(repaired);
  const provider = repaired.providers.nano_banana;
  assert.equal(provider.model, "private-image");
  assert.equal(provider.api_key, "custom-key");
  assert.equal(provider.base_url, "https://images.example.test/v1");
  assert.deepEqual(provider.multimodal_generation.support_generation, {
    enabled: true,
    support_scope: ["image"],
  });
  const before = await fileSnapshot(filePath);
  assert.equal((await upgradeGlobalConfig(source)).changed, false);
  assert.deepEqual(await fileSnapshot(filePath), before);
  const backups = (await readdir(root)).filter((name) => name.endsWith(".bak"));
  assert.equal(backups.length, 1);
  assert.equal(await readFile(path.join(root, backups[0]), "utf8"), originalText);
});

test("direct startup reports malformed config without writing or assigning a version", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "noobot-model-library-startup-"));
  const filePath = path.join(root, "global.config.json");
  const source = createServiceGlobalConfigSource({ filePath });
  try {
    await writeFile(filePath, "{broken");
    await assert.rejects(upgradeGlobalConfig(source), SyntaxError);
    assert.equal(await readFile(filePath, "utf8"), "{broken");
    assert.deepEqual(await readdir(root), ["global.config.json"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("startup splits disabled generation tools once without overwriting explicit switches", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "noobot-generation-startup-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const filePath = path.join(root, "global.config.json");
  const source = createServiceGlobalConfigSource({ filePath });
  const original = JSON.parse(
    await readFile(new URL("../config/global.config.example.json", import.meta.url), "utf8"),
  );
  original.tools.multimodal_generate = { enabled: false };
  delete original.tools.multimodal_gen_vid;
  await writeFile(filePath, JSON.stringify(original), { mode: 0o600 });
  assert.equal((await upgradeGlobalConfig(source)).changed, true);
  const { tools } = await source.loadRawConfig();
  assert.equal(Object.hasOwn(tools, "multimodal_generate"), false);
  assert.equal(tools.multimodal_gen_img.enabled, true);
  assert.equal(tools.multimodal_gen_vid.enabled, false);
  const before = await fileSnapshot(filePath);
  assert.equal((await upgradeGlobalConfig(source)).changed, false);
  assert.deepEqual(await fileSnapshot(filePath), before);
  assert.equal((await readdir(root)).filter((name) => name.endsWith(".bak")).length, 1);
});

test("startup migrates an existing journal budget once and preserves other configuration", async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), "noobot-partition-config-startup-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const filePath = path.join(root, "global.config.json");
  const source = createServiceGlobalConfigSource({ filePath });
  const example = JSON.parse(
    await readFile(new URL("../config/global.config.example.json", import.meta.url), "utf8"),
  );
  const { queryReadBytes: defaultReadBytes, ...exampleLimits } =
    example.partitionSessionStorage.journalLimits;
  const limits = {
    ...exampleLimits,
    pageBytes: 2 * exampleLimits.pageBytes,
    transactionBytes: 2 * exampleLimits.transactionBytes,
  };
  const expectedReadBytes = partitionCollectionReadMinimumBytes(limits);
  assert.ok(expectedReadBytes > defaultReadBytes);
  const original = {
    ...example,
    partitionSessionStorage: { maxJournals: 7, journalLimits: limits },
  };
  const originalText = `${JSON.stringify(original, null, 2)}\n`;
  await writeFile(filePath, originalText, { mode: 0o600 });

  assert.equal((await upgradeGlobalConfig(source)).changed, true);
  const upgraded = await source.loadRawConfig();
  assert.deepEqual(upgraded, {
    ...original,
    partitionSessionStorage: {
      maxJournals: 7,
      journalLimits: { ...limits, queryReadBytes: expectedReadBytes },
    },
  });
  requireConfigDocumentValues({ partitionSessionStorage: upgraded.partitionSessionStorage });
  if (process.platform !== "win32") assert.equal((await stat(filePath)).mode & 0o777, 0o600);
  const backups = (await readdir(root)).filter((name) => name.endsWith(".bak"));
  assert.equal(backups.length, 1);
  assert.equal(await readFile(path.join(root, backups[0]), "utf8"), originalText);

  const before = await fileSnapshot(filePath);
  assert.equal((await upgradeGlobalConfig(source)).changed, false);
  assert.deepEqual(await fileSnapshot(filePath), before);
});
