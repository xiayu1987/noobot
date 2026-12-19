/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { withFileMutationLocks } from "../file-mutation-state.js";
import { publishFileMutation, stageStorageReplacementBytes } from "../file-mutation-publication.js";
import { assertTransferPath, hashBytes, validateManifest } from "./transfer-workspace.js";

async function optionalBytes(filename) {
  try {
    return await readFile(filename);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

export async function commitWorkspaceChanges({
  root,
  before,
  after,
  mutationRoot,
  authorize,
  prepareOutputs,
  abortSignal,
  publish = publishFileMutation,
}) {
  abortSignal?.throwIfAborted();
  validateManifest(before);
  validateManifest(after);
  const originals = new Map(before.map((file) => [file.path, file]));
  const updated = new Map(after.map((file) => [file.path, file]));
  await prepareOutputs?.(updated);
  abortSignal?.throwIfAborted();
  const changed = [...new Set([...originals.keys(), ...updated.keys()])].filter(
    (relative) => originals.get(relative)?.sha256 !== updated.get(relative)?.sha256,
  );
  if (!changed.length) return [];
  const filenames = await Promise.all(
    changed.map((relative) => assertTransferPath(root, relative)),
  );
  for (const filename of filenames) await authorize(filename);
  return withFileMutationLocks(filenames, async () => {
    abortSignal?.throwIfAborted();
    for (let index = 0; index < changed.length; index++) {
      await assertTransferPath(root, changed[index]);
      const bytes = await optionalBytes(filenames[index]);
      if (
        (bytes === null ? null : hashBytes(bytes)) !==
        (originals.get(changed[index])?.sha256 || null)
      ) {
        throw new Error(`execution_workspace_conflict ${changed[index]}`);
      }
    }
    const committed = [];
    try {
      for (let index = 0; index < changed.length; index++) {
        abortSignal?.throwIfAborted();
        const relative = changed[index];
        const oldFile = originals.get(relative);
        const newFile = updated.get(relative);
        const publication = {
          root: mutationRoot,
          id: randomUUID(),
          filePath: filenames[index],
          before: oldFile ? Buffer.from(oldFile.data, "base64") : null,
          after: newFile ? Buffer.from(newFile.data, "base64") : null,
          previousRecord: null,
          record: {
            executionTransfer: true,
            path: relative,
            beforeSha256: oldFile?.sha256 || null,
            afterSha256: newFile?.sha256 || null,
          },
          stageBytes: stageStorageReplacementBytes,
        };
        await publish(publication);
        committed.push(publication);
      }
    } catch (error) {
      await rollback(committed, publish, error);
      throw error;
    }
    return changed;
  });
}

async function rollback(committed, publish, error) {
  const failures = [];
  for (const publication of committed.reverse()) {
    try {
      await publish({
        ...publication,
        before: publication.after,
        after: publication.before,
        previousRecord: publication.record,
        record: null,
      });
    } catch (failure) {
      failures.push(failure);
    }
  }
  if (failures.length)
    throw new AggregateError([error, ...failures], "execution_workspace_rollback_failed");
}
