/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export function createBackendRuntimeLock({ rootPackage, rootLock, runtimePackage }) {
  if (rootLock.lockfileVersion !== 3 || rootLock.version !== rootPackage.version) {
    throw new Error("Desktop backend requires the current root npm v3 lockfile");
  }
  const selected = new Set(runtimePackage.workspaces);
  const excluded = rootPackage.workspaces.filter((workspace) => !selected.has(workspace));
  for (const workspace of selected) {
    if (!rootPackage.workspaces.includes(workspace) || !rootLock.packages[workspace]) {
      throw new Error(`Desktop backend workspace is missing from root lockfile: ${workspace}`);
    }
  }
  const packages = Object.fromEntries(
    Object.entries(rootLock.packages).filter(([location, entry]) => {
      if (entry.link) return selected.has(entry.resolved);
      return !excluded.some(
        (workspace) => location === workspace || location.startsWith(`${workspace}/`),
      );
    }),
  );
  packages[""] = {
    name: runtimePackage.name,
    version: runtimePackage.version,
    workspaces: runtimePackage.workspaces,
  };
  return {
    ...rootLock,
    name: runtimePackage.name,
    version: runtimePackage.version,
    packages,
  };
}
