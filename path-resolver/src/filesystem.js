/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { realpath } from "node:fs/promises";
import { filePath as path } from "./platform.js";
import {
  authorizePathRef,
  HOST_FILESYSTEM_ROOT,
  PATH_REF_VIEWS,
  resolvePathPolicy,
  resolveSuperAdminHostRoots,
} from "./path-contract.js";

export async function resolveFilesystemPath(file, readRealpath = realpath) {
  const resolved = path.resolve(file);
  try {
    return await readRealpath(resolved);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    const parent = path.dirname(resolved);
    if (parent === resolved) throw error;
    return path.join(await resolveFilesystemPath(parent, readRealpath), path.basename(resolved));
  }
}

export async function authorizeFilesystemPathRef(input) {
  const pathPolicy = input.pathPolicy === undefined ? resolvePathPolicy() : input.pathPolicy;
  resolveSuperAdminHostRoots(pathPolicy);
  const executionPath = await resolveFilesystemPath(input.executionPath);
  if (input.pathRef.view === PATH_REF_VIEWS.WORKSPACE) {
    return authorizePathRef({
      ...input,
      executionPath,
      workspaceRoot: await resolveFilesystemPath(input.workspaceRoot),
    });
  }
  if (input.pathRef.view === PATH_REF_VIEWS.MOUNT) {
    const mounts = await Promise.all(
      input.mounts.map(async (mount) => ({
        ...mount,
        source: await resolveFilesystemPath(mount.source),
      })),
    );
    return authorizePathRef({ ...input, executionPath, mounts });
  }
  const host = pathPolicy.roles.superAdmin.host;
  const resolveRoots = (roots) =>
    Promise.all(
      roots.map((root) => (root === HOST_FILESYSTEM_ROOT ? root : resolveFilesystemPath(root))),
    );
  const [allowedRoots, deniedRoots] = await Promise.all([
    resolveRoots(host.allowedRoots),
    resolveRoots(host.deniedRoots),
  ]);
  const { trustedDirectories, ...policyOverride } = pathPolicy;
  return authorizePathRef({
    ...input,
    executionPath,
    pathPolicy: resolvePathPolicy({
      trustedDirectories,
      policyOverride: {
        ...policyOverride,
        roles: {
          ...pathPolicy.roles,
          superAdmin: {
            ...pathPolicy.roles.superAdmin,
            host: { ...host, allowedRoots, deniedRoots },
          },
        },
      },
    }),
  });
}
