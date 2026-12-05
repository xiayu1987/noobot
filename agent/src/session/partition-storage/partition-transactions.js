/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isFunction } from "@noobot/shared/value";
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";
import {
  capturePartitionTransactionRequest,
  createPartitionTransactionOutcome,
  partitionEntityKey,
  partitionMutationOwner,
  preparePartitionSessionCommitRequest,
  projectVisiblePartitionMutation,
  requirePartitionEntityOwner,
  requirePartitionEntityReference,
  samePartitionEntityOwner,
} from "@noobot/session-protocol/partition-transaction";
import {
  PartitionAdmissionRejection,
  copyJournalJson,
  partitionJournalError,
} from "@noobot/session-protocol/partition-journal";
import {
  createPartitionCollectionReadBudget,
  createPartitionCollectionSlotBudget,
  requirePartitionCollectionQuery,
  requireSessionCollectionQuery,
  requireSessionCollectionReadQuery,
  requireSessionCollectionOwnerQuery,
  partitionCollectionResultBytes,
} from "@noobot/session-protocol/partition-collection-query";
import { attachPartitionCollectionPublication } from "./partition-collection-index.js";
import { ByteCache } from "@noobot/storage-engine/byte-cache";
import { readStorageBatches } from "@noobot/storage-engine/read-batches";
import {
  finishPartitionCommitPhase,
  observePartitionCommitPhase,
  startPartitionCommitPhase,
} from "./partition-commit-observation.js";
import {
  visitPartitionCollectionKeys,
  lookupLocalEntities,
  lookupPartitionCreationEntries,
  lookupPartitionEntities,
  projectPartitionEntityUpdates,
} from "./partition-entity-directory.js";

function rejectOwner() {
  throw new PartitionAdmissionRejection(
    "SESSION_STORAGE_IDENTITY",
    "Entity owner does not match snapshot",
  );
}

const journalMutations = new WeakMap();

function getJournalMutations(journal, snapshot) {
  let state = journalMutations.get(journal);
  if (!state || state.epoch !== snapshot.epoch || snapshot.sequence > state.sequence) {
    state = {
      epoch: snapshot.epoch,
      sequence: snapshot.sequence,
      cache: new ByteCache(LENGTH_THRESHOLDS.sessionStorage.partitionEntityCacheBytes),
    };
    journalMutations.set(journal, state);
  }
  return state;
}

function retainRecordSlot(state, { snapshot, reference, owner, entry, latest }) {
  if (snapshot.epoch !== state.epoch || snapshot.sequence !== state.sequence) return;
  const { record, slot } = reference;
  const identity = `${record.epoch}:${record.partition}:${record.sequence}`;
  const key = partitionEntityKey(entry.mutation.collection, entry.mutation.key);
  const bytes = entry.encodedBytes + Buffer.byteLength(JSON.stringify({ reference, owner }));
  state.cache.set(
    key,
    { identity, slot, entry, reference, owner, validatedAt: latest ? snapshot.sequence : null },
    bytes,
  );
}

function createCollectionReadState(snapshot) {
  const budget = createPartitionCollectionReadBudget(snapshot);
  return {
    budget,
    readWindow: budget.readWindow,
    references: new ByteCache(snapshot.limits.pageBytes),
  };
}

function collectionQueryReads(snapshot, reads, consumeOperationBytes) {
  return {
    ...reads,
    budget: {
      consume: createPartitionCollectionReadBudget(snapshot, consumeOperationBytes).consume,
    },
  };
}

function validateMutation({ mutation, reference, collection, key, owner }) {
  if (!mutation || mutation.collection !== collection || mutation.key !== key)
    throw partitionJournalError("SESSION_STORAGE_IDENTITY", "Entity reference identity mismatch");
  requirePartitionEntityOwner(owner, reference.record.sequence);
  const actual = partitionMutationOwner(mutation.owner, reference);
  if (!samePartitionEntityOwner(actual, owner))
    throw partitionJournalError("SESSION_STORAGE_IDENTITY", "Entity reference owner mismatch");
  return mutation;
}

function requireQueryOwner(query, owner) {
  if (
    owner &&
    (owner.epoch !== query.snapshot.epoch ||
      owner.sequence > query.snapshot.sequence ||
      owner.partition > query.snapshot.tail.partition)
  )
    rejectOwner();
}

function requireResolvedOwners(owners, staged, entries, cached) {
  if (!owners) return;
  for (const [key, owner] of owners) {
    const actual = (staged.get(key) ?? entries.get(key) ?? cached.get(key))?.owner;
    if (!actual || !samePartitionEntityOwner(actual, owner)) rejectOwner();
  }
}

function cacheCollectionRead(cache, key, entry) {
  if (!cache) return;
  cache.set(key, entry, Buffer.byteLength(JSON.stringify([key, entry])));
}

function selectRecordBatch(batch, { cache, snapshot, latest, collection, select }) {
  for (const { record, entries, slots } of batch) {
    for (const [key, slot, owner] of entries) {
      const entry = slots.get(slot);
      validateMutation({
        mutation: entry?.mutation,
        reference: { record, slot },
        collection,
        key,
        owner,
      });
      select(key, entry, owner);
      retainRecordSlot(cache, { snapshot, reference: { record, slot }, owner, entry, latest });
    }
  }
}

function groupRecordReferences(entries, snapshot, values) {
  const groups = new Map();
  for (const [key, entry] of entries) {
    if (entry === null) {
      values.set(key, null);
      continue;
    }
    const { reference, owner } = entry;
    requirePartitionEntityReference(reference, snapshot);
    const { record, slot } = reference;
    const identity = `${record.epoch}:${record.partition}:${record.sequence}`;
    if (!groups.has(identity)) groups.set(identity, { record, entries: [] });
    groups.get(identity).entries.push([key, slot, owner]);
  }
  return groups;
}

export class PartitionTransactions {
  constructor(journal) {
    this.journal = journal;
    attachPartitionCollectionPublication(journal, ({ previous, snapshot, entities }) => {
      const state = journalMutations.get(journal);
      if (!state) return;
      if (state.epoch !== previous.epoch || state.sequence !== previous.sequence) {
        journalMutations.delete(journal);
        return;
      }
      state.sequence = snapshot.sequence;
      for (const [key, entry] of entities) {
        if (!state.cache.has(key)) continue;
        retainRecordSlot(state, {
          snapshot,
          reference: entry.reference,
          owner: entry.owner,
          entry,
          latest: true,
        });
      }
    });
  }

  async prepareRequest(snapshot, request) {
    return this.journal.withSnapshot(snapshot, () =>
      preparePartitionSessionCommitRequest(snapshot, request),
    );
  }

  async commit(request, callbacks) {
    const { identity, request: captured } = capturePartitionTransactionRequest(
      request,
      this.journal.head.limits,
    );
    const { validateScope, prepare, projectResult } = callbacks;
    if (!isFunction(validateScope) || !isFunction(prepare))
      throw partitionJournalError(
        "SESSION_PUBLICATION_CONTRACT",
        "Collection transactions require scope validation and preparation",
      );
    const { input } = captured;
    const readsBySnapshot = new WeakMap();
    const view = (snapshot, staged, reads, generation) => {
      const getLatestMany = (readState, { collection, keys }) =>
        this.#readLatest(
          requireSessionCollectionQuery({ snapshot, collection, keys }),
          staged,
          readState,
          { includeOwner: true },
        );
      return Object.freeze({
        generation,
        pageRecords: snapshot.limits.pageRecords,
        readWindow: (length, readRecord) => {
          const page = createCollectionReadState(snapshot);
          return page.readWindow(length, (index) =>
            readRecord((query) => getLatestMany(page, query), index),
          );
        },
        getLatestMany: (query) => getLatestMany(collectionQueryReads(snapshot, reads), query),
        getCreationOwners: async ({ collection, keys }) => {
          const owners = new Map();
          for (let offset = 0; offset < keys.length; offset += snapshot.limits.pageRecords) {
            const page = await this.#readCreationOwners(
              requireSessionCollectionQuery({
                snapshot,
                collection,
                keys: keys.slice(offset, offset + snapshot.limits.pageRecords),
              }),
              staged,
              collectionQueryReads(snapshot, reads),
            );
            for (const [key, owner] of page) owners.set(key, owner);
          }
          return owners;
        },
        getLatestByOwner: ({ collection, entities }) =>
          this.#readLatest(
            requireSessionCollectionOwnerQuery({ snapshot, collection, entities }),
            staged,
            collectionQueryReads(snapshot, reads),
            { includeOwner: true },
          ),
      });
    };
    const receipt = await this.journal.appendTransaction(identity, {
      validateScope: async (snapshot) => {
        const reads = createCollectionReadState(snapshot);
        await validateScope(snapshot, view(snapshot, null, reads, snapshot.sequence), input);
        readsBySnapshot.set(snapshot, reads);
      },
      prepare: async (snapshot, stagedEntities, generation) => {
        const current = view(snapshot, stagedEntities, readsBySnapshot.get(snapshot), generation);
        return prepare(snapshot, current, input);
      },
    });
    return createPartitionTransactionOutcome(receipt, projectResult);
  }

  async readKeysByCollection(snapshot, collections) {
    const keys = new Map(collections.map((collection) => [collection, new Set()]));
    await this.visitCollectionKeys(snapshot, collections, (key, collection) => {
      keys.get(collection).add(key);
    });
    return keys;
  }

  async visitCollectionKeys(snapshot, collections, visit) {
    return this.journal.withSnapshot(snapshot, () =>
      visitPartitionCollectionKeys(this.journal, snapshot, collections, visit),
    );
  }

  async projectLatestUpdates() {
    return projectPartitionEntityUpdates(this.journal);
  }

  async lookupMany(input) {
    const query = requirePartitionCollectionQuery(input);
    return this.journal.withSnapshot(query.snapshot, async () => {
      const entries = await this.#lookupQuery(
        query,
        createPartitionCollectionReadBudget(query.snapshot),
      );
      let remainingBytes = query.snapshot.limits.pageBytes;
      const references = new Map();
      for (const [key, entry] of entries) {
        const reference = entry === null ? null : entry.reference;
        remainingBytes -= partitionCollectionResultBytes([key, reference], remainingBytes);
        references.set(key, reference);
      }
      return references;
    });
  }

  async #lookupQuery(query, readBudget) {
    if (!query.keys.length || query.snapshot.sequence === 0)
      return new Map(query.keys.map((key) => [key, null]));
    return lookupLocalEntities(this.journal, query, readBudget);
  }

  async getMany(input) {
    const query = requirePartitionCollectionQuery(input);
    return this.journal.withSnapshot(query.snapshot, async () => {
      const readBudget = createPartitionCollectionReadBudget(query.snapshot);
      const entries = await this.#lookupQuery(query, readBudget);
      return this.#readReferences({ query, directoryEntries: entries, readBudget });
    });
  }

  async lookupLatestMany(input) {
    const query = requireSessionCollectionQuery(input);
    return this.journal.withSnapshot(query.snapshot, async () => {
      const readBudget = createPartitionCollectionReadBudget(query.snapshot);
      const entries = await lookupPartitionEntities(this.journal, query, readBudget);
      let remainingBytes = query.snapshot.limits.pageBytes;
      for (const entry of entries)
        remainingBytes -= partitionCollectionResultBytes(entry, remainingBytes);
      return entries;
    });
  }

  async getLatestMany(input) {
    return this.#readLatest(requireSessionCollectionQuery(input), null);
  }

  async getLatestByOwner(input) {
    return this.#readLatest(requireSessionCollectionOwnerQuery(input), null);
  }

  async withCollectionReader(snapshot, operation, { consumeReadBytes } = {}) {
    return this.journal.withRecordReader(snapshot, () => {
      const reads = createCollectionReadState(snapshot);
      const read = async ({ collection, keys, includeOwner = false, window = false }) => {
        const query = requireSessionCollectionReadQuery({
          snapshot,
          collection,
          keys,
          includeOwner,
          window,
        });
        if (window && consumeReadBytes)
          throw new TypeError("Operation-metered readers cannot open collection windows");

        const queryReads = consumeReadBytes
          ? collectionQueryReads(snapshot, reads, consumeReadBytes)
          : reads;
        const entries = await this.#readLatest(query, null, queryReads, query);
        if (!includeOwner)
          for (const [key, mutation] of entries)
            entries.set(key, projectVisiblePartitionMutation(mutation));
        return entries;
      };
      return operation(
        consumeReadBytes ? read : Object.assign(read, { readWindow: reads.readWindow }),
      );
    });
  }

  async #resolveEntries(query, { stagedEntities, readBudget, references, lookup }) {
    const staged = new Map();
    const cached = new Map();
    const selectors = new Map();
    const creation = lookup === lookupPartitionCreationEntries;
    const retainedState = getJournalMutations(this.journal, query.snapshot);
    const keys = query.keys.filter((key) => {
      const entry = stagedEntities?.get(partitionEntityKey(query.collection, key));
      if (entry !== undefined) {
        staged.set(key, entry);
        return false;
      }
      const owner = query.owners?.get(key);
      requireQueryOwner(query, owner);
      if (!creation && retainedState.sequence === query.snapshot.sequence) {
        const retained = retainedState.cache.get(partitionEntityKey(query.collection, key));
        if (retained && retained.validatedAt !== null) {
          cached.set(key, { reference: retained.reference, owner: retained.owner });
          return false;
        }
      }
      if (!references) return true;
      const latest = JSON.stringify(["latest", query.collection, key]);
      const selector = creation ? JSON.stringify(["creation", query.collection, key]) : latest;
      if (references.has(selector)) {
        cached.set(key, references.get(selector));
        return false;
      }
      if (creation) {
        if (references.has(latest)) {
          cached.set(key, references.get(latest));
          return false;
        }
      }
      selectors.set(key, selector);
      return true;
    });
    const started = keys.length ? startPartitionCommitPhase() : undefined;
    const entries = keys.length
      ? await lookup(this.journal, { ...query, keys }, readBudget)
      : new Map();
    if (started !== undefined)
      finishPartitionCommitPhase(`resolveEntityDirectory:${query.collection}`, started);
    requireResolvedOwners(query.owners, staged, entries, cached);
    for (const [key, entry] of entries) cacheCollectionRead(references, selectors.get(key), entry);
    for (const [key, entry] of cached) entries.set(key, entry);
    return { entries, staged };
  }

  async #readCreationOwners(query, stagedEntities, reads) {
    return this.journal.withSnapshot(query.snapshot, async () => {
      const { entries, staged } = await this.#resolveEntries(query, {
        stagedEntities,
        readBudget: reads.budget,
        references: reads.references,
        lookup: lookupPartitionCreationEntries,
      });
      let remainingBytes = query.snapshot.limits.pageBytes;
      const owners = new Map();
      for (const key of query.keys) {
        const entry = staged.get(key) ?? entries.get(key);
        const owner = entry === null ? null : copyJournalJson(entry.owner);
        remainingBytes -= partitionCollectionResultBytes([key, owner], remainingBytes);
        owners.set(key, owner);
      }
      return owners;
    });
  }

  async #readLatest(query, stagedEntities, reads, { includeOwner = false, window = false } = {}) {
    return this.journal.withSnapshot(query.snapshot, async () => {
      const readBudget = reads?.budget ?? createPartitionCollectionReadBudget(query.snapshot);
      const { entries, staged } = await this.#resolveEntries(query, {
        stagedEntities,
        readBudget,
        references: reads?.references,
        lookup: lookupPartitionEntities,
      });
      return this.#readReferences({
        query,
        directoryEntries: entries,
        readBudget,
        staged,
        includeOwner,
        window,
        latest: true,
      });
    });
  }

  async #loadRecordSlots({ snapshot, collection, identity, record, entries, readBudget }, cache) {
    const cached = new Map();
    const missing = new Set();
    for (const [key, slot] of entries) {
      const retained = cache.cache.get(partitionEntityKey(collection, key));
      if (retained?.identity === identity && retained.slot === slot)
        cached.set(slot, retained.entry);
      else missing.add(slot);
    }
    if (!missing.size) return cached;
    const records = await observePartitionCommitPhase("readEntityRecordSlots", () =>
      this.journal.readRecordSlots({
        snapshot,
        reference: record,
        slots: [...missing],
        readBudget,
      }),
    );
    for (const [slot, entry] of cached) records.set(slot, entry);
    return records;
  }

  async #readReferences({
    query,
    directoryEntries,
    readBudget,
    staged,
    includeOwner,
    window = false,
    latest = false,
  }) {
    const { snapshot, collection } = query;
    const cache = getJournalMutations(this.journal, snapshot);
    const values = new Map();
    const consumeSlotBytes = createPartitionCollectionSlotBudget(
      snapshot,
      window ? readBudget.exceedWindow : undefined,
    );
    const select = (key, { mutation, encodedBytes }, owner) => {
      consumeSlotBytes(encodedBytes);
      const value = copyJournalJson(mutation);
      values.set(key, includeOwner ? { owner: copyJournalJson(owner), mutation: value } : value);
    };
    const load = async (keys) => {
      const entries = keys.map((key) => [key, directoryEntries.get(key)]);
      for (const key of keys) {
        const entry = staged?.get(key);
        if (entry !== undefined) select(key, entry, entry.owner);
      }
      const groups = groupRecordReferences(
        entries.filter(([key]) => !staged?.has(key)),
        snapshot,
        values,
      );
      await readStorageBatches({
        entries: [...groups],
        concurrency: QUANTITY_THRESHOLDS.partitionStorage.recordReadConcurrency,
        read: async ([identity, group]) => {
          const slots = await this.#loadRecordSlots(
            { snapshot, collection, identity, ...group, readBudget },
            cache,
          );
          return { ...group, slots };
        },
        accept: (batch) =>
          selectRecordBatch(batch, { cache, snapshot, latest, collection, select }),
      });
    };
    const keys = window
      ? await readBudget.readWindow(query.keys.length, async (index) => {
          const key = query.keys[index];
          await load([key]);
          return key;
        })
      : query.keys;
    if (!window) await load(keys);
    return new Map(keys.map((key) => [key, values.get(key)]));
  }

  async readEntityTransaction({ snapshot, collection, key, creation = false }) {
    const query = requireSessionCollectionQuery({ snapshot, collection, keys: [key] });
    return this.journal.withSnapshot(snapshot, async () => {
      const readBudget = createPartitionCollectionReadBudget(snapshot);
      const lookup = creation ? lookupPartitionCreationEntries : lookupPartitionEntities;
      const entries = await lookup(this.journal, query, readBudget);
      const entry = entries.get(key);
      if (entry === null) return null;
      const { reference, owner } = entry;
      requirePartitionEntityReference(reference, snapshot);
      const transaction = await this.read({ snapshot, reference: reference.record, readBudget });
      validateMutation({
        mutation: transaction.mutations[reference.slot],
        reference,
        collection,
        key,
        owner,
      });
      return { generation: reference.record.sequence, reference: reference.record, transaction };
    });
  }

  async readGeneration({ snapshot, generation }) {
    const { request } = await this.journal.readSequenceRecord({ snapshot, sequence: generation });
    return request.payload;
  }

  async read({ snapshot, reference, readBudget }) {
    const { request } = await this.journal.readRecord({ snapshot, reference, readBudget });
    return request.payload;
  }

  async readEntity({ snapshot, reference, collection, key, owner }) {
    requirePartitionEntityReference(reference, snapshot);
    const slots = await this.journal.readRecordSlots({
      snapshot,
      reference: reference.record,
      slots: [reference.slot],
      readBudget: createPartitionCollectionReadBudget(snapshot),
    });
    return validateMutation({
      mutation: slots.get(reference.slot)?.mutation,
      reference,
      collection,
      key,
      owner,
    });
  }
}
