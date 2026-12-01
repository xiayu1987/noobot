/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createHash } from "node:crypto";
import path from "node:path";
import { FILE_MUTATION_RECOVERY_PREFIX } from "./index.js";

export function fileMutationRecoveryFile(target) {
  if (!path.isAbsolute(target) || path.resolve(target) !== target)
    throw new TypeError("File mutation recovery requires a canonical absolute target");
  const identity = createHash("sha256").update(target).digest("hex");
  return path.join(path.dirname(target), `${FILE_MUTATION_RECOVERY_PREFIX}${identity}.json`);
}

export function assertFileMutationRecoveryScope(target, intent, recordRoot) {
  if (
    typeof recordRoot !== "string" ||
    !path.isAbsolute(recordRoot) ||
    intent.target !== target ||
    path.dirname(intent.recordFile) !== recordRoot ||
    path.resolve(intent.recordFile) !== intent.recordFile ||
    path.resolve(intent.stage) !== intent.stage ||
    path.dirname(intent.stage) !== path.dirname(target) ||
    !/^\.noobot-mutation-[a-f0-9-]{36}$/.test(path.basename(intent.stage)) ||
    !/^[a-f0-9-]{36}\.json$/i.test(path.basename(intent.recordFile))
  )
    throw new TypeError("Invalid file mutation recovery scope");
  return intent;
}
