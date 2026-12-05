/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isDeepStrictEqual } from "node:util";
import {
  EXECUTION_LOCATION_COLLECTIONS,
  executionLocationClaimKey,
  executionLocationSelectors,
  projectExecutionLocationClaim,
  requireExecutionLocationClaim,
} from "@noobot/session-protocol/execution-location-index";
import { partitionJournalError } from "@noobot/session-protocol/partition-journal";
import { PARTITION_SESSION_METADATA } from "@noobot/session-protocol/partition-transaction";
import { readPartitionTurnStatePage } from "./partition-session-source.js";
import { PartitionTransactions } from "./partition-transactions.js";
import { EXECUTION_QUERY_COMMAND } from "@noobot/session-protocol/execution-lifecycle";

const { claims } = EXECUTION_LOCATION_COLLECTIONS;

function indexDamage(message) {
  return partitionJournalError("SESSION_STORAGE_CORRUPT", message);
}

function requireBucket(raw) {
  if (
    !Array.isArray(raw) ||
    raw.length === 0 ||
    raw.some((key) => typeof key !== "string") ||
    new Set(raw).size !== raw.length
  )
    throw indexDamage("Invalid execution location bucket");
  return raw;
}

async function* readPublishedTurnPages(journal, snapshot, turnScopeIds) {
  const { collection, key } = PARTITION_SESSION_METADATA;
  const metadata = await new PartitionTransactions(journal).withCollectionReader(
    snapshot,
    async (read) => (await read({ collection, keys: [key] })).get(key),
  );
  if (metadata === null) throw indexDamage("Execution location owner metadata is missing");
  const scope = { sessionId: snapshot.sessionId, parentSessionId: metadata.value.parentSessionId };
  for (let offset = 0; offset < turnScopeIds.length;) {
    const keys = turnScopeIds.slice(offset, offset + snapshot.limits.pageRecords);
    const states = await readPartitionTurnStatePage({
      journal,
      snapshot,
      scope,
      turnScopeIds: keys,
    });
    if (states.length === 0) throw indexDamage("Execution location turn page made no progress");
    for (const [index, turn] of states.entries()) yield [keys[index], turn];
    offset += states.length;
  }
}

export async function planPartitionExecutionLocations({
  journal,
  sessionDirectory,
  snapshot,
  turnScopeIds,
  store,
}) {
  async function* changes() {
    for await (const [turnScopeId, turn] of readPublishedTurnPages(
      journal,
      snapshot,
      turnScopeIds,
    )) {
      const key = executionLocationClaimKey(sessionDirectory, turnScopeId);
      const raw = await store.get(claims, key);
      const before = raw === null ? null : requireExecutionLocationClaim(raw, key);
      if (
        before !== null &&
        (before.epoch !== snapshot.epoch || before.sessionId !== snapshot.sessionId)
      )
        throw indexDamage("Execution location owner changed without retiring its claim");
      const after =
        turn === null ? null : projectExecutionLocationClaim(sessionDirectory, snapshot, turn);
      yield { key, before, after };
    }
  }
  return planClaimChanges(store, changes());
}

async function planClaimChanges(store, changes) {
  const mutations = [];
  const buckets = new Map();
  const changeMembership = async (selector, claimKey, insert) => {
    const bucketId = JSON.stringify(selector);
    if (!buckets.has(bucketId)) {
      const raw = await store.get(...selector);
      buckets.set(bucketId, {
        selector,
        existed: raw !== null,
        members: new Set(raw === null ? [] : requireBucket(raw)),
      });
    }
    const { members } = buckets.get(bucketId);
    if (members.has(claimKey) === insert)
      throw indexDamage("Execution location membership disagrees with claim");
    if (insert) members.add(claimKey);
    else members.delete(claimKey);
  };

  async function changeClaimMembership(claim, key, insert) {
    if (claim === null) return;
    for (const selector of executionLocationSelectors(claim))
      await changeMembership(selector, key, insert);
  }

  for await (const { key, before, after } of changes) {
    if (isDeepStrictEqual(before, after)) continue;
    if (before !== null) await changeClaimMembership(before, key, false);
    if (after !== null) await changeClaimMembership(after, key, true);
    mutations.push(
      after === null
        ? { collection: claims, key, type: "delete" }
        : { collection: claims, key, type: before === null ? "insert" : "replace", value: after },
    );
  }
  for (const {
    selector: [collection, key],
    existed,
    members,
  } of buckets.values()) {
    if (members.size)
      mutations.push({
        collection,
        key,
        type: existed ? "replace" : "insert",
        value: [...members],
      });
    else if (existed) mutations.push({ collection, key, type: "delete" });
  }
  return mutations;
}

async function readExecutionLocationBucket(store, collection, id) {
  const raw = await store.get(collection, id);
  if (raw === null) return [];
  const selected = [];
  for (const key of requireBucket(raw)) {
    const claim = requireExecutionLocationClaim(await store.get(claims, key), key);
    if (
      !executionLocationSelectors(claim).some(
        ([name, value]) => name === collection && value === id,
      )
    )
      throw indexDamage("Execution location selector disagrees with claim");
    selected.push(claim);
  }
  return selected;
}

export async function selectExecutionLocations(store, command, { executionId, rootExecutionId }) {
  const { execution, parent, root } = EXECUTION_LOCATION_COLLECTIONS;
  const focus = executionId ? await readExecutionLocationBucket(store, execution, executionId) : [];
  const related = [];
  if (command === EXECUTION_QUERY_COMMAND.CHILDREN_GET)
    related.push(...(await readExecutionLocationBucket(store, parent, executionId)));
  if (command === EXECUTION_QUERY_COMMAND.TREE_GET) {
    const roots = rootExecutionId
      ? [rootExecutionId]
      : [...new Set(focus.map((claim) => claim.rootExecutionId))];
    for (const id of roots) related.push(...(await readExecutionLocationBucket(store, root, id)));
  }
  const selected = new Map(
    focus.map((claim) => [
      executionLocationClaimKey(claim.sessionDirectory, claim.turnScopeId),
      claim,
    ]),
  );
  const relatedIds = new Set(related.map((claim) => claim.executionId));
  relatedIds.delete(executionId);
  for (const id of relatedIds) {
    for (const claim of await readExecutionLocationBucket(store, execution, id))
      selected.set(executionLocationClaimKey(claim.sessionDirectory, claim.turnScopeId), claim);
  }
  return [...selected.values()];
}

export async function retireSessionExecutionLocations(store, sessionDirectory) {
  const selected = await readExecutionLocationBucket(
    store,
    EXECUTION_LOCATION_COLLECTIONS.session,
    sessionDirectory,
  );
  const changes = selected.map((before) => ({
    key: executionLocationClaimKey(sessionDirectory, before.turnScopeId),
    before,
    after: null,
  }));
  const mutations = await planClaimChanges(store, changes);
  if (mutations.length) await store.commit(mutations);
}
