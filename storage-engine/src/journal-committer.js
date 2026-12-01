/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  requireJournalCommitter,
  requireJournalCommitOwner,
  requireJournalCommitPlan,
} from "@noobot/storage-protocol";

export function createJournalCommitter(contract) {
  const operations = requireJournalCommitter(contract);

  return async function commit(owner, batch) {
    requireJournalCommitOwner(owner);
    let committed;
    try {
      await operations.withPublicationLock(owner.lockPath, async () => {
        const head = await operations.readHead(owner.root, owner.work);
        operations.validateHead(head, owner.head);
        let receipts = owner.receipts;
        if (receipts === null || head.sequence > owner.head.sequence)
          receipts = await operations.recoverReceipts(owner.root, head, owner.work, receipts ?? []);
        committed = requireJournalCommitPlan(
          await operations.plan(owner, { head, previousReceipts: receipts, batch }),
        );
        await operations.publish(owner, head, committed);
      });
    } catch (cause) {
      if (cause === owner.failure) throw cause;
      if (committed && operations.hasAcknowledgements(committed))
        throw operations.uncertainError(cause);
      throw cause;
    }
    owner.head = committed.head;
    owner.receipts = committed.receipts;
    return committed;
  };
}
