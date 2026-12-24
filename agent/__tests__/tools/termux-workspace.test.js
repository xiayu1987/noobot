/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink, link } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  activateRuntimeParams,
  createDefaultRuntimeParamsDocument,
} from "../../../shared/runtime-params.js";
import { getRuntimeThresholdSnapshot } from "../../../shared/runtime-threshold-state.js";
import {
  snapshotWorkspace,
  hashBytes,
  validateManifest,
} from "../../src/tools/execution/runtime/transfer-workspace.js";
import { commitWorkspaceChanges } from "../../src/tools/execution/runtime/transfer-commit.js";

if (!getRuntimeThresholdSnapshot()) activateRuntimeParams(createDefaultRuntimeParamsDocument());

const entry = (filename, content) => ({
  path: filename,
  data: Buffer.from(content).toString("base64"),
  sha256: hashBytes(Buffer.from(content)),
});
async function fixture(context) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "noobot-termux-test-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const root = path.join(directory, "workspace");
  await mkdir(root);
  return { root, mutationRoot: path.join(directory, "mutations"), authorize: async () => {} };
}

test("unchanged outputs reference the job input, not a later host version", async (context) => {
  const options = await fixture(context);
  const name = "报告 1.bin";
  const filename = path.join(options.root, name);
  await writeFile(filename, Buffer.alloc(65536, 1));
  const before = await snapshotWorkspace(options.root);
  const originals = validateManifest(before);
  const after = await snapshotWorkspace(options.root, undefined, originals);
  assert.equal(after[0].data, null);
  assert.ok(JSON.stringify(after).length < JSON.stringify(before).length / 100);
  await writeFile(filename, "later");
  let prepared;
  const changes = await commitWorkspaceChanges({
    ...options,
    before,
    after,
    prepareOutputs: (manifest) => {
      prepared = manifest.get(name);
    },
  });
  assert.deepEqual(changes, []);
  assert.deepEqual(prepared, before[0]);
  assert.equal(await readFile(filename, "utf8"), "later");
});

test("manifest references require exact job path and digest and cannot carry bytes", () => {
  const original = entry("empty", "");
  const originals = validateManifest([original]);
  const reference = { ...original, data: null };
  assert.equal(validateManifest([reference], originals).get("empty").data, "");
  assert.throws(() => validateManifest([reference]), /reference_invalid/);
  for (const invalid of [
    { ...reference, path: "other" },
    { ...reference, sha256: "wrong" },
    { ...reference, data: undefined },
    original,
  ]) {
    assert.throws(() => validateManifest([invalid], originals));
  }
  assert.throws(() => validateManifest([reference, reference], originals));
});

test("snapshot excludes runtime and private metadata", async (context) => {
  const options = await fixture(context);
  await mkdir(path.join(options.root, "runtime"));
  await writeFile(path.join(options.root, "runtime", "private.txt"), "secret");
  for (const name of [".env.local", "config.json", "config-params.json", "private.pem"]) {
    await writeFile(path.join(options.root, name), "sensitive");
    assert.throws(() => validateManifest([entry(name, "replacement")]));
  }
  await writeFile(path.join(options.root, "input.txt"), "中文");
  const result = await snapshotWorkspace(options.root);
  assert.equal(result.length, 1);
  assert.equal(result[0].path, "input.txt");
  await assert.rejects(
    snapshotWorkspace(options.root, async () => {
      throw new Error("denied");
    }),
    /denied/,
  );
});

test("snapshot rejects file links substituted during authorization", async (context) => {
  for (const createLink of [symlink, link]) {
    const options = await fixture(context);
    const target = path.join(options.root, "input.txt");
    const outside = path.join(path.dirname(options.root), "outside.txt");
    await writeFile(target, "original");
    await writeFile(outside, "private");
    await assert.rejects(
      snapshotWorkspace(options.root, async () => {
        await rm(target);
        await createLink(outside, target);
      }),
    );
  }
});

test("snapshot preserves empty and binary files", async (context) => {
  const options = await fixture(context);
  await writeFile(path.join(options.root, "empty"), "");
  await writeFile(path.join(options.root, "binary"), Buffer.from([0, 255, 128]));
  const manifest = validateManifest(await snapshotWorkspace(options.root));
  assert.equal(manifest.get("empty").data, "");
  assert.deepEqual(Buffer.from(manifest.get("binary").data, "base64"), Buffer.from([0, 255, 128]));
});

test("manifest rejects traversal, duplicates and corrupted bytes", () => {
  for (const filename of [
    "../outside",
    "/absolute",
    "C:/absolute",
    "dir/../../escape",
    "runtime/config",
    "dir\\file",
    "dir//file",
  ]) {
    assert.throws(() => validateManifest([entry(filename, "data")]));
  }
  assert.throws(() => validateManifest([entry("a", "1"), entry("a", "2")]));
  assert.throws(() => validateManifest([{ ...entry("a", "1"), sha256: "bad" }]));
});

test("commit imports new files, binary modifications and deletions", async (context) => {
  const options = await fixture(context);
  await writeFile(path.join(options.root, "old.txt"), "old");
  await writeFile(path.join(options.root, "deleted.txt"), "remove");
  const before = await snapshotWorkspace(options.root);
  const after = [entry("old.txt", "updated"), entry("nested/result.bin", Buffer.from([0, 255, 1]))];
  const changed = await commitWorkspaceChanges({ ...options, before, after });
  assert.equal(changed.length, 3);
  assert.equal(await readFile(path.join(options.root, "old.txt"), "utf8"), "updated");
  assert.deepEqual(
    await readFile(path.join(options.root, "nested/result.bin")),
    Buffer.from([0, 255, 1]),
  );
  await assert.rejects(readFile(path.join(options.root, "deleted.txt")), { code: "ENOENT" });
});

test("concurrent change rejects entire batch before applying files", async (context) => {
  const options = await fixture(context);
  await writeFile(path.join(options.root, "original.txt"), "before");
  const before = await snapshotWorkspace(options.root);
  await writeFile(path.join(options.root, "original.txt"), "concurrent");
  await assert.rejects(
    commitWorkspaceChanges({
      ...options,
      before,
      after: [entry("new.txt", "new"), entry("original.txt", "after")],
    }),
    /execution_workspace_conflict/,
  );
  await assert.rejects(readFile(path.join(options.root, "new.txt")), { code: "ENOENT" });
  assert.equal(await readFile(path.join(options.root, "original.txt"), "utf8"), "concurrent");
});

test("authorization failure does not apply any result", async (context) => {
  const options = await fixture(context);
  await assert.rejects(
    commitWorkspaceChanges({
      ...options,
      before: [],
      after: [entry("result", "value")],
      authorize: async () => {
        throw new Error("denied");
      },
    }),
    /denied/,
  );
  await assert.rejects(readFile(path.join(options.root, "result")), { code: "ENOENT" });
});

test("cancel before commit leaves workspace unchanged", async (context) => {
  const options = await fixture(context);
  const controller = new AbortController();
  controller.abort(new Error("cancelled"));
  await assert.rejects(
    commitWorkspaceChanges({
      ...options,
      before: [],
      after: [entry("result", "value")],
      abortSignal: controller.signal,
    }),
    /cancelled/,
  );
  await assert.rejects(readFile(path.join(options.root, "result")), { code: "ENOENT" });
});

test("cancel during authorization prevents all writes", async (context) => {
  const options = await fixture(context);
  const controller = new AbortController();
  await assert.rejects(
    commitWorkspaceChanges({
      ...options,
      before: [],
      after: [entry("a", "first"), entry("b", "second")],
      abortSignal: controller.signal,
      authorize: async () => controller.abort(new Error("cancelled")),
    }),
    /cancelled/,
  );
  for (const filename of ["a", "b"]) {
    await assert.rejects(readFile(path.join(options.root, filename)), { code: "ENOENT" });
  }
});

test("later authorization refusal rejects the complete batch", async (context) => {
  const options = await fixture(context);
  let calls = 0;
  await assert.rejects(
    commitWorkspaceChanges({
      ...options,
      before: [],
      after: [entry("a", "first"), entry("b", "second")],
      authorize: async () => {
        if (++calls === 2) throw new Error("revoked");
      },
    }),
    /revoked/,
  );
  assert.equal(calls, 2);
  for (const filename of ["a", "b"]) {
    await assert.rejects(readFile(path.join(options.root, filename)), { code: "ENOENT" });
  }
});

test("cancellation during the last write rolls back the complete batch", async (context) => {
  const options = await fixture(context);
  const controller = new AbortController();
  const { publishFileMutation } =
    await import("../../src/tools/execution/file-mutation-publication.js");
  await assert.rejects(
    commitWorkspaceChanges({
      ...options,
      before: [],
      after: [entry("first.txt", "first"), entry("last.txt", "last")],
      abortSignal: controller.signal,
      async publish(record) {
        await publishFileMutation(record);
        if (record.record?.path === "last.txt") controller.abort();
      },
    }),
    { name: "AbortError" },
  );
  for (const name of ["first.txt", "last.txt"]) {
    await assert.rejects(readFile(path.join(options.root, name)), { code: "ENOENT" });
  }
});

test("publication failure rolls back already committed files", async (context) => {
  const options = await fixture(context);
  await writeFile(path.join(options.root, "existing.txt"), "original");
  const before = await snapshotWorkspace(options.root);
  const { publishFileMutation } =
    await import("../../src/tools/execution/file-mutation-publication.js");
  let failed = false;
  const publish = async (record) => {
    if (record.after?.toString() === "second" && !failed) {
      failed = true;
      throw new Error("injected publication failure");
    }
    return publishFileMutation(record);
  };
  await assert.rejects(
    commitWorkspaceChanges({
      ...options,
      before,
      after: [entry("existing.txt", "updated"), entry("new.txt", "second")],
      publish,
    }),
    /injected publication failure/,
  );
  assert.equal(await readFile(path.join(options.root, "existing.txt"), "utf8"), "original");
  await assert.rejects(readFile(path.join(options.root, "new.txt")), { code: "ENOENT" });
});

test("symbolic links are rejected", async (context) => {
  const options = await fixture(context);
  try {
    await symlink(os.tmpdir(), path.join(options.root, "link"), "junction");
  } catch (error) {
    if (error.code === "EPERM") {
      context.skip("host does not permit symbolic links");
      return;
    }
    throw error;
  }
  await assert.rejects(snapshotWorkspace(options.root), /execution_transfer_link_denied/);
});
