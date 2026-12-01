/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { FILE_MUTATION_ERROR_CODE, createFileMutationError } from "@noobot/file-mutation-protocol";
import { canonicalStorageTarget, withStorageTargetLocks } from "@noobot/storage-engine/file-lock";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";

export function fileContentSha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export async function assertFileMutationVersion(filePath, expectedSha256) {
  const actualSha256 = await readFile(filePath)
    .then(fileContentSha256)
    .catch((error) => {
      if (error?.code === "ENOENT") return null;
      throw error;
    });
  if (actualSha256 === expectedSha256) return;
  throw createFileMutationError(
    FILE_MUTATION_ERROR_CODE.CONFLICT,
    `file changed since it was loaded: ${filePath}; read the file again and rebuild the patch`,
    { details: { filePath, expectedSha256, actualSha256 } },
  );
}

export const canonicalFilePath = canonicalStorageTarget;

export async function withFileMutationLocks(filePaths, operation) {
  const contract = {
    timeoutMs: TIME_THRESHOLDS.fileMutation.lockTimeoutMs,
    pollMs: TIME_THRESHOLDS.fileMutation.lockPollIntervalMs,
    missingError: (cause) => cause,
    busyError: () =>
      Object.assign(new Error("file mutation lock timeout"), {
        code: "FILE_MUTATION_BUSY",
        statusCode: 409,
      }),
    identityError: () => new Error("file mutation lock identity changed"),
  };
  return withStorageTargetLocks(filePaths, contract, operation);
}
