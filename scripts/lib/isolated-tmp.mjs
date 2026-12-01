/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { DEVELOPMENT_THRESHOLDS } from "./development-thresholds.mjs";
import { constants, lstatSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { open } from "node:fs/promises";
import { withDescriptorLock } from "@noobot/platform-compatibility/descriptor-lock";
import os from "node:os";
import path from "node:path";
import { withoutRuntimeInstancePaths } from "@noobot/runtime-topology-protocol/instance-paths";
import { WORKSPACE_ROOT_ENV } from "@noobot/runtime-topology-protocol/workspace-root";
import { text } from "@noobot/shared/value";

export const ISOLATED_TMP_ENV = "NOOBOT_TEST_TMP_DIR";
const DEFAULT_TMP_MIN_AGE_MS = DEVELOPMENT_THRESHOLDS.time.isolatedTmpMinAgeMs;

async function openPruneLock(file) {
  try {
    return await open(file, "wx+", 0o600);
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  const flags =
    process.platform === "win32"
      ? constants.O_RDWR
      : constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  return open(file, flags);
}

async function assertPruneLock(handle, file) {
  const stat = await handle.stat();
  const entry = lstatSync(file);
  const uid = os.userInfo().uid;
  if (
    !stat.isFile() ||
    stat.nlink !== 1 ||
    entry.isSymbolicLink() ||
    entry.dev !== stat.dev ||
    entry.ino !== stat.ino ||
    (uid >= 0 && (stat.uid !== uid || (stat.mode & 0o077) !== 0))
  )
    throw new Error(`Unsafe cleanup lock: ${file}`);
}

export async function pruneOldest(dir, matches, keep, options = {}) {
  const file = path.join(dir, ".noobot-prune.lock");
  const handle = await openPruneLock(file);
  return withDescriptorLock(
    handle,
    {
      deadline: performance.now() + DEVELOPMENT_THRESHOLDS.time.isolatedTmpLockTimeoutMs,
      pollMs: DEVELOPMENT_THRESHOLDS.time.isolatedTmpLockPollMs,
      timeoutError: () => new Error(`Timed out acquiring cleanup ownership: ${dir}`),
    },
    async () => {
      await assertPruneLock(handle, file);
      return pruneOwnedEntries(dir, matches, keep, options);
    },
  );
}

function pruneOwnedEntries(dir, matches, keep, { minAgeMs = 0, now = Date.now() }) {
  const uid = os.userInfo().uid;
  const entries = [];
  for (const name of readdirSync(dir).filter(
    (name) => name !== ".noobot-prune.lock" && matches(name),
  )) {
    const stat = lstatSync(path.join(dir, name), { throwIfNoEntry: false });
    if (!stat || stat.isSymbolicLink() || (uid >= 0 && stat.uid !== uid)) continue;
    entries.push({ name, mtimeMs: stat.mtimeMs });
  }
  entries.sort((left, right) => left.mtimeMs - right.mtimeMs);
  for (const { name, mtimeMs } of entries.slice(0, Math.max(0, entries.length - keep))) {
    if (now - mtimeMs < minAgeMs) continue;
    rmSync(path.join(dir, name), { recursive: true, force: true });
  }
}

export async function acquireIsolatedTmpDir({
  prefix,
  keep,
  minAgeMs = DEFAULT_TMP_MIN_AGE_MS,
  env = process.env,
  tmpRoot = os.tmpdir(),
}) {
  const inherited = text(env[ISOLATED_TMP_ENV]);
  if (inherited) return { dir: realpathSync.native(inherited), created: false };
  await pruneOldest(tmpRoot, (name) => name.startsWith(prefix), Math.max(0, keep - 1), {
    minAgeMs,
  });
  return { dir: realpathSync.native(mkdtempSync(path.join(tmpRoot, prefix))), created: true };
}

export function buildIsolatedTmpEnv(dir, env = process.env) {
  return {
    ...withoutRuntimeInstancePaths(env),
    [ISOLATED_TMP_ENV]: dir,
    [WORKSPACE_ROOT_ENV]: path.join(dir, "workspace"),
    TMPDIR: dir,
    TMP: dir,
    TEMP: dir,
  };
}
