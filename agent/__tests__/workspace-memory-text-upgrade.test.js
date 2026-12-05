/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { WORKSPACE_LAYOUT, WORKSPACE_LAYOUT_VERSION } from "@noobot/workspace-protocol";
import { STORAGE_CONSOLIDATION_SUFFIX } from "@noobot/storage-protocol";
import { getFsAdapter, setFsAdapter } from "@noobot/storage-engine/fs-adapter";
import { upgradeMemoryText } from "../src/workspace-lifecycle/memory-text-upgrade.js";
import { upgradeWorkspaceLayout } from "../src/workspace-lifecycle/sections.js";
import { withTemp } from "./helpers/temporary-directory.js";
import { TEST_STORAGE_SERVICE as storageService } from "./helpers/storage-service.js";
import { createTestPartitionStorageBudget } from "./helpers/partition-journal-cases.js";

async function fixture(base) {
  const state = path.join(base, WORKSPACE_LAYOUT.LAYOUT_STATE_FILE);
  const file = path.join(base, WORKSPACE_LAYOUT.MEMORY_DIR, "nested", "memory.md");
  await mkdir(path.dirname(state), { recursive: true });
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(state, JSON.stringify({ version: 53 }));
  await writeFile(file, "原文");
  return {
    state,
    file,
    options: {
      base,
      created: false,
      storageService,
      scopedSessionRoots: [],
      targetStorageBudget: createTestPartitionStorageBudget(),
    },
  };
}

async function version(state) {
  return JSON.parse(await readFile(state, "utf8")).version;
}

test("v54 workspace upgrade consolidates parts numerically before advancing the layout", async () =>
  withTemp(async (base) => {
    const { state, file, options } = await fixture(base);
    for (const index of [10, 2, 8, 1, 9, 4, 7, 3, 6, 5])
      await writeFile(`${file}.part${index}`, `${index}😀`);
    const report = await upgradeWorkspaceLayout(options);
    assert.equal(report[0].id, "memory-single-text-v54");
    assert.ok(
      report.every((step) => !step.failed),
      JSON.stringify(report),
    );
    assert.equal(report[0].result.consolidatedFiles, 1);
    assert.equal(
      await readFile(file, "utf8"),
      "原文" + Array.from({ length: 10 }, (_, i) => `${i + 1}😀`).join(""),
    );
    assert.equal(await version(state), WORKSPACE_LAYOUT_VERSION);
    assert.deepEqual(await upgradeWorkspaceLayout(options), []);
    assert.deepEqual(await upgradeMemoryText({ base }), { consolidatedFiles: 0 });
  }));

test("v54 cleanup interruption preserves the old version and retries without duplicating text", async () =>
  withTemp(async (base) => {
    const { state, file, options } = await fixture(base);
    const parts = [`${file}.part1`, `${file}.part2`];
    await writeFile(parts[0], "😀");
    await writeFile(parts[1], "尾部");
    const original = getFsAdapter();
    setFsAdapter({
      ...original,
      unlink: async (target) => {
        if (target === parts[1]) throw new Error("injected cleanup interruption");
        return original.unlink(target);
      },
    });
    try {
      const report = await upgradeWorkspaceLayout(options);
      assert.equal(report[0].id, "memory-single-text-v54");
      assert.match(report[0].failed.message, /injected cleanup interruption/);
    } finally {
      setFsAdapter(original);
    }
    assert.equal(await version(state), 53);
    assert.equal(await readFile(file, "utf8"), "原文😀尾部");
    await assert.rejects(access(parts[0]), { code: "ENOENT" });
    await access(`${file}${STORAGE_CONSOLIDATION_SUFFIX}`);
    await upgradeWorkspaceLayout(options);
    assert.equal(await version(state), WORKSPACE_LAYOUT_VERSION);
    assert.equal(await readFile(file, "utf8"), "原文😀尾部");
    for (const target of [...parts, `${file}${STORAGE_CONSOLIDATION_SUFFIX}`])
      await assert.rejects(access(target), { code: "ENOENT" });
  }));

test("v54 rejects a missing part before publication and preserves every source for retry", async () =>
  withTemp(async (base) => {
    const { state, file, options } = await fixture(base);
    await writeFile(`${file}.part2`, "尾部");
    const report = await upgradeWorkspaceLayout(options);
    assert.equal(report[0].id, "memory-single-text-v54");
    assert.match(report[0].failed.message, /not contiguous/);
    assert.equal(await version(state), 53);
    assert.equal(await readFile(file, "utf8"), "原文");
    assert.equal(await readFile(`${file}.part2`, "utf8"), "尾部");
    await writeFile(`${file}.part1`, "😀");
    await upgradeWorkspaceLayout(options);
    assert.equal(await version(state), WORKSPACE_LAYOUT_VERSION);
    assert.equal(await readFile(file, "utf8"), "原文😀尾部");
  }));
