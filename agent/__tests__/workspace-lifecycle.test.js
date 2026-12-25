/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  rm,
  stat,
  writeFile,
  symlink,
  lstat,
} from "node:fs/promises";
import os from "node:os";
import test from "node:test";
import {
  CONFIG_DOCUMENT_SCOPE,
  repairConfigDocument,
  upgradeConfigModelLibrary,
} from "@noobot/agent-config-protocol";
import { filePath as path } from "@noobot/path-resolver";
import { MODEL_LIBRARY_VERSION, listModelLibraryOptions } from "@noobot/model-protocol";
import {
  renderDefaultMemoryDocument,
  renderDefaultShortMemoryText,
} from "@noobot/memory-protocol/defaults";
import { MEMORY_DOCUMENT_KIND } from "@noobot/memory-protocol/document";
import { renderDefaultExperienceModelText } from "@noobot/memory-protocol/experience/default-model";
import {
  WORKSPACE_LAYOUT,
  WORKSPACE_RUNTIME_DIRECTORIES,
  WORKSPACE_RESET_SECTIONS,
} from "@noobot/workspace-protocol";
import { TEST_SCOPED_SESSION_ROOTS } from "./helpers/scoped-session-roots.js";
import { TEST_STORAGE_SERVICE } from "./helpers/storage-service.js";
import { createTestPartitionStorageBudget } from "./helpers/partition-journal-cases.js";
import {
  ensureUserWorkspace,
  repairUserWorkspace,
  resetUserWorkspace,
  syncUserWorkspace,
} from "../src/workspace-lifecycle/index.js";

const EMPTY_LONG_MEMORY_DOCUMENT = "NOOBOT_LONG_MEMORY/1\n";
const USER_LONG_MEMORY_DOCUMENT = "NOOBOT_LONG_MEMORY/1\n\npersonal_info.occupation：工程师\n";
const BASE_VALUES = repairConfigDocument({
  scope: CONFIG_DOCUMENT_SCOPE.USER,
  target: upgradeConfigModelLibrary({ preferences: { language: "zh-CN" } }).document,
}).document;
const USER_CONFIG = repairConfigDocument({
  scope: CONFIG_DOCUMENT_SCOPE.USER,
  target: upgradeConfigModelLibrary({ preferences: { language: "en-US" } }).document,
}).document;

async function createFixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "noobot-workspace-lifecycle-"));
  const workspaceRoot = path.join(root, "workspace");
  const assetPackagePath = path.join(root, "assets");
  const userPath = path.join(workspaceRoot, "user-1");
  await mkdir(path.join(assetPackagePath, "services"), { recursive: true });
  await mkdir(path.join(assetPackagePath, "skills", "demo"), { recursive: true });
  await writeFile(path.join(assetPackagePath, "services", "built-in.js"), "export default 'v1';\n");
  await writeFile(path.join(assetPackagePath, "skills", "demo", "SKILL.md"), "# demo v1\n");
  const options = {
    workspaceRoot,
    assetPackagePath,
    userId: "user-1",
    baseValues: BASE_VALUES,
    scopedSessionRoots: TEST_SCOPED_SESSION_ROOTS,
    storageService: TEST_STORAGE_SERVICE,
    targetStorageBudget: createTestPartitionStorageBudget(),
  };
  return {
    root,
    userPath,
    assetPackagePath,
    options,
    read: (relativePath) => readFile(path.join(userPath, relativePath), "utf8"),
    write: async (relativePath, content) => {
      await mkdir(path.dirname(path.join(userPath, relativePath)), { recursive: true });
      await writeFile(path.join(userPath, relativePath), content);
    },
    restore: async () => {
      await rm(root, { recursive: true, force: true });
    },
  };
}

test("explicit user files reset moves only unmanaged roots and never follows links", async (t) => {
  const f = await createFixture();
  t.after(f.restore);
  await ensureUserWorkspace(f.options);
  const original = await f.read("config.json");
  await f.write("config-params.json", "{}");
  await f.write(".git/index", "hidden");
  await f.write("项目/runtime/config.json", "project");
  await symlink(f.assetPackagePath, path.join(f.userPath, "external"), "junction");
  const reset = () => resetUserWorkspace({ ...f.options, sections: ["user-files"] });
  const {
    report: { userFiles },
  } = await reset();
  assert.equal(userFiles.removed, 3);
  assert.deepEqual(JSON.parse(await f.read(`${userFiles.backupPath}.json`)).sort(), [
    ".git",
    "external",
    "项目",
  ]);
  assert.equal(userFiles.failed, 0);
  assert.equal(await f.read("config.json"), original);
  assert.equal(await f.read("config-params.json"), "{}");
  assert.equal(await f.read(`${userFiles.backupPath}/.git/index`), "hidden");
  assert.equal(await f.read(`${userFiles.backupPath}/项目/runtime/config.json`), "project");
  assert.ok(
    (await lstat(path.join(f.userPath, userFiles.backupPath, "external"))).isSymbolicLink(),
  );
  assert.ok((await stat(f.assetPackagePath)).isDirectory());
  assert.equal((await reset()).report.userFiles.matched, 0);
});

test("full reset honors directory case semantics and keeps previous backup contents", async (t) => {
  const f = await createFixture();
  t.after(f.restore);
  await ensureUserWorkspace(f.options);
  await f.write("CONFIG-PARAMS.JSON", "params");
  await f.write("runtime/WORKSPACE-BACKUPS/previous/marker", "safe");
  const aliases = await lstat(path.join(f.userPath, "config-params.json"), {
    throwIfNoEntry: false,
  }).catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  const { report } = await resetUserWorkspace({ ...f.options, sections: WORKSPACE_RESET_SECTIONS });
  assert.equal(report.userFiles.failed, 0);
  if (aliases) {
    assert.equal(await f.read("config-params.json"), "params");
    assert.equal(await f.read("runtime/workspace-backups/previous/marker"), "safe");
  } else {
    assert.equal(await f.read(`${report.userFiles.backupPath}/CONFIG-PARAMS.JSON`), "params");
  }
});

test("reset rejects redirected backup directories before moving anything", async (t) => {
  const f = await createFixture();
  t.after(f.restore);
  await ensureUserWorkspace(f.options);
  await f.write("keep.txt", "safe");
  await symlink(
    f.assetPackagePath,
    path.join(f.userPath, WORKSPACE_LAYOUT.WORKSPACE_BACKUPS_DIR),
    "junction",
  );
  await assert.rejects(
    resetUserWorkspace({ ...f.options, sections: ["user-files"] }),
    /Unsafe reset/,
  );
  assert.equal(await f.read("keep.txt"), "safe");
});

async function listBackupFiles(userPath) {
  const backupRoot = path.join(userPath, WORKSPACE_LAYOUT.WORKSPACE_BACKUPS_DIR);
  const [stamp] = await readdir(backupRoot);
  return { stampDir: path.join(backupRoot, stamp), stamps: await readdir(backupRoot) };
}

test("memory creation and repair use the persisted user language and preserve existing models", async () => {
  const fixture = await createFixture();
  try {
    await fixture.write("config.json", JSON.stringify(USER_CONFIG));
    await repairUserWorkspace(fixture.options);
    for (const [file, kind] of [
      ["memory/long-memory-model.md", MEMORY_DOCUMENT_KIND.LONG_MEMORY_MODEL],
      ["memory/experience-fields.md", MEMORY_DOCUMENT_KIND.EXPERIENCE_FIELDS],
    ]) {
      const english = renderDefaultMemoryDocument(kind, "en-US");
      assert.equal(await fixture.read(file), english);
      await fixture.write(file, "invalid document");
      await repairUserWorkspace(fixture.options);
      assert.equal(await fixture.read(file), english);
    }
    const custom = "NOOBOT_LONG_MEMORY_MODEL/2\n\nwork.tech_stack | list:2 | 用户自定义说明\n";
    await fixture.write("memory/long-memory-model.md", custom);
    await fixture.write("config.json", JSON.stringify(BASE_VALUES));
    await repairUserWorkspace(fixture.options);
    assert.equal(await fixture.read("memory/long-memory-model.md"), custom);
    assert.equal(
      await fixture.read("memory/experience-fields.md"),
      renderDefaultMemoryDocument(MEMORY_DOCUMENT_KIND.EXPERIENCE_FIELDS, "en-US"),
    );
  } finally {
    await fixture.restore();
  }
});

test("new English workspaces and memory reset use the configured language", async () => {
  const fixture = await createFixture();
  try {
    await ensureUserWorkspace({ ...fixture.options, baseValues: USER_CONFIG });
    const expected = renderDefaultMemoryDocument(MEMORY_DOCUMENT_KIND.LONG_MEMORY_MODEL, "en-US");
    assert.equal(await fixture.read("memory/long-memory-model.md"), expected);
    await resetUserWorkspace({ ...fixture.options, sections: ["memory"] });
    assert.equal(await fixture.read("memory/long-memory-model.md"), expected);
  } finally {
    await fixture.restore();
  }
});

test("ensure creates a new workspace from the protocols and the asset package", async () => {
  const fixture = await createFixture();
  try {
    assert.equal(await ensureUserWorkspace(fixture.options), fixture.userPath);
    for (const dir of WORKSPACE_RUNTIME_DIRECTORIES) {
      assert.ok((await stat(path.join(fixture.userPath, dir))).isDirectory(), dir);
    }
    assert.equal(await fixture.read("memory/short-memory.json"), renderDefaultShortMemoryText());
    assert.equal(await fixture.read("memory/long-memory.md"), EMPTY_LONG_MEMORY_DOCUMENT);
    assert.equal(
      await fixture.read("memory/long-memory-model.md"),
      renderDefaultMemoryDocument(MEMORY_DOCUMENT_KIND.LONG_MEMORY_MODEL),
    );
    assert.equal(
      await fixture.read("memory/experience-model.md"),
      renderDefaultExperienceModelText(),
    );
    assert.equal(
      await fixture.read("memory/experience-fields.md"),
      renderDefaultMemoryDocument(MEMORY_DOCUMENT_KIND.EXPERIENCE_FIELDS),
    );
    assert.deepEqual(JSON.parse(await fixture.read("config.json")), BASE_VALUES);
    assert.equal(await fixture.read("services/built-in.js"), "export default 'v1';\n");
    assert.equal(await fixture.read("skills/demo/SKILL.md"), "# demo v1\n");
    const state = JSON.parse(await fixture.read(WORKSPACE_LAYOUT.ASSET_STATE_FILE));
    assert.deepEqual(Object.keys(state.files), ["services/built-in.js", "skills/demo/SKILL.md"]);
  } finally {
    await fixture.restore();
  }
});

test("repair on an existing workspace keeps user config, memory and edited assets", async () => {
  const fixture = await createFixture();
  try {
    const userConfig = `${JSON.stringify(USER_CONFIG)}\n`;
    await fixture.write("config.json", userConfig);
    await fixture.write("memory/long-memory.md", USER_LONG_MEMORY_DOCUMENT);
    await fixture.write("services/built-in.js", "export default 'edited';\n");
    await fixture.write("services/user-defined.js", "export default 'user';\n");

    await repairUserWorkspace(fixture.options);

    assert.equal(await fixture.read("config.json"), userConfig);
    assert.equal(await fixture.read("memory/long-memory.md"), USER_LONG_MEMORY_DOCUMENT);
    assert.equal(await fixture.read("services/built-in.js"), "export default 'edited';\n");
    assert.equal(await fixture.read("services/user-defined.js"), "export default 'user';\n");
    assert.equal(await fixture.read("skills/demo/SKILL.md"), "# demo v1\n");
  } finally {
    await fixture.restore();
  }
});

test("concurrent ensure calls resolve to the same workspace", async () => {
  const fixture = await createFixture();
  const lockRoot = `${path.resolve(fixture.options.workspaceRoot)}.mutation-locks`;
  try {
    const results = await Promise.all(
      Array.from({ length: 20 }, () => ensureUserWorkspace(fixture.options)),
    );
    assert.deepEqual(new Set(results), new Set([fixture.userPath]));
    assert.deepEqual(await readdir(lockRoot), []);
  } finally {
    await fixture.restore();
    await rm(lockRoot, { recursive: true, force: true });
  }
});

test("repair backs up and removes the retired user config example once", async () => {
  const fixture = await createFixture();
  try {
    await ensureUserWorkspace(fixture.options);
    await fixture.write("config.example.json", '{"legacy":true}\n');
    await repairUserWorkspace(fixture.options);
    const names = await readdir(fixture.userPath);
    assert.equal(names.includes("config.example.json"), false);
    const { stampDir, stamps } = await listBackupFiles(fixture.userPath);
    assert.equal(
      await readFile(path.join(stampDir, "config.example.json"), "utf8"),
      '{"legacy":true}\n',
    );
    await repairUserWorkspace(fixture.options);
    assert.deepEqual((await listBackupFiles(fixture.userPath)).stamps, stamps);
  } finally {
    await fixture.restore();
  }
});

test("repair backs up invalid config JSON and rebuilds it through the config protocol", async () => {
  const fixture = await createFixture();
  try {
    await fixture.write("config.json", "{broken");
    await repairUserWorkspace(fixture.options);
    assert.deepEqual(JSON.parse(await fixture.read("config.json")), BASE_VALUES);
    const { stampDir } = await listBackupFiles(fixture.userPath);
    assert.equal(await readFile(path.join(stampDir, "config.json"), "utf8"), "{broken");
    const names = await readdir(fixture.userPath);
    assert.equal(
      names.some((name) => name.startsWith("config.json.invalid-")),
      false,
    );
  } finally {
    await fixture.restore();
  }
});

for (const invalid of ["{broken", "[]", "null"]) {
  test(`repair restores ${invalid} then upgrades an unversioned base in the same startup`, async () => {
    const fixture = await createFixture();
    try {
      const baseValues = { providers: { private: { model: "private" } } };
      await fixture.write("config.json", invalid);
      const { report } = await repairUserWorkspace({ ...fixture.options, baseValues });
      const document = JSON.parse(await fixture.read("config.json"));
      assert.equal(report.modelLibraryUpgrade.changed, true);
      assert.equal(document.model_library_version, MODEL_LIBRARY_VERSION);
      assert.equal(document.providers.private.is_custom, true);
      for (const { key } of listModelLibraryOptions()) assert.ok(document.providers[key]);
      const { stampDir } = await listBackupFiles(fixture.userPath);
      assert.equal(await readFile(path.join(stampDir, "config.json"), "utf8"), invalid);
      const before = await fixture.read("config.json");
      const restarted = await repairUserWorkspace({ ...fixture.options, baseValues });
      assert.equal(restarted.report.modelLibraryUpgrade.changed, false);
      assert.equal(await fixture.read("config.json"), before);
    } finally {
      await fixture.restore();
    }
  });
}

test("repair backs up and repairs legacy memory documents", async () => {
  const fixture = await createFixture();
  try {
    await fixture.write("memory/long-memory.md", "1. legacy numbered memory\n");
    await fixture.write("memory/long-memory-model.md", "NOOBOT_LONG_MEMORY_MODEL/1\n");
    await fixture.write("memory/daily_summary/2026-09-01/域.md", "经验：旧\n");

    await repairUserWorkspace(fixture.options);

    assert.equal(await fixture.read("memory/long-memory.md"), EMPTY_LONG_MEMORY_DOCUMENT);
    assert.equal(
      await fixture.read("memory/daily_summary/2026-09-01/域.md"),
      "NOOBOT_EXPERIENCE_DAILY_SUMMARY/1\n\n经验：旧\n",
    );
    assert.equal(
      await fixture.read("memory/long-memory-model.md"),
      renderDefaultMemoryDocument(MEMORY_DOCUMENT_KIND.LONG_MEMORY_MODEL),
    );
    const backupRoot = path.join(fixture.userPath, WORKSPACE_LAYOUT.MEMORY_REPAIR_BACKUPS_DIR);
    const [stamp] = await readdir(backupRoot);
    assert.equal(
      await readFile(path.join(backupRoot, stamp, "memory", "long-memory.md"), "utf8"),
      "1. legacy numbered memory\n",
    );
  } finally {
    await fixture.restore();
  }
});

test("repair does not restore deleted assets while sync restores them", async () => {
  const fixture = await createFixture();
  try {
    await ensureUserWorkspace(fixture.options);
    await rm(path.join(fixture.userPath, "skills", "demo", "SKILL.md"));
    await ensureUserWorkspace(fixture.options);
    await assert.rejects(fixture.read("skills/demo/SKILL.md"), { code: "ENOENT" });
    await syncUserWorkspace(fixture.options);
    assert.equal(await fixture.read("skills/demo/SKILL.md"), "# demo v1\n");
  } finally {
    await fixture.restore();
  }
});

test("sync upgrades pristine assets, keeps edited ones and removes retired pristine ones", async () => {
  const fixture = await createFixture();
  try {
    await writeFile(path.join(fixture.assetPackagePath, "services", "retired.js"), "old\n");
    await ensureUserWorkspace(fixture.options);
    await fixture.write("skills/demo/SKILL.md", "# demo edited\n");
    await writeFile(
      path.join(fixture.assetPackagePath, "services", "built-in.js"),
      "export default 'v2';\n",
    );
    await writeFile(path.join(fixture.assetPackagePath, "skills", "demo", "SKILL.md"), "# v2\n");
    await rm(path.join(fixture.assetPackagePath, "services", "retired.js"));

    await syncUserWorkspace(fixture.options);

    assert.equal(await fixture.read("services/built-in.js"), "export default 'v2';\n");
    assert.equal(await fixture.read("skills/demo/SKILL.md"), "# demo edited\n");
    await assert.rejects(fixture.read("services/retired.js"), { code: "ENOENT" });
  } finally {
    await fixture.restore();
  }
});

test("sync repairs an existing valid config through the config protocol", async () => {
  const fixture = await createFixture();
  try {
    await fixture.write(
      "config.json",
      `${JSON.stringify({ preferences: { language: "xx", undeclared: true } })}\n`,
    );
    await syncUserWorkspace(fixture.options);
    assert.deepEqual(JSON.parse(await fixture.read("config.json")), BASE_VALUES);
  } finally {
    await fixture.restore();
  }
});

test("reset backs up memory and config before regenerating them from the protocols", async () => {
  const fixture = await createFixture();
  try {
    await ensureUserWorkspace(fixture.options);
    await fixture.write("memory/long-memory.md", USER_LONG_MEMORY_DOCUMENT);
    await fixture.write("config.json", `${JSON.stringify(USER_CONFIG)}\n`);
    await fixture.write("services/built-in.js", "export default 'edited';\n");

    await resetUserWorkspace({ ...fixture.options, sections: ["memory", "config"] });

    assert.equal(await fixture.read("memory/long-memory.md"), EMPTY_LONG_MEMORY_DOCUMENT);
    assert.deepEqual(JSON.parse(await fixture.read("config.json")), BASE_VALUES);
    assert.equal(await fixture.read("services/built-in.js"), "export default 'edited';\n");
    const { stampDir } = await listBackupFiles(fixture.userPath);
    assert.equal(
      await readFile(path.join(stampDir, "memory", "long-memory.md"), "utf8"),
      USER_LONG_MEMORY_DOCUMENT,
    );
    assert.deepEqual(
      JSON.parse(await readFile(path.join(stampDir, "config.json"), "utf8")),
      USER_CONFIG,
    );
  } finally {
    await fixture.restore();
  }
});

test("reset of asset and runtime sections backs up assets and keeps backup roots", async () => {
  const fixture = await createFixture();
  try {
    await ensureUserWorkspace(fixture.options);
    await fixture.write("services/built-in.js", "export default 'edited';\n");
    await fixture.write("runtime/session/s1/meta.json", "{}\n");

    await resetUserWorkspace({ ...fixture.options, sections: ["service", "runtime"] });

    assert.equal(await fixture.read("services/built-in.js"), "export default 'v1';\n");
    await assert.rejects(fixture.read("runtime/session/s1/meta.json"), { code: "ENOENT" });
    const { stampDir } = await listBackupFiles(fixture.userPath);
    assert.equal(
      await readFile(path.join(stampDir, "services", "built-in.js"), "utf8"),
      "export default 'edited';\n",
    );
    await assert.rejects(resetUserWorkspace({ ...fixture.options, sections: ["template"] }), {
      code: "FATAL_INVALID_RESET_SECTIONS",
    });
  } finally {
    await fixture.restore();
  }
});

test("repair migrates legacy plugin data into the plugin data root", async () => {
  const fixture = await createFixture();
  try {
    await fixture.write("runtime/workflow/session/s1/d1/plan.json", "{}\n");
    await fixture.write("runtime/harness/runs/d1/harness-run.json", "{}\n");
    await repairUserWorkspace(fixture.options);
    const backupsRoot = path.join(fixture.userPath, WORKSPACE_LAYOUT.WORKSPACE_BACKUPS_DIR);
    const [stamp] = await readdir(backupsRoot);
    assert.equal(
      await readFile(
        path.join(backupsRoot, stamp, "runtime/workflow/session/s1/d1/plan.json"),
        "utf8",
      ),
      "{}\n",
    );
    assert.equal(
      await fixture.read("runtime/plugin-data/workflow/session/s1/d1/plan.json"),
      "{}\n",
    );
    assert.equal(
      await readFile(
        path.join(backupsRoot, stamp, "runtime/harness/runs/d1/harness-run.json"),
        "utf8",
      ),
      "{}\n",
    );
    assert.equal(
      await fixture.read("runtime/plugin-data/harness/runs/d1/harness-run.json"),
      "{}\n",
    );
    await assert.rejects(stat(path.join(fixture.userPath, "runtime", "harness")), {
      code: "ENOENT",
    });
    await assert.rejects(stat(path.join(fixture.userPath, "runtime", "workflow")), {
      code: "ENOENT",
    });
    await fixture.write("runtime/workflow/planning/x.json", "{}\n");
    await assert.rejects(repairUserWorkspace(fixture.options), {
      code: "WORKSPACE_LAYOUT_MIGRATION_CONFLICT",
    });
  } finally {
    await fixture.restore();
  }
});
