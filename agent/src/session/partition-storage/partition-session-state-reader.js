/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  readPartitionCommandReceipt,
  readPartitionDialog,
  readPartitionEventSequence,
  readPartitionLifecycleHeader,
  readPartitionScopedMetadata,
  readPartitionTurnDescriptor,
  readPartitionTurnMembershipAndStates,
  readPartitionTurnState,
} from "@noobot/session-protocol/partition-session-state";
import { partitionJournalError } from "@noobot/session-protocol/partition-journal";
import { capturePartitionSessionScope } from "@noobot/session-protocol/partition-transaction";
import { readPartitionDialogTurnPage } from "@noobot/session-protocol/partition-session-dialogs";
import { readPartitionReplacement } from "@noobot/session-protocol/partition-turn-visibility";
import { requirePartitionTurnTimingRecord } from "@noobot/session-protocol/partition-session-messages";
import {
  readTurnLifecycleReplacements,
  requireTurnLifecycleSourceSelection,
} from "@noobot/session-protocol/turn-lifecycle";
import { PartitionSessionTransactions } from "./partition-session-transactions.js";
import { checkPartitionMessageStorage } from "./partition-message-record.js";
import { PartitionTransactions } from "./partition-transactions.js";
import { readPartitionMutationProjection } from "./partition-mutation-projection.js";
import { partitionLifecycleIndex } from "./partition-lifecycle-index.js";

function appendLifecycleTurnPage(result, { keys, membership, timings }) {
  for (const turnScopeId of keys) {
    const turn = membership.states.get(turnScopeId);
    if (!turn)
      throw partitionJournalError(
        "SESSION_STORAGE_CORRUPT",
        "Lifecycle window references a missing turn",
      );
    Object.defineProperty(result.turns, turnScopeId, { value: turn, enumerable: true });
    const timing = timings.get(turnScopeId);
    if (timing)
      result.turnTimings.push(
        requirePartitionTurnTimingRecord(timing.value, turnScopeId, {
          turns: membership.turns,
          lifecycle: membership.states,
        }),
      );
    const first = membership.anchors.get(turnScopeId);
    if (first) result.messageTurns.push([turnScopeId, first.sessionOrdinal]);
  }
}

async function readLifecycleTurnWindow(read, { snapshot, turnScopeIds, header, checkMessage }) {
  const result = { turns: {}, messageTurns: [], turnTimings: [] };
  for (let start = 0; start < turnScopeIds.length; start += snapshot.limits.pageRecords) {
    const keys = turnScopeIds.slice(start, start + snapshot.limits.pageRecords);
    const membership = await readPartitionTurnMembershipAndStates(read, keys, header, checkMessage);
    const timings = await read({ collection: "timings", keys });
    appendLifecycleTurnPage(result, { keys, membership, timings });
  }
  result.messageTurns.sort((left, right) => left[1] - right[1]);
  return result;
}

export class PartitionSessionStateReader {
  #transactions;
  #collections;

  constructor(journal, scope) {
    this.#transactions = new PartitionSessionTransactions(journal, scope);
    this.#collections = new PartitionTransactions(journal);
  }

  readScopedMetadata(snapshot) {
    return this.#transactions.read(snapshot, readPartitionScopedMetadata);
  }

  async readLifecycleSource(snapshot, options) {
    const { terminalLimit, reconcileTurnScopeIds } = requireTurnLifecycleSourceSelection(options);
    return this.#transactions.read(
      snapshot,
      async (read, scope, { generation, aggregateVersion }) => {
        const get = async (collection, key) =>
          (await read({ collection, keys: [key] })).get(key)?.value ?? null;
        const header = await readPartitionLifecycleHeader(read);
        const selected = await partitionLifecycleIndex.read(get, { terminalLimit });
        const scopes = new Set(selected.map(({ turnScopeId }) => turnScopeId));
        if (header.activeTurnScopeId) scopes.add(header.activeTurnScopeId);
        const checkMessage = (record, messageUid) =>
          checkPartitionMessageStorage(record, {
            snapshot,
            scope,
            messageUid,
            generation: snapshot.sequence,
          });
        const { turns, messageTurns, turnTimings } = await readLifecycleTurnWindow(read, {
          snapshot,
          turnScopeIds: [...scopes],
          header,
          checkMessage,
        });
        const replacedTurns = await readTurnLifecycleReplacements({
          sequence: header.sequence,
          turnScopeIds: reconcileTurnScopeIds,
          read: (turnScopeId) =>
            readPartitionReplacement(get, {
              sessionId: scope.sessionId,
              turnScopeId,
              lifecycleSequence: header.sequence,
            }),
          invalid: (message) => partitionJournalError("SESSION_STORAGE_CORRUPT", message),
        });
        return {
          sessionId: scope.sessionId,
          generation,
          aggregateVersion,
          messageTurnScopeIds: messageTurns.map(([turnScopeId]) => turnScopeId),
          turnLifecycle: {
            sequence: header.sequence,
            activeTurnScopeId: header.activeTurnScopeId,
            turns,
            replacedTurns,
            commandReceipts: [],
          },
          turnTimings,
        };
      },
    );
  }

  readLifecycleHead(snapshot) {
    return this.#transactions.read(snapshot, async (read, scope) => {
      const header = await readPartitionLifecycleHeader(read);
      if (header.activeTurnScopeId) {
        const active = await readPartitionTurnState(
          read,
          header.activeTurnScopeId,
          header,
          (record, messageUid) =>
            checkPartitionMessageStorage(record, {
              snapshot,
              scope,
              messageUid,
              generation: snapshot.sequence,
            }),
        );
        if (active === null)
          throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Missing active lifecycle turn");
      }
      return header;
    });
  }

  readTurnState(snapshot, turnScopeId) {
    return this.#transactions.read(snapshot, async (read, scope) =>
      readPartitionTurnState(
        read,
        turnScopeId,
        await readPartitionLifecycleHeader(read),
        (record, messageUid) =>
          checkPartitionMessageStorage(record, {
            snapshot,
            scope,
            messageUid,
            generation: snapshot.sequence,
          }),
      ),
    );
  }

  readTurnReplacement(snapshot, turnScopeId) {
    return this.#transactions.read(snapshot, async (read, { sessionId }) => {
      const { sequence: lifecycleSequence } = await readPartitionLifecycleHeader(read);
      return readPartitionReplacement(
        async (collection, key) =>
          (await read({ collection, keys: [key] })).get(key)?.value ?? null,
        { sessionId, turnScopeId, lifecycleSequence },
      );
    });
  }

  readTurnDescriptor(snapshot, turnScopeId) {
    return this.#transactions.read(snapshot, (read, scope) =>
      readPartitionTurnDescriptor(read, turnScopeId, (record, messageUid) =>
        checkPartitionMessageStorage(record, {
          snapshot,
          scope,
          messageUid,
          generation: snapshot.sequence,
        }),
      ),
    );
  }

  readEventSequence(snapshot, domain, scopeId) {
    return this.#transactions.read(snapshot, (read, scope) =>
      readPartitionEventSequence(read, { sessionId: scope.sessionId, domain, scopeId }),
    );
  }

  readCommand(snapshot, commandId) {
    return this.#transactions.read(snapshot, (read) =>
      readPartitionCommandReceipt(read, commandId),
    );
  }

  async readMutationProjection(snapshot, commandId) {
    const metadata = await this.#transactions.readMetadata(snapshot);
    const scope = capturePartitionSessionScope(metadata);
    return readPartitionMutationProjection(this.#collections, snapshot, scope, commandId);
  }

  readDialog(snapshot, dialogProcessId) {
    return this.#transactions.read(snapshot, (read) => readPartitionDialog(read, dialogProcessId));
  }

  readDialogTurnPage(snapshot, options) {
    return this.#transactions.read(snapshot, (read) =>
      readPartitionDialogTurnPage(read, snapshot, options),
    );
  }
}
