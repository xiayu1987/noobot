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
import { authorizeFilesystemPathRef, resolveFilesystemPath } from "../src/filesystem.js";
import { resolvePathPolicy } from "../src/path-contract.js";

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "path-identity-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = path.join(root, "workspace");
  const alias = path.join(root, "alias");
  await fs.mkdir(workspace);
  await fs.symlink(workspace, alias, "junction");
  return { root, workspace, alias };
}

test("filesystem workspace authorization resolves roots and missing descendants consistently", async (t) => {
  const { root, workspace, alias } = await fixture(t);
  const input = {
    pathRef: { view: "workspace", path: "nested/new.txt", owner: "u1" },
    principal: { userId: "u1", role: "regular_user" },
    capability: "file.write",
    workspaceRoot: alias,
    executionPath: path.join(workspace, "nested/new.txt"),
  };
  assert.equal((await authorizeFilesystemPathRef(input)).allowed, true);
  await fs.symlink(root, path.join(workspace, "escape"), "junction");
  const escaped = await authorizeFilesystemPathRef({
    ...input,
    executionPath: path.join(alias, "escape/outside.txt"),
  });
  assert.equal(escaped.code, "workspace_path_out_of_scope");
  assert.equal(
    (await authorizeFilesystemPathRef({ ...input, principal: { userId: "other" } })).allowed,
    false,
  );
});

test("filesystem mount authorization preserves read-only rules and rejects escapes", async (t) => {
  const { root, workspace, alias } = await fixture(t);
  const input = {
    pathRef: { view: "mount", mount: "/assets", path: "new.txt" },
    capability: "file.read",
    executionPath: path.join(workspace, "new.txt"),
    mounts: [{ target: "/assets", source: alias, readOnly: true }],
  };
  assert.equal((await authorizeFilesystemPathRef(input)).allowed, true);
  assert.equal(
    (await authorizeFilesystemPathRef({ ...input, capability: "file.write" })).code,
    "mount_read_only",
  );
  assert.equal(
    (await authorizeFilesystemPathRef({ ...input, executionPath: path.join(root, "outside") }))
      .code,
    "mount_path_out_of_scope",
  );
});

test("filesystem host authorization canonicalizes both allowed and denied roots", async (t) => {
  const { root, workspace, alias } = await fixture(t);
  const denied = path.join(workspace, "private");
  await fs.mkdir(denied);
  const input = {
    pathRef: { view: "host", path: path.join(workspace, "new.txt") },
    principal: { userId: "admin", role: "super_admin" },
    capability: "file.write",
    executionPath: path.join(workspace, "new.txt"),
    pathPolicy: resolvePathPolicy({
      policyOverride: {
        roles: {
          superAdmin: {
            host: {
              allowedRoots: [alias],
              deniedRoots: [path.join(alias, "private")],
            },
          },
        },
      },
    }),
  };
  assert.equal((await authorizeFilesystemPathRef(input)).allowed, true);
  assert.equal(
    (await authorizeFilesystemPathRef({ ...input, executionPath: path.join(denied, "new.txt") }))
      .code,
    "host_path_denied",
  );
  assert.equal(
    (await authorizeFilesystemPathRef({ ...input, executionPath: path.join(root, "outside") }))
      .code,
    "host_path_out_of_scope",
  );
  await assert.rejects(authorizeFilesystemPathRef({ ...input, pathPolicy: {} }), /must be created/);
});

test("filesystem identity resolution propagates errors other than missing entries", async () => {
  const failure = Object.assign(new Error("denied"), { code: "EACCES" });
  await assert.rejects(
    resolveFilesystemPath(os.tmpdir(), async () => {
      throw failure;
    }),
    (error) => error === failure,
  );
});
