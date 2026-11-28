/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  contextSourceMessageMembership,
  isContextSourceMessageCandidate,
} from "@noobot/context-protocol/assembly/source";
import {
  partitionContextInjectionPageKey,
  updatePartitionContextMembership,
} from "@noobot/session-protocol/partition-context-index";
import {
  readDirectoryOrdinals,
  updateOrdinalDirectory,
} from "@noobot/session-protocol/ordinal-directory";
import { partitionMessageEntryKey } from "@noobot/session-protocol/partition-session-messages";
import { partitionJournalError } from "@noobot/session-protocol/partition-journal";
import { createPartitionIndexMutations } from "./partition-index-mutations.js";

const collection = "contextCandidateRanges";
const membership = (record) =>
  record === null
    ? { independent: false, injectionKey: null }
    : contextSourceMessageMembership(record.message);

async function latestOrdinal(directory) {
  for await (const ordinal of readDirectoryOrdinals(async (prefix) =>
    (await directory.getMany([prefix])).get(prefix),
  ))
    return ordinal;
  return null;
}

function injectionDirectory(plan, identity, root) {
  const key = (prefix) => partitionContextInjectionPageKey(identity, prefix);
  return {
    async getMany(prefixes) {
      const values = await plan.getMany(collection, prefixes.filter(Boolean).map(key));
      return new Map(
        prefixes.map((prefix) => [prefix, prefix ? values.get(key(prefix)) : root.value]),
      );
    },
    set(prefix, value) {
      if (!prefix) root.value = value;
      plan.set(collection, key(prefix), value);
    },
    remove: (prefix) => plan.remove(collection, key(prefix)),
  };
}

function groupInjectionTransition(groups, transition) {
  const before = membership(transition.before).injectionKey;
  const after = membership(transition.after).injectionKey;
  for (const identity of new Set([before, after])) {
    if (identity === null) continue;
    if (!groups.has(identity)) groups.set(identity, []);
    groups.get(identity).push({ ...transition, beforeIdentity: before, afterIdentity: after });
  }
}

function groupInjections(messageTransitions) {
  const groups = new Map();
  for (const transition of messageTransitions) groupInjectionTransition(groups, transition);
  return groups;
}

async function updateInjectionDirectory(directory, identity, changes) {
  for (const { before, after, beforeIdentity, afterIdentity } of changes) {
    if (beforeIdentity === afterIdentity) continue;
    if (beforeIdentity === identity)
      await updateOrdinalDirectory(directory, before.sessionOrdinal, false);
    if (afterIdentity === identity)
      await updateOrdinalDirectory(directory, after.sessionOrdinal, true);
  }
}

async function updateInjections(plan, messageTransitions, affected) {
  const groups = groupInjections(messageTransitions);
  const latest = { before: new Map(), after: new Map() };
  for (const [identity, changes] of groups) {
    const stored = await plan.read(collection, partitionContextInjectionPageKey(identity, ""));
    if (stored === null && changes.some(({ beforeIdentity }) => beforeIdentity === identity))
      throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Missing context injection directory");
    const root = { value: stored ?? { ordinals: [] } };
    const directory = injectionDirectory(plan, identity, root);
    const previous = await latestOrdinal(directory);
    latest.before.set(identity, previous);
    await updateInjectionDirectory(directory, identity, changes);
    const next = await latestOrdinal(directory);
    latest.after.set(identity, next);
    if (previous !== null) affected.add(previous);
    if (next !== null) affected.add(next);
  }
  return latest;
}

async function readAffectedRecord(plan, ordinal, sessionId, original) {
  const get = original ? plan.read : plan.get;
  const key = partitionMessageEntryKey("messageOrder", sessionId, ordinal);
  const uid = await get("messageOrder", key);
  if (uid === null) return null;
  const record = await get("messages", uid);
  if (!record || record.sessionOrdinal !== ordinal)
    throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Invalid context injection position");
  return record;
}

function isCandidate(record, latest) {
  const { independent, injectionKey } = membership(record);
  return (
    independent || (injectionKey !== null && latest.get(injectionKey) === record.sessionOrdinal)
  );
}

function indexOrdinalRecord(records, side, record) {
  if (record === null) return;
  const ordinal = record.sessionOrdinal;
  if (!records.has(ordinal)) records.set(ordinal, { before: null, after: null });
  records.get(ordinal)[side] = record;
}

function indexOrdinalTransitions(messageTransitions) {
  const records = new Map();
  for (const { before, after } of messageTransitions) {
    indexOrdinalRecord(records, "before", before);
    indexOrdinalRecord(records, "after", after);
  }
  return records;
}

function candidateTransitions(previous, next, wasCandidate, candidate) {
  const beforeDialog = previous?.message.dialogProcessId;
  const afterDialog = next?.message.dialogProcessId;
  const transitions = [];
  if (wasCandidate && (!candidate || beforeDialog !== afterDialog))
    transitions.push({
      dialogProcessId: beforeDialog,
      ordinal: previous.sessionOrdinal,
      present: false,
    });
  if (candidate && (!wasCandidate || beforeDialog !== afterDialog))
    transitions.push({
      dialogProcessId: afterDialog,
      ordinal: next.sessionOrdinal,
      present: true,
    });
  return transitions;
}

async function updateContextIndex(view, mutations, messageTransitions, rebuilding) {
  if (!messageTransitions.length) return;
  const plan = createPartitionIndexMutations(view, mutations);
  const records = indexOrdinalTransitions(messageTransitions);
  const affected = new Set(records.keys());
  const latest = await updateInjections(
    plan,
    rebuilding
      ? messageTransitions.map((change) => ({ ...change, before: null }))
      : messageTransitions,
    affected,
  );
  const sessionId = transitionRecord(messageTransitions[0]).message.sessionId;
  const transitions = [];
  for (const ordinal of affected) {
    const change = records.get(ordinal);
    const previous = change
      ? change.before
      : await readAffectedRecord(plan, ordinal, sessionId, true);
    const next = change ? change.after : await readAffectedRecord(plan, ordinal, sessionId, false);
    const candidate = isCandidate(next, latest.after);
    const wasCandidate =
      rebuilding && change
        ? isContextSourceMessageCandidate(previous.message)
        : isCandidate(previous, latest.before);
    transitions.push(...candidateTransitions(previous, next, wasCandidate, candidate));
  }
  await updatePartitionContextMembership({ ...plan, getOriginal: plan.read }, transitions);
  await plan.apply();
}

function transitionRecord({ before, after }) {
  return after === null ? before : after;
}

export function preparePartitionContextIndex(view, mutations, messageTransitions) {
  return updateContextIndex(view, mutations, messageTransitions, false);
}

export function rebuildPartitionContextIndex(view, mutations, records) {
  return updateContextIndex(
    view,
    mutations,
    records.map((record) => ({ before: record, after: record })),
    true,
  );
}
