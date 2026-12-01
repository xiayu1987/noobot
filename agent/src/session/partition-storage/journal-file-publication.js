/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  createDurableFilePublisher,
  syncStorageDirectory,
} from "@noobot/storage-engine/durable-file";
import { discardStorageStage } from "@noobot/storage-engine/recovery-cleanup";
import { filePath as path } from "@noobot/path-resolver";

const journalStage = (target) => `${target}.publish.tmp`;
const publisher = createDurableFilePublisher(journalStage, { exclusiveStage: true });

export function discardJournalFileStage(target) {
  return discardStorageStage(journalStage(target));
}

export const installJournalFile = publisher.writeDurableNewFile;

export async function replaceJournalFile(target, bytes, { beforeRename, prepare } = {}) {
  await publisher.replaceSyncedFile(target, bytes, beforeRename, prepare);
  await syncStorageDirectory(path.dirname(target));
}
