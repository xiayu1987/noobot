/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path } from "@noobot/path-resolver";
import { resolveSessionNamedTitle } from "@noobot/session-protocol";
import {
  decodePartitionJournalControl,
  partitionCollectionReadMinimumBytes,
  partitionJournalError,
  requirePartitionJournalUpgradeHead,
} from "@noobot/session-protocol/partition-journal";
import {
  assertPartitionSessionScope,
  PARTITION_SESSION_METADATA,
} from "@noobot/session-protocol/partition-transaction";
import {
  readPartitionAuthorityPublication,
  requirePartitionSessionAuthority,
  SESSION_DOCUMENT_FILE,
} from "@noobot/session-protocol/session-reader";
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";
import { readFilePrefix } from "@noobot/shared/read-file-prefix";
import { fsOpen, withContainedStorageFileReads } from "@noobot/storage-engine/fs-adapter";
import { readSessionStorageAuthority } from "../session/session-storage-authority.js";
import { readJournalHead } from "../session/partition-storage/journal-io.js";
import { PartitionJournal } from "../session/partition-storage/partition-journal.js";
import { readIndexedPartitionTitle } from "../session/partition-storage/partition-session-title.js";
import { PartitionTransactions } from "../session/partition-storage/partition-transactions.js";
import { withLockedJournalSnapshot } from "../session/partition-storage/session-snapshot-store.js";

async function readDocumentTitle(directory, sessionId) {
  const limit = LENGTH_THRESHOLDS.sessionStorage.journalControlBytes;
  const bytes = await readFilePrefix(
    path.join(directory, SESSION_DOCUMENT_FILE),
    limit + 1,
    fsOpen,
  );
  if (bytes.length > limit) return "";
  const document = JSON.parse(bytes.toString("utf8"));
  return document?.sessionId === sessionId ? resolveSessionNamedTitle(document) : "";
}

function titleReadFailed(error) {
  return (
    error instanceof SyntaxError ||
    error instanceof TypeError ||
    error instanceof RangeError ||
    ["ENOENT", "ENOTDIR", "EACCES", "EPERM", "ELOOP", "EIO"].includes(error?.code) ||
    error?.code?.startsWith("SESSION_")
  );
}

function decodePreviewHead(bytes) {
  return requirePartitionJournalUpgradeHead(
    decodePartitionJournalControl(bytes.toString("utf8")),
    partitionCollectionReadMinimumBytes,
  );
}

function consumePreviewBytes() {
  let remaining = LENGTH_THRESHOLDS.sessionStorage.quarantineTitleReadBytes;
  return (bytes) => {
    remaining -= bytes;
    if (remaining < 0)
      throw partitionJournalError("SESSION_QUERY_BUDGET", "Quarantine title read budget exceeded");
  };
}

async function readPartitionTitle(read, snapshot) {
  const { collection, key } = PARTITION_SESSION_METADATA;
  const metadata = (await read({ collection, keys: [key] })).get(key)?.value;
  const scope = { sessionId: snapshot.sessionId, parentSessionId: metadata?.parentSessionId };
  assertPartitionSessionScope(snapshot, metadata, scope);
  const namedTitle = resolveSessionNamedTitle(metadata);
  if (namedTitle) return namedTitle;
  return readIndexedPartitionTitle({ read, snapshot, scope });
}

async function readPartitionPreview(directory, sessionId) {
  const facts = await readSessionStorageAuthority(directory);
  if (!requirePartitionSessionAuthority(facts)) return "";
  let root;
  const { head } = await readPartitionAuthorityPublication(facts.migration, (segments) => {
    root = path.join(directory, ...segments);
    return readJournalHead(root, { readBytes: 0 }, decodePreviewHead);
  });
  if (head.sessionId !== sessionId || !head.sequence) return "";
  const journal = new PartitionJournal(root);
  journal.head = head;
  return readPublishedTitleSnapshot(journal);
}

function readPublishedTitleSnapshot(journal) {
  const transactions = new PartitionTransactions(journal);
  return withLockedJournalSnapshot(journal, journal.head, (snapshot) =>
    transactions.withCollectionReader(snapshot, (read) => readPartitionTitle(read, snapshot), {
      consumeReadBytes: consumePreviewBytes(),
    }),
  );
}

export async function readQuarantineSessionTitle(directory, sessionId, format) {
  try {
    const title = await withContainedStorageFileReads(directory, () =>
      format === "partition"
        ? readPartitionPreview(directory, sessionId)
        : readDocumentTitle(directory, sessionId),
    );
    return title
      .slice(0, LENGTH_THRESHOLDS.sessionStorage.listMessagePreviewChars)
      .replace(/[\uD800-\uDBFF]$/u, "");
  } catch (error) {
    if (titleReadFailed(error)) return "";
    throw error;
  }
}
