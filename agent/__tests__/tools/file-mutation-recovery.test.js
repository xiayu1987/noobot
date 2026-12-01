/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileMutationRecoveryFile } from "@noobot/file-mutation-protocol/recovery-node";
import { STORAGE_TEXT_LAYOUT } from "@noobot/storage-protocol";
import {
  applyFileMutation,
  readFileMutation,
} from "../../src/tools/execution/file-mutation-service.js";
import { fileContentSha256 } from "../../src/tools/execution/file-mutation-state.js";
import { createSessionTreePersistenceContext } from "../../src/session/session-location-resolver.js";

const service = new URL("../../src/tools/execution/file-mutation-service.js", import.meta.url).href;
const adapter = new URL("../../../storage-engine/src/fs-adapter.js", import.meta.url).href;
const runtime = new URL("../../../scripts/lib/isolated-node-runtime.mjs", import.meta.url).href;

async function fixture(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mutation-recovery-")));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const filePath = path.join(root, "a");
  await fs.writeFile(filePath, "before");
  return {
    root,
    options: {
      filePath,
      mutationRoot: path.join(root, "session-1", "file-mutations"),
      locator: { view: "host", path: filePath },
      content: "after",
      sessionScope: null,
      stageBytes: (file, bytes) => fs.writeFile(file, bytes, { flag: "wx" }),
    },
  };
}

function interrupt(options, phase) {
  const child = spawnSync(
    process.execPath,
    [
      "--import",
      runtime,
      "--input-type=module",
      "-e",
      `
    import fs from "node:fs/promises";
    import path from "node:path";
    import { applyFileMutation } from ${JSON.stringify(service)};
    import { getFsAdapter, setFsAdapter } from ${JSON.stringify(adapter)};
    const options = JSON.parse(process.argv[1]);
    const adapter = getFsAdapter();
    const phase = process.argv[2];
    setFsAdapter({ ...adapter, async rename(source, target) {
      await adapter.rename(source, target);
      if ((phase === "target" && target === options.filePath) ||
          (phase === "record" && path.dirname(target) === options.mutationRoot && target.endsWith(".json")))
        process.exit(77);
    }});
    await applyFileMutation({ ...options, stageBytes: (file, bytes) => fs.writeFile(file, bytes, { flag: "wx" }) });
  `,
      JSON.stringify(options),
      phase,
    ],
    { encoding: "utf8", timeout: 15000 },
  );
  assert.equal(child.status, 77, child.stderr);
}

for (const phase of ["target", "record"]) {
  test(`another session and directory alias recover after ${phase} publication`, async (t) => {
    const { root, options } = await fixture(t);
    interrupt(options, phase);
    const intentFile = fileMutationRecoveryFile(options.filePath);
    const intent = JSON.parse(await fs.readFile(intentFile, "utf8"));
    const mutationId = path.basename(intent.recordFile, ".json");
    if (process.platform !== "win32") assert.equal((await fs.stat(intentFile)).mode & 0o777, 0o600);
    if (phase === "target") {
      await assert.rejects(readFileMutation({ ...options, mutationId }), {
        code: "file_mutation_not_found",
      });
      assert.equal(await fs.readFile(options.filePath, "utf8"), "after");
      assert.equal(await fs.readFile(intentFile, "utf8"), JSON.stringify(intent));
    } else {
      assert.equal((await readFileMutation({ ...options, mutationId })).snapshots.after, "after");
      await fs.access(intentFile);
    }
    const alias = `${root}-alias`;
    await fs.symlink(root, alias, process.platform === "win32" ? "junction" : "dir");
    t.after(() => fs.rm(alias, { force: true }));
    const expected = phase === "record" ? "after" : "before";
    const result = await applyFileMutation({
      ...options,
      filePath: path.join(alias, "a"),
      mutationRoot: path.join(root, "session-2", "file-mutations"),
      sessionScope: createSessionTreePersistenceContext({
        userId: "user",
        sessionId: "session-2",
        sessionPathResolver: {
          async locateSessionScope(userId, sessionId) {
            assert.equal(userId, "user");
            assert.equal(sessionId, "session-1");
            return { registered: true, sessionDir: path.join(root, "session-1") };
          },
        },
      }),
      expectedSha256: fileContentSha256(expected),
      content: "next",
    });
    assert.equal(result.mutations[0].before.sha256, fileContentSha256(expected));
    assert.equal(await fs.readFile(options.filePath, "utf8"), "next");
    await assert.rejects(fs.access(intentFile), { code: "ENOENT" });
    assert.equal(
      (await fs.readdir(root)).some((name) => name.startsWith(".noobot-mutation-")),
      false,
    );
  });
}

test("replacement recovers append before checking the expected content version", async (t) => {
  const { options } = await fixture(t);
  const pending = options.filePath + STORAGE_TEXT_LAYOUT.appendIntentSuffix;
  await fs.writeFile(pending, JSON.stringify({ version: 1, offset: 6, payload: "😀" }));
  await assert.rejects(
    applyFileMutation({
      ...options,
      expectedSha256: fileContentSha256("before"),
    }),
    { code: "file_mutation_conflict" },
  );
  assert.equal(await fs.readFile(options.filePath, "utf8"), "before😀");
  await assert.rejects(fs.access(pending), { code: "ENOENT" });
  const result = await applyFileMutation({
    ...options,
    expectedSha256: fileContentSha256("before😀"),
  });
  assert.equal(result.mutations[0].before.sha256, fileContentSha256("before😀"));
});

for (const phase of ["target", "record"]) {
  test(`conflicting append preserves replacement evidence after ${phase} publication`, async (t) => {
    const { options } = await fixture(t);
    interrupt(options, phase);
    const replacementFile = fileMutationRecoveryFile(options.filePath);
    const replacementBytes = await fs.readFile(replacementFile);
    const appendFile = options.filePath + STORAGE_TEXT_LAYOUT.appendIntentSuffix;
    const appendBytes = JSON.stringify({ version: 1, offset: 0, payload: "conflicting" });
    await fs.writeFile(appendFile, appendBytes);
    await assert.rejects(applyFileMutation(options), /differs/);
    assert.equal(await fs.readFile(options.filePath, "utf8"), "after");
    assert.deepEqual(await fs.readFile(replacementFile), replacementBytes);
    assert.equal(await fs.readFile(appendFile, "utf8"), appendBytes);
  });
}

for (const redirect of ["outside", "prefix", "unregistered", "symlink", "hardlink"]) {
  test(`recovery rejects ${redirect} record redirection and preserves evidence`, async (t) => {
    const { root, options } = await fixture(t);
    interrupt(options, "record");
    const intentFile = fileMutationRecoveryFile(options.filePath);
    const intent = JSON.parse(await fs.readFile(intentFile, "utf8"));
    const recordBytes = await fs.readFile(intent.recordFile);
    const outside = path.join(root, "outside", "session-1", "file-mutations");
    await fs.mkdir(outside, { recursive: true });
    const other = path.join(outside, path.basename(intent.recordFile));
    await fs.writeFile(other, recordBytes);
    if (redirect === "symlink" || redirect === "hardlink") {
      await fs.unlink(intent.recordFile);
      if (redirect === "symlink") await fs.symlink(other, intent.recordFile);
      else await fs.link(other, intent.recordFile);
    } else if (redirect === "prefix") {
      const sibling = `${options.mutationRoot}-outside`;
      await fs.mkdir(sibling);
      intent.recordFile = path.join(sibling, path.basename(other));
      await fs.writeFile(intent.recordFile, recordBytes);
    } else {
      intent.recordFile = other;
    }
    await fs.writeFile(intentFile, JSON.stringify(intent));
    const recoveryOptions = {
      ...options,
      sessionScope: createSessionTreePersistenceContext({
        userId: "user",
        sessionId: "session-2",
        sessionPathResolver: {
          async locateSessionScope() {
            if (redirect === "unregistered") return null;
            return { registered: true, sessionDir: path.join(root, "session-1") };
          },
        },
      }),
    };
    await assert.rejects(
      applyFileMutation(recoveryOptions),
      /recovery scope|not registered|regular file/,
    );
    assert.equal(await fs.readFile(options.filePath, "utf8"), "after");
    assert.deepEqual(await fs.readFile(other), recordBytes);
    assert.deepEqual(await fs.readFile(intent.recordFile), recordBytes);
    assert.equal(await fs.readFile(intentFile, "utf8"), JSON.stringify(intent));
  });
}

test("a recovery intent cannot redirect a write to a different target", async (t) => {
  const { root, options } = await fixture(t);
  interrupt(options, "target");
  const intentFile = fileMutationRecoveryFile(options.filePath);
  const intent = JSON.parse(await fs.readFile(intentFile, "utf8"));
  const other = path.join(root, "other");
  await fs.writeFile(other, "external");
  intent.target = other;
  await fs.writeFile(intentFile, JSON.stringify(intent));
  await assert.rejects(applyFileMutation(options), /Invalid file mutation recovery scope/);
  assert.equal(await fs.readFile(other, "utf8"), "external");
  assert.equal(await fs.readFile(options.filePath, "utf8"), "after");
  assert.equal(await fs.readFile(intentFile, "utf8"), JSON.stringify(intent));
});
