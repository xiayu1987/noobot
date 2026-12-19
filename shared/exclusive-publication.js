/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createRequire } from "node:module";
import { getSystemErrorName } from "node:util";

let renameNoReplace;

export function publishExclusive(source, target, linkThenUnlinkSource) {
  if (process.platform !== "android") return linkThenUnlinkSource(source, target);
  renameNoReplace ??= createRequire(import.meta.url)("./publish.node");
  const errno = renameNoReplace(source, target);
  if (errno === 0) return;
  const code = getSystemErrorName(-errno);
  throw Object.assign(new Error(`${code}: renameat2 '${source}' -> '${target}'`), {
    code,
    errno: -errno,
    syscall: "renameat2",
    path: source,
    dest: target,
  });
}
