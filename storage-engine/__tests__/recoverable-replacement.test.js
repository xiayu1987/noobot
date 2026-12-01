/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  readStorageReplacementIntent,
  recoverStorageReplacement,
  StorageReplacementConflict,
} from "../src/recoverable-replacement.js";

const engine = new URL("../src/recoverable-replacement.js", import.meta.url).href;
const adapter = new URL("../src/fs-adapter.js", import.meta.url).href;

for (const operation of ["replace", "create", "delete", "rollback"]) {
  for (const phase of ["intent", "target", "record"]) {
    test(`process exit after ${phase} publication recovers ${operation}`, async (t) => {
      const directory = await fs.mkdtemp(path.join(os.tmpdir(), "storage-replacement-crash-"));
      t.after(() => fs.rm(directory, { recursive: true, force: true }));
      const target = path.join(directory, "target");
      const recordFile = path.join(directory, "record");
      const stage = path.join(directory, "stage");
      const intentFile = path.join(directory, "intent");
      const before = operation === "create" ? null : "before\u0000😀";
      const after = operation === "delete" ? null : "after\u0000😀";
      const previousRecord = operation === "create" ? null : "old-record";
      const record = operation === "rollback" ? null : "new-record";
      if (before !== null) await fs.writeFile(target, before);
      if (previousRecord !== null) await fs.writeFile(recordFile, previousRecord);
      const options = {
        target,
        recordFile,
        stage,
        intentFile,
        before,
        after,
        previousRecord,
        record,
      };
      const child = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `
        import { commitStorageReplacement, stageStorageReplacementBytes } from ${JSON.stringify(engine)};
        import { getFsAdapter, setFsAdapter } from ${JSON.stringify(adapter)};
        const options = JSON.parse(process.argv[1]);
        const phase = process.argv[2];
        const adapter = getFsAdapter();
        const checkpoint = phase === "intent" ? options.intentFile : phase === "target" ? options.target : options.recordFile;
        setFsAdapter({ ...adapter,
          async rename(source, target) {
            await adapter.rename(source, target);
            if (target === checkpoint) process.exit(77);
          },
          async rm(file, flags) {
            await adapter.rm(file, flags);
            if (file === checkpoint && (phase === "target" || phase === "record")) process.exit(77);
          },
        });
        for (const key of ["before", "after", "previousRecord", "record"])
          if (options[key] !== null) options[key] = Buffer.from(options[key]);
        await commitStorageReplacement({ ...options, stageBytes: stageStorageReplacementBytes });
      `,
          JSON.stringify(options),
          phase,
        ],
        {
          cwd: fileURLToPath(new URL("../../", import.meta.url)),
          encoding: "utf8",
          timeout: 15000,
        },
      );
      assert.equal(child.status, 77, child.stderr);
      const intent = await readStorageReplacementIntent(intentFile);
      assert.ok(intent);
      const committed = phase === "record";
      assert.equal(
        await recoverStorageReplacement(intentFile, intent),
        committed ? "committed" : "restored",
      );
      const optional = async (file) =>
        fs.readFile(file, "utf8").catch((error) => {
          if (error.code === "ENOENT") return null;
          throw error;
        });
      assert.equal(await optional(target), committed ? after : before);
      assert.equal(await optional(recordFile), committed ? record : previousRecord);
      assert.equal(await readStorageReplacementIntent(intentFile), null);
      assert.equal(
        (await fs.readdir(directory)).some(
          (name) => name === "stage" || name.includes(".publication-"),
        ),
        false,
      );
    });
  }
}

test("recovery refuses external target changes and preserves the intent", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "storage-replacement-conflict-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const target = path.join(directory, "target");
  const intentFile = path.join(directory, "intent");
  await fs.writeFile(target, "external");
  const intent = {
    version: 1,
    target,
    stage: path.join(directory, "stage"),
    recordFile: path.join(directory, "record"),
    before: Buffer.from("before").toString("base64"),
    afterSha256: "a".repeat(64),
    previousRecordSha256: null,
    recordSha256: "b".repeat(64),
  };
  await fs.writeFile(intentFile, JSON.stringify(intent));
  await assert.rejects(recoverStorageReplacement(intentFile, intent), StorageReplacementConflict);
  assert.equal(await fs.readFile(target, "utf8"), "external");
  assert.deepEqual(await readStorageReplacementIntent(intentFile), intent);
});
