/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  WORKSPACE_LAYOUT,
  WORKSPACE_LAYOUT_UNMARKED_VERSION,
  WORKSPACE_LAYOUT_UPGRADES,
  WORKSPACE_LAYOUT_VERSION,
  WORKSPACE_RUNTIME_DIRECTORIES,
  WORKSPACE_OPERATION,
  WORKSPACE_SECTIONS,
  WORKSPACE_ASSET_SECTIONS,
  WORKSPACE_ASSET_ACTION,
  WORKSPACE_ASSET_REASON,
  isWorkspacePathSegment,
  isWorkspaceRuntimeRelativePath,
  isWorkspaceUserConfigRelativePath,
  normalizeWorkspaceSections,
  parseWorkspaceAssetState,
  planWorkspaceAssetSync,
  planWorkspaceLayoutMigrations,
  planWorkspaceLayoutUpgrades,
  parseWorkspaceLayoutState,
  renderWorkspaceLayoutState,
  renderWorkspaceAssetState,
  resolvePluginDataRelativePath,
  resolveScopedSessionRoots,
  AGENT_SCOPED_SESSION_ROOTS,
} from "../src/index.js";

const h = (char) => char.repeat(64);

test("user config identity follows the workspace layout", () => {
  assert.equal(isWorkspaceUserConfigRelativePath("alice/config.json"), true);
  for (const value of [
    "config.json",
    "./config.json",
    "../config.json",
    "/alice/config.json",
    "alice/services/config.json",
    "alice/runtime/config.json",
    "alice/config-params.json",
    null,
    undefined,
  ]) {
    assert.equal(isWorkspaceUserConfigRelativePath(value), false);
  }
});

test("layout runtime directories all live under runtime", () => {
  for (const dir of WORKSPACE_RUNTIME_DIRECTORIES) assert.ok(isWorkspaceRuntimeRelativePath(dir));
  assert.ok(WORKSPACE_RUNTIME_DIRECTORIES.includes(WORKSPACE_LAYOUT.PLUGIN_DATA_DIR));
  assert.ok(WORKSPACE_RUNTIME_DIRECTORIES.includes(WORKSPACE_LAYOUT.SESSION_LIFECYCLE_LOCKS_DIR));
  assert.ok(isWorkspaceRuntimeRelativePath(WORKSPACE_LAYOUT.SESSION_TOMBSTONE_FILE));
});

test("plugin data path rejects traversal and invalid segments", () => {
  assert.equal(
    resolvePluginDataRelativePath("workflow", "session"),
    "runtime/plugin-data/workflow/session",
  );
  assert.throws(() => resolvePluginDataRelativePath("..", "x"), TypeError);
  assert.throws(() => resolvePluginDataRelativePath("workflow", "a/b"), TypeError);
  assert.equal(isWorkspacePathSegment("a..b"), false);
  for (const segment of [1, null, undefined, {}, ["session"], " session", "session "]) {
    assert.equal(isWorkspacePathSegment(segment), false);
    assert.throws(() => resolvePluginDataRelativePath("workflow", segment), TypeError);
    assert.throws(() => resolvePluginDataRelativePath(segment, "session"), TypeError);
  }
});

test("sections normalize and reject unknown names", () => {
  const system = ["memory", "runtime", "service", "skill", "config"];
  assert.deepEqual(normalizeWorkspaceSections(), system);
  assert.deepEqual(normalizeWorkspaceSections([]), system);
  assert.deepEqual(normalizeWorkspaceSections(["user-files"]), ["user-files"]);
  for (const input of [null, "user-files", {}, [false], ["user-files", "invalid"]]) {
    assert.throws(() => normalizeWorkspaceSections(input), { code: "WORKSPACE_SECTIONS_INVALID" });
  }
  assert.deepEqual(normalizeWorkspaceSections([" Memory ", "memory"]), ["memory"]);
  assert.throws(() => normalizeWorkspaceSections(["template"]), {
    code: "WORKSPACE_SECTIONS_INVALID",
  });
  assert.deepEqual(WORKSPACE_ASSET_SECTIONS, ["service", "skill"]);
  for (const name of ["memory", "config", "service", "skill"]) {
    assert.equal(WORKSPACE_SECTIONS[name].backupOnReset, true);
  }
  assert.deepEqual(WORKSPACE_SECTIONS.config.retiredPaths, ["config.example.json"]);
});

test("asset state round-trips and rejects invalid documents", () => {
  const text = renderWorkspaceAssetState({
    files: { "skills/b.md": h("b"), "skills/a.md": h("a") },
  });
  assert.deepEqual(Object.keys(parseWorkspaceAssetState(text).files), [
    "skills/a.md",
    "skills/b.md",
  ]);
  assert.throws(() => parseWorkspaceAssetState("{"), { code: "WORKSPACE_ASSET_STATE_INVALID" });
  assert.throws(() => parseWorkspaceAssetState('{"version":2,"files":{}}'), {
    code: "WORKSPACE_ASSET_STATE_INVALID",
  });
  assert.throws(() => parseWorkspaceAssetState('{"version":1,"files":{"../x":"' + h("a") + '"}}'), {
    code: "WORKSPACE_ASSET_STATE_INVALID",
  });
});

test("sync upgrades pristine files, keeps user edits, removes retired pristine files", () => {
  const plan = planWorkspaceAssetSync({
    operation: WORKSPACE_OPERATION.SYNC,
    packageFiles: { new: h("1"), same: h("2"), pristine: h("3"), edited: h("4") },
    installedState: {
      version: 1,
      files: {
        same: h("2"),
        pristine: h("a"),
        edited: h("b"),
        retired: h("c"),
        retiredEdited: h("d"),
      },
    },
    userFiles: {
      same: h("2"),
      pristine: h("a"),
      edited: h("e"),
      retired: h("c"),
      retiredEdited: h("f"),
    },
  });
  const byPath = Object.fromEntries(plan.actions.map((item) => [item.relativePath, item]));
  assert.equal(byPath.new.action, WORKSPACE_ASSET_ACTION.INSTALL);
  assert.equal(byPath.same.reason, WORKSPACE_ASSET_REASON.UP_TO_DATE);
  assert.equal(byPath.pristine.action, WORKSPACE_ASSET_ACTION.UPDATE);
  assert.equal(byPath.edited.reason, WORKSPACE_ASSET_REASON.USER_MODIFIED);
  assert.equal(byPath.retired.action, WORKSPACE_ASSET_ACTION.REMOVE);
  assert.equal(byPath.retiredEdited, undefined);
  assert.deepEqual(plan.nextState.files, {
    new: h("1"),
    same: h("2"),
    pristine: h("3"),
    edited: h("b"),
  });
});

test("repair only installs missing files; create and reset install all", () => {
  const input = {
    packageFiles: { a: h("1"), b: h("2") },
    installedState: { version: 1, files: { a: h("1") } },
    userFiles: { a: h("9") },
  };
  const repair = planWorkspaceAssetSync({ ...input, operation: WORKSPACE_OPERATION.REPAIR });
  assert.deepEqual(
    repair.actions.map((item) => item.relativePath),
    ["b"],
  );
  assert.deepEqual(repair.nextState.files, { a: h("1"), b: h("2") });
  for (const operation of [WORKSPACE_OPERATION.CREATE, WORKSPACE_OPERATION.RESET]) {
    const plan = planWorkspaceAssetSync({ ...input, operation });
    assert.deepEqual(
      plan.actions.map((item) => item.action),
      ["install", "install"],
    );
    assert.deepEqual(plan.nextState.files, input.packageFiles);
  }
  assert.throws(() => planWorkspaceAssetSync({ operation: "copy" }), TypeError);
});

test("layout migration moves legacy plugin data and rejects conflicts", () => {
  const legacy = new Set(["runtime/workflow", "runtime/harness"]);
  const actions = planWorkspaceLayoutMigrations({ exists: (item) => legacy.has(item) });
  assert.deepEqual(
    actions.map((item) => [item.from, item.to, item.action]),
    [
      ["runtime/workflow", "runtime/plugin-data/workflow", "move"],
      ["runtime/harness", "runtime/plugin-data/harness", "move"],
    ],
  );
  assert.deepEqual(planWorkspaceLayoutMigrations({ exists: () => false }), []);
  assert.throws(() => planWorkspaceLayoutMigrations({ exists: () => true }), {
    code: "WORKSPACE_LAYOUT_MIGRATION_CONFLICT",
  });
});

test("layout state round-trips the current version and rejects unknown versions", () => {
  const text = renderWorkspaceLayoutState({ version: WORKSPACE_LAYOUT_VERSION });
  assert.deepEqual(parseWorkspaceLayoutState(text), { version: WORKSPACE_LAYOUT_VERSION });
  for (const bad of ["not json", "{}", JSON.stringify({ version: WORKSPACE_LAYOUT_VERSION + 1 })]) {
    assert.throws(() => parseWorkspaceLayoutState(bad), { code: "WORKSPACE_LAYOUT_STATE_INVALID" });
  }
  assert.throws(() => renderWorkspaceLayoutState({ version: 0 }), {
    code: "WORKSPACE_LAYOUT_STATE_INVALID",
  });
  assert.ok(
    WORKSPACE_SECTIONS.runtime.preserveOnReset.includes(WORKSPACE_LAYOUT.LAYOUT_STATE_FILE),
  );
});

test("layout upgrade plans exclude retired storage handlers", () => {
  const activeIds = [
    "directory-lock-retirement-v27",
    "attachment-catalog-v45",
    "session-partition-format-v47",
    "unsupported-session-storage-retirement-v48",
    "session-partition-metadata-v49",
    "session-context-injection-index-v50",
    "session-thinking-event-index-v51",
    "session-thinking-tool-index-v52",
    "session-thinking-preview-index-v53",
    "memory-single-text-v54",
    "attachment-record-store-v55",
    "session-query-read-budget-v56",
    "session-artifact-directory-v57",
    "execution-locations-v58",
    "session-thinking-detail-count-v59",
  ];
  for (const [installedVersion, expected] of [
    [WORKSPACE_LAYOUT_UNMARKED_VERSION, activeIds],
    [3, activeIds],
    [43, activeIds.slice(1)],
    [47, activeIds.slice(3)],
    [48, activeIds.slice(4)],
    [49, activeIds.slice(5)],
    [50, activeIds.slice(6)],
    [51, activeIds.slice(7)],
    [52, activeIds.slice(8)],
    [53, activeIds.slice(9)],
    [54, activeIds.slice(10)],
    [55, activeIds.slice(11)],
    [56, activeIds.slice(12)],
    [57, activeIds.slice(13)],
  ]) {
    assert.deepEqual(
      planWorkspaceLayoutUpgrades({ installedVersion }).map(({ id }) => id),
      expected,
    );
  }
  assert.deepEqual(planWorkspaceLayoutUpgrades({ installedVersion: WORKSPACE_LAYOUT_VERSION }), []);
  assert.equal(WORKSPACE_LAYOUT_UPGRADES.at(-1).toVersion, WORKSPACE_LAYOUT_VERSION);
  assert.throws(() => planWorkspaceLayoutUpgrades({}), TypeError);
});

test("scoped session roots are the agent roots plus plugin-declared plugin-data roots", () => {
  assert.deepEqual(AGENT_SCOPED_SESSION_ROOTS, [WORKSPACE_LAYOUT.AGENT_SESSION_DIR]);
  assert.deepEqual(resolveScopedSessionRoots([]), [WORKSPACE_LAYOUT.AGENT_SESSION_DIR]);
  assert.deepEqual(
    resolveScopedSessionRoots([{ pluginId: "workflow", scopedSessionRoots: ["session", "a/b"] }]),
    [
      WORKSPACE_LAYOUT.AGENT_SESSION_DIR,
      "runtime/plugin-data/workflow/session",
      "runtime/plugin-data/workflow/a/b",
    ],
  );
  assert.throws(() => resolveScopedSessionRoots(null), TypeError);
  assert.throws(() => resolveScopedSessionRoots([{ pluginId: "w" }]), TypeError);
  assert.throws(
    () => resolveScopedSessionRoots([{ pluginId: "w", scopedSessionRoots: ["../x"] }]),
    TypeError,
  );
  assert.throws(
    () => resolveScopedSessionRoots([{ pluginId: "w", scopedSessionRoots: ["/abs"] }]),
    TypeError,
  );
  assert.throws(
    () => resolveScopedSessionRoots([{ pluginId: "w", scopedSessionRoots: ["s", "s"] }]),
    TypeError,
  );
});
