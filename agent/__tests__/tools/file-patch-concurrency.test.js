/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  test,
  assert,
  fs,
  os,
  path,
  buildAgentContext,
  parseToolResult,
  createFileTool,
} from "./helpers/file-script-length-guards-helper.js";
import { createPatchFileTool } from "../../src/tools/execution/file-patch-tool.js";
import { syncBuiltinESMExports } from "node:module";
import { fileMutationRecoveryFile } from "@noobot/file-mutation-protocol/recovery-node";
import { invokePatchFile } from "./helpers/patch-base-versions.js";
import { createWorkspaceIoExecutor } from "../../src/tools/core/workspace-io-executor.js";
import { resolveToolExecutionPolicy } from "@noobot/execution-isolation-protocol";
import { STORAGE_TEXT_LAYOUT } from "@noobot/storage-protocol";
import { updateText } from "../../src/memory/storage/file-ops.js";
import {
  readFileMutation,
  resolveFileMutationRoot,
} from "../../src/tools/execution/file-mutation-service.js";

async function fixture(t, overrides = () => ({})) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-patch-concurrency-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const context = buildAgentContext(root);
  const io = createWorkspaceIoExecutor({
    executionPolicy: resolveToolExecutionPolicy({ toolName: "patch_file" }),
  });
  const workspaceIo = { ...io, ...overrides({ root, io }) };
  const tool = createPatchFileTool({
    agentContext: context,
    runtime: context.bindings.runtime,
    workspaceIo,
    mutationScopeId: "turn-test",
  });
  const invoke = (body, options = {}) =>
    invokePatchFile(tool, root, {
      ...options,
      riskLevel: "low",
      format: "apply_patch",
      patch: `*** Begin Patch\n${body}\n*** End Patch`,
    }).then(parseToolResult);
  return { root, context, invoke };
}

const update = (file, before, after) => `*** Update File: ${file}\n@@\n-${before}\n+${after}`;

test("patch dry run leaves pending text append and body unchanged", async (t) => {
  const { root, invoke } = await fixture(t);
  const file = path.join(root, "memory.md");
  const pending = file + STORAGE_TEXT_LAYOUT.appendIntentSuffix;
  await fs.writeFile(file, "base\n");
  const intent = JSON.stringify({ version: 1, offset: 5, payload: "tail\n" });
  await fs.writeFile(pending, intent);
  const result = await invoke(update("memory.md", "base", "preview"), { dryRun: true });
  assert.equal(result.dryRun, true);
  assert.equal(await fs.readFile(file, "utf8"), "base\n");
  assert.equal(await fs.readFile(pending, "utf8"), intent);
});

test("write_file waits for memory read-modify-write on the same Markdown target", async (t) => {
  const { root, context } = await fixture(t);
  const file = path.join(root, "memory.md");
  await fs.writeFile(file, "base\n");
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const editing = updateText(file, async (text) => {
    entered.resolve();
    await release.promise;
    return text + "memory\n";
  });
  await entered.promise;
  const write = createFileTool({ agentContext: context }).find(
    (tool) => tool.name === "write_file",
  );
  const writing = write.invoke({ filePath: "memory.md", content: "tool\n", riskLevel: "low" });
  await new Promise(setImmediate);
  assert.equal(await fs.readFile(file, "utf8"), "base\n");
  release.resolve();
  await Promise.all([editing, writing]);
  assert.equal(await fs.readFile(file, "utf8"), "tool\n");
});

test("patch compensates a committed file when its intent cleanup fails", async (t) => {
  const { root, context, invoke } = await fixture(t);
  for (const name of ["a.txt", "b.txt"]) await fs.writeFile(path.join(root, name), "base\n");
  const failingIntent = fileMutationRecoveryFile(await fs.realpath(path.join(root, "b.txt")));
  const originalRm = fs.rm;
  let injected = false;
  t.mock.method(fs, "rm", async (file, options) => {
    if (file === failingIntent && !injected) {
      injected = true;
      throw Object.assign(new Error("injected intent cleanup failure"), { code: "EACCES" });
    }
    return originalRm(file, options);
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  await assert.rejects(
    invoke(["a.txt", "b.txt"].map((name) => update(name, "base", "patched")).join("\n")),
    { code: "file_mutation_commit_failed" },
  );
  assert.equal(injected, true);
  for (const name of ["a.txt", "b.txt"])
    assert.equal(await fs.readFile(path.join(root, name), "utf8"), "base\n");
  const mutationRoot = resolveFileMutationRoot(context.bindings.runtime.systemRuntime.sessionDir);
  assert.deepEqual(await fs.readdir(mutationRoot), []);
  assert.equal(
    (await fs.readdir(root)).some((name) => name.startsWith(".noobot-mutation-")),
    false,
  );
});

test("patch continues after script and write_file changes, recording the gaps separately", async (t) => {
  const { root, context, invoke } = await fixture(t, () => ({}));
  const file = path.join(root, "a.txt");
  await fs.writeFile(file, "base\n");
  const first = await invoke(update("a.txt", "base", "patched"));
  await fs.writeFile(file, "script\n");
  await invoke(update("a.txt", "script", "patched-again"));
  const write = createFileTool({ agentContext: context }).find(
    (tool) => tool.name === "write_file",
  );
  await write.invoke({ filePath: "a.txt", content: "replaced\n", riskLevel: "low" });
  const last = await invoke(update("a.txt", "replaced", "final"));
  assert.equal(first.mutations[0].id, last.mutations[0].id);
  assert.equal(last.mutations[0].aggregate.revision, 3);
  assert.equal(last.mutations[0].aggregate.externalChangeCount, 2);
  const record = await readFileMutation({
    mutationRoot: resolveFileMutationRoot(context.bindings.runtime.systemRuntime.sessionDir),
    mutationId: last.mutations[0].id,
  });
  assert.equal(record.snapshots.before, "base\n");
  assert.equal(record.snapshots.after, "final\n");
  assert.deepEqual(
    record.snapshots.externalChanges.map(({ before, after }) => [before, after]),
    [
      ["patched\n", "script\n"],
      ["patched-again\n", "replaced\n"],
    ],
  );
  assert.equal(record.snapshots.diffs[2].lines[0].text, "replaced");
});

test("a change after patch preparation is rejected and a fresh read recovers", async (t) => {
  let interfere = true;
  const { root, invoke } = await fixture(t, ({ io }) => ({
    async readBuffer(target) {
      const buffer = await io.readBuffer(target);
      if (interfere) {
        interfere = false;
        await fs.writeFile(target, "external\n");
      }
      return buffer;
    },
  }));
  const file = path.join(root, "a.txt");
  await fs.writeFile(file, "base\n");
  await assert.rejects(invoke(update("a.txt", "base", "stale")), {
    code: "file_mutation_conflict",
  });
  assert.equal(await fs.readFile(file, "utf8"), "external\n");
  assert.equal((await invoke(update("a.txt", "external", "fresh"))).ok, true);
  assert.equal(await fs.readFile(file, "utf8"), "fresh\n");
});

test("add cannot overwrite a file that appeared after preparation", async (t) => {
  const { root, invoke } = await fixture(t, () => ({
    async readBuffer(target) {
      await fs.writeFile(target, "external\n");
      throw Object.assign(new Error("not found at read time"), { code: "ENOENT" });
    },
  }));
  await assert.rejects(invoke("*** Add File: a.txt\n+new"), { code: "file_mutation_conflict" });
  assert.equal(await fs.readFile(path.join(root, "a.txt"), "utf8"), "external\n");
});

test("delete checks the version read during preparation", async (t) => {
  const { root, invoke } = await fixture(t, ({ io }) => ({
    async readBuffer(target) {
      const buffer = await io.readBuffer(target);
      await fs.writeFile(target, "external\n");
      return buffer;
    },
  }));
  await fs.writeFile(path.join(root, "a.txt"), "base\n");
  await assert.rejects(invoke("*** Delete File: a.txt"), { code: "file_mutation_conflict" });
  assert.equal(await fs.readFile(path.join(root, "a.txt"), "utf8"), "external\n");
});

test("move detects a changed source and restores the overwritten destination", async (t) => {
  const { root, invoke } = await fixture(t, ({ root: tmpRoot, io }) => ({
    async readBuffer(target) {
      const buffer = await io.readBuffer(target);
      if (target.endsWith("b.txt")) await fs.writeFile(path.join(tmpRoot, "a.txt"), "external\n");
      return buffer;
    },
  }));
  await fs.writeFile(path.join(root, "a.txt"), "base\n");
  await fs.writeFile(path.join(root, "b.txt"), "destination\n");
  await assert.rejects(invoke("*** Update File: a.txt\n*** Move to: b.txt\n@@\n-base\n+moved"), {
    code: "file_mutation_conflict",
  });
  assert.equal(await fs.readFile(path.join(root, "a.txt"), "utf8"), "external\n");
  assert.equal(await fs.readFile(path.join(root, "b.txt"), "utf8"), "destination\n");
});

test("rollback preserves external changes and still restores other files", async (t) => {
  let stagedWrites = 0;
  const { root, invoke } = await fixture(t, ({ root: tmpRoot, io }) => ({
    async writeBytes(target, content) {
      if (++stagedWrites === 3) {
        await fs.writeFile(path.join(tmpRoot, "b.txt"), "external\n");
        throw new Error("injected failure");
      }
      await io.writeBytes(target, content);
    },
  }));
  for (const name of ["a.txt", "b.txt", "c.txt"])
    await fs.writeFile(path.join(root, name), "base\n");
  await assert.rejects(
    invoke(["a.txt", "b.txt", "c.txt"].map((name) => update(name, "base", "patched")).join("\n")),
    { code: "file_mutation_rollback_conflict" },
  );
  assert.equal(await fs.readFile(path.join(root, "a.txt"), "utf8"), "base\n");
  assert.equal(await fs.readFile(path.join(root, "b.txt"), "utf8"), "external\n");
  assert.equal(await fs.readFile(path.join(root, "c.txt"), "utf8"), "base\n");
});

test("move chain commit failure restores each initial file state", async (t) => {
  let stagedWrites = 0;
  const { root, invoke } = await fixture(t, ({ io }) => ({
    async writeBytes(target, content) {
      if (++stagedWrites === 2) throw new Error("injected failure");
      await io.writeBytes(target, content);
    },
  }));
  await fs.writeFile(path.join(root, "a.txt"), "base\n");
  await fs.writeFile(path.join(root, "b.txt"), "destination\n");
  await assert.rejects(
    invoke(
      "*** Update File: a.txt\n*** Move to: b.txt\n*** Update File: b.txt\n*** Move to: c.txt",
    ),
    /injected failure/,
  );
  assert.equal(await fs.readFile(path.join(root, "a.txt"), "utf8"), "base\n");
  assert.equal(await fs.readFile(path.join(root, "b.txt"), "utf8"), "destination\n");
  await assert.rejects(fs.access(path.join(root, "c.txt")), { code: "ENOENT" });
});
