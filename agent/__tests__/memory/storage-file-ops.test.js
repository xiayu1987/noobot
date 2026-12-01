/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";

const FILE_OPS_MODULE_URL = new URL("../../src/memory/storage/file-ops.js", import.meta.url);

function buildFreshModuleUrl() {
  const url = new URL(FILE_OPS_MODULE_URL);
  url.searchParams.set("t", `${Date.now()}-${Math.random()}`);
  return String(url);
}

test("readOptionalJson distinguishes a missing file from corrupted persisted JSON", async () => {
  const { readOptionalJson } = await import(buildFreshModuleUrl());
  const root = await mkdtemp(path.join(tmpdir(), "noobot-memory-json-"));
  const missingPath = path.join(root, "missing.json");
  assert.equal(await readOptionalJson(missingPath), null);

  const corruptedPath = path.join(root, "corrupted.json");
  await writeFile(corruptedPath, "{broken", "utf8");
  await assert.rejects(readOptionalJson(corruptedPath), {
    code: "PERSISTED_JSON_CORRUPTED",
    persistencePath: corruptedPath,
  });
});

test("writeJson replaces persisted JSON atomically", async () => {
  const { readOptionalJson, writeJson } = await import(buildFreshModuleUrl());
  const root = await mkdtemp(path.join(tmpdir(), "noobot-memory-json-"));
  const filePath = path.join(root, "short-memory.json");
  await writeJson(filePath, { items: [{ sessionId: "s1" }] });

  assert.deepEqual(await readOptionalJson(filePath), { items: [{ sessionId: "s1" }] });
  assert.equal(
    await readFile(filePath, "utf8"),
    '{\n  "items": [\n    {\n      "sessionId": "s1"\n    }\n  ]\n}',
  );
  assert.deepEqual((await readdir(root)).sort(), ["short-memory.json"]);
});

test("text remains one authoritative Markdown file and preserves Unicode across old boundaries", async () => {
  const { writeText, appendText, readText } = await import(buildFreshModuleUrl());
  const root = await mkdtemp(path.join(tmpdir(), "noobot-memory-split-"));
  const filePath = path.join(root, "memory.md");
  const initialText = "x".repeat(39999) + "😀" + "y".repeat(40003);
  const appendedText = "追加😀";

  await writeText(filePath, initialText);
  const filesAfterWrite = (await readdir(root)).sort();
  assert.deepEqual(filesAfterWrite, ["memory.md"]);
  assert.equal(await readText(filePath, ""), initialText);

  await appendText(filePath, appendedText);
  const filesAfterAppend = (await readdir(root)).sort();
  assert.deepEqual(filesAfterAppend, filesAfterWrite);
  assert.equal(await readText(filePath, ""), initialText + appendedText);
});

test("concurrent document updates do not lose blocks", async () => {
  const { updateText, readText } = await import(buildFreshModuleUrl());
  const root = await mkdtemp(path.join(tmpdir(), "noobot-memory-update-"));
  const file = path.join(root, "memory.md");
  await Promise.all(
    Array.from({ length: 20 }, (_, i) => updateText(file, (current) => `${current}${i}\n`)),
  );
  assert.deepEqual(
    (await readText(file))
      .trim()
      .split("\n")
      .map(Number)
      .sort((a, b) => a - b),
    Array.from({ length: 20 }, (_, i) => i),
  );
});
