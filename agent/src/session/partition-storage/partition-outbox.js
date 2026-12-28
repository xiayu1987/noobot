/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { collectTaskCalls } from "./partition-task-calls.js";
import { getEventFamily } from "@noobot/event-protocol";
import {
  createSessionArtifactDirectoryPage,
  SESSION_FILE_ARTIFACT_FAMILY,
  sessionArtifactOrdinalDirectory,
} from "@noobot/session-protocol/session-artifact-events";
import { messageReadJsonBytes } from "@noobot/session-protocol/message-read-budget";
import { MESSAGE_EVENT_TYPE } from "@noobot/event-protocol/message-event";
import { pluginArtifactKey } from "@noobot/event-protocol/plugin-artifact-event";
import { sessionFileArtifactKey } from "@noobot/event-protocol/session-file-artifact-event";
import { projectCanonicalActivityTimelineEvent } from "@noobot/event-protocol/activity-timeline";
import {
  compactThinkingToolEvent,
  projectLatestTaskCheck,
  projectThinkingToolEvent,
  thinkingDetailEventMember,
} from "@noobot/event-protocol/tool-timeline";
import {
  PARTITION_OUTBOX_DELIVERY_COMPACTIONS,
  PARTITION_SESSION_ARTIFACT_EVENTS,
  PARTITION_THINKING_TASK_CHECK_KEY,
  PARTITION_THINKING_TOOL_EVENT_KEY,
  partitionThinkingIndexKey,
  partitionThinkingEventSelectors,
  requirePartitionThinkingReferences,
} from "@noobot/session-protocol/partition-collections";
import {
  createPartitionMutationReader,
  PARTITION_LIFECYCLE_HEADER,
  requirePartitionOutboxTail,
} from "@noobot/session-protocol/partition-transaction";
import {
  acknowledgeAuthorityEventDelivery,
  authorityEventConsumerDelivery,
  authorityOutboxCommittedPageWindow,
  authorityOutboxPositionKey,
  AUTHORITY_OUTBOX_PAGE_LIMIT,
  compactAuthorityEventOutbox,
  decodeStoredAuthorityOutboxCursor,
  encodeStoredAuthorityOutboxEvent,
  projectAuthorityOutboxEnvelope,
  recordAuthorityEventDeliveryAttempt,
  requireAuthorityOutboxConsumer,
  requireAuthorityOutboxCursorAdvances,
  requireAuthorityOutboxTurnRange,
  removeAuthorityOutboxTurnRange,
} from "@noobot/event-protocol/outbox";
import {
  PartitionAdmissionRejection,
  partitionJournalError,
} from "@noobot/session-protocol/partition-journal";
import {
  partitionCollectionResultBytes,
  requirePartitionCollectionPageLimit,
} from "@noobot/session-protocol/partition-collection-query";
import { isPlainObject } from "@noobot/shared/value";
import {
  assertCommittedEventPosition,
  partitionAuthorityEventRecord as eventRecord,
  partitionAuthorityEventVisible as visible,
  partitionEventTurnVisibility as outboxTurnVisibility,
  requireCommittedEventPosition,
} from "./partition-event-visibility.js";
import { checkPartitionMessageStorage } from "./partition-message-record.js";
import { createPartitionIndexMutations } from "./partition-index-mutations.js";
import {
  bindPartitionThinkingIndex,
  partitionThinkingMembers,
} from "./partition-thinking-index.js";
import {
  isPartitionArtifactRetired,
  preparePartitionAuthorityEvents,
  readPartitionArtifactDirectoryEntry,
} from "./partition-artifact-events.js";

function corrupt(message, cause) {
  throw Object.assign(partitionJournalError("SESSION_STORAGE_CORRUPT", message), { cause });
}

function admit(operation) {
  try {
    return operation();
  } catch (cause) {
    if (!(cause instanceof TypeError)) throw cause;
    throw Object.assign(
      new PartitionAdmissionRejection("SESSION_COMMIT_INPUT_INVALID", cause.message),
      {
        cause,
      },
    );
  }
}

async function readOutboxTail(get) {
  return requirePartitionOutboxTail(
    await get(PARTITION_LIFECYCLE_HEADER.collection, PARTITION_LIFECYCLE_HEADER.key),
  );
}

function consumerCursor(value, consumerId, sequence) {
  try {
    return decodeStoredAuthorityOutboxCursor(value, consumerId, sequence);
  } catch (cause) {
    corrupt("Invalid partition outbox consumer cursor", cause);
  }
}

function turnRange(value, turnScopeId, sequence) {
  try {
    return requireAuthorityOutboxTurnRange(value, turnScopeId, sequence);
  } catch (cause) {
    corrupt("Invalid partition outbox turn range", cause);
  }
}

function requireCommittedEventId(id) {
  if (typeof id !== "string" || !id) corrupt("Missing partition event position");
  return id;
}

function committedEvent(value, id, scope, ordinal) {
  const event = eventRecord(value, id, scope);
  if (event.ordinal !== ordinal) corrupt("Partition event ordinal mismatch");
  return event;
}

async function readCommittedRange(getMany, { after, end, scope }) {
  const positions = [];
  for (let sequence = after + 1; sequence <= end; sequence += 1)
    positions.push(authorityOutboxPositionKey(sequence));
  if (!positions.length) return [];
  const order = await getMany("eventOrder", positions);
  const ids = positions.map((key) => requireCommittedEventId(order.get(key)));
  if (new Set(ids).size !== ids.length) corrupt("Duplicate partition event position");
  const records = await getMany("events", ids);
  return ids.map((id, index) => committedEvent(records.get(id), id, scope, after + index + 1));
}

async function filterDeliverableEvents({ getMany, readVisibility }, events, tail) {
  if (!events.length) return events;
  const scopes = [...new Set(events.map((event) => event.envelope.identity.turnScopeId))];
  const [ranges, compactions, visibility] = await Promise.all([
    getMany("turnOutbox", scopes),
    getMany(
      PARTITION_OUTBOX_DELIVERY_COMPACTIONS,
      events.map(({ eventId }) => eventId),
    ),
    readVisibility(scopes),
  ]);
  return events.filter((event) => {
    const turnScopeId = event.envelope.identity.turnScopeId;
    return (
      visible(event, ranges.get(turnScopeId), tail, compactions.get(event.eventId)) &&
      visibility.get(turnScopeId)
    );
  });
}

async function readRange(view, { after, end, scope, sequence }) {
  const events = await readCommittedRange(view.getMany, { after, end, scope });
  return filterDeliverableEvents(view, events, sequence);
}

function outboxMutationView(view, mutations) {
  const pending = new Map();
  for (const [index, mutation] of mutations.entries()) {
    if (!pending.has(mutation.collection)) pending.set(mutation.collection, new Map());
    pending.get(mutation.collection).set(mutation.key, { index, owner: mutation.owner, mutation });
  }
  const entries = async (collection, keys) => {
    if (!pending.has(collection)) pending.set(collection, new Map());
    const values = pending.get(collection);
    const missing = [...new Set(keys)].filter((key) => !values.has(key));
    if (missing.length) {
      const loaded = await view.getLatestMany({ collection, keys: missing });
      for (const [key, entry] of loaded) values.set(key, entry);
    }
    return new Map(keys.map((key) => [key, values.get(key)]));
  };
  const getMany = async (collection, keys) =>
    new Map(
      [...(await entries(collection, keys))].map(([key, entry]) => [
        key,
        entry === null || entry.mutation.remove ? null : entry.mutation.value,
      ]),
    );
  const get = async (collection, key) => (await getMany(collection, [key])).get(key);
  const set = (collection, key, value, previous) => {
    if (!pending.has(collection)) pending.set(collection, new Map());
    const staged = pending.get(collection);
    const current = staged.get(key);
    const mutation = { collection, key, value, owner: previous?.owner ?? null };
    const index = current && Object.hasOwn(current, "index") ? current.index : mutations.length;
    mutations[index] = mutation;
    staged.set(key, { index, owner: mutation.owner, mutation });
  };
  const read = createPartitionMutationReader(({ collection, keys }) => entries(collection, keys));
  return { entries, getMany, get, set, read };
}

async function readDeliveryTargets(view, deliveries, scope, sequence) {
  const ids = new Set();
  for (const update of deliveries) {
    admit(() => {
      if (!isPlainObject(update) || !["attempt", "acknowledge"].includes(update.type))
        throw new TypeError("Unknown outbox delivery update");
      requireAuthorityOutboxConsumer(update.consumerId);
      if (typeof update.eventId !== "string" || !update.eventId.trim())
        throw new TypeError("Outbox delivery requires an eventId");
    });
    ids.add(update.eventId);
  }
  const targets = await view.entries("events", [...ids]);
  const records = new Map();
  for (const [id, entry] of targets) {
    if (!entry || entry.mutation.remove)
      throw new PartitionAdmissionRejection(
        "SESSION_OUTBOX_EVENT_MISSING",
        "Authority event is missing",
      );
    const record = eventRecord(entry.mutation.value, id, scope);
    records.set(id, { entry, record });
  }
  const events = [...records.values()].map(({ record }) => record);
  const positions = events.map(({ ordinal }) => authorityOutboxPositionKey(ordinal));
  const order = await view.getMany("eventOrder", positions);
  events.forEach((event, index) =>
    assertCommittedEventPosition(event, sequence, order.get(positions[index])),
  );
  const visible = await filterDeliverableEvents(view, events, sequence);
  if (visible.length !== records.size)
    throw new PartitionAdmissionRejection(
      "SESSION_OUTBOX_EVENT_MISSING",
      "Authority event was removed",
    );
  return records;
}

async function prepareDeliveries(view, deliveries, { scope, sequence, limit }) {
  const results = [];

  for (let start = 0; start < deliveries.length; start += limit) {
    const page = deliveries.slice(start, start + limit);
    const records = await readDeliveryTargets(view, page, scope, sequence);
    for (const update of page)
      results.push(applyDeliveryUpdate(view, records.get(update.eventId), update));
  }
  return results;
}

function applyDeliveryUpdate({ set }, target, update) {
  const { ordinal, ...event } = target.record;
  const applied = admit(() =>
    update.type === "attempt"
      ? recordAuthorityEventDeliveryAttempt([event], update)
      : acknowledgeAuthorityEventDelivery([event], update),
  );
  const [next] = applied.outbox;
  if (JSON.stringify(next.deliveries) !== JSON.stringify(event.deliveries)) {
    target.record = { ...next, ordinal };
    set("events", update.eventId, encodeStoredAuthorityOutboxEvent(target.record), target.entry);
  }
  return {
    eventId: update.eventId,
    delivery: authorityEventConsumerDelivery(next, update.consumerId),
  };
}

async function prepareTurnRemovalPage({ entries, get, set }, turnScopeIds, sequence) {
  const ranges = await entries("turnOutbox", turnScopeIds);
  for (const turnScopeId of turnScopeIds) {
    const previous = ranges.get(turnScopeId);
    if (!previous && (await get("lifecycle", turnScopeId)) !== null)
      corrupt("Missing partition outbox turn range");
    if (!previous) continue;
    const range = turnRange(previous.mutation.value, turnScopeId, sequence);
    if (!range.eventCount) continue;
    const key = partitionThinkingIndexKey(turnScopeId);
    const index = (await entries("metadata", [key])).get(key);
    requirePartitionThinkingReferences(index?.mutation.value);
    set("metadata", key, [], index);
    set(
      "turnOutbox",
      turnScopeId,
      removeAuthorityOutboxTurnRange(range, turnScopeId, sequence),
      previous,
    );
  }
}

function requireDeliveredEvents(events, consumerId) {
  for (const event of events) {
    if (authorityEventConsumerDelivery(event, consumerId).deliveredAt) continue;
    throw Object.assign(
      new PartitionAdmissionRejection(
        "SESSION_OUTBOX_CURSOR_UNDELIVERED",
        "Outbox cursor cannot skip an undelivered event",
      ),
      { eventId: event.eventId },
    );
  }
}

async function prepareCursors(view, outboxCursors, { scope, sequence }) {
  const { entries, set } = view;
  const results = [];
  for (const update of outboxCursors) {
    const { consumerId, expectedCursor, cursor } = update;
    const previous = (await entries("outboxConsumers", [consumerId])).get(consumerId);
    const current = consumerCursor(previous?.mutation.value ?? null, consumerId, sequence) ?? 0;
    if (current !== expectedCursor)
      throw Object.assign(
        new PartitionAdmissionRejection(
          "SESSION_OUTBOX_CURSOR_CONFLICT",
          "Outbox consumer cursor conflict",
        ),
        { currentCursor: current },
      );
    if (cursor > sequence)
      throw new PartitionAdmissionRejection(
        "SESSION_COMMIT_INPUT_INVALID",
        "Outbox cursor exceeds event sequence",
      );
    requireDeliveredEvents(
      await readRange(view, { after: current, end: cursor, scope, sequence }),
      consumerId,
    );
    if (cursor !== current) set("outboxConsumers", consumerId, { consumerId, cursor }, previous);
    results.push({ consumerId, cursor });
  }
  return results;
}

export function bindArtifactIndex(plan) {
  const directory = sessionArtifactOrdinalDirectory(plan, null);
  return {
    async update(envelope, ordinal, present) {
      await directory.update(ordinal, present);
      await sessionArtifactOrdinalDirectory(plan, envelope.identity.turnScopeId).update(
        ordinal,
        present,
      );
    },
    async retire(turnScopeId) {
      const turn = sessionArtifactOrdinalDirectory(plan, turnScopeId);
      for await (const ordinal of turn.ordinals({ after: 0 })) {
        await directory.update(ordinal, false);
        await turn.update(ordinal, false);
      }
    },
  };
}

async function admitAuthorityEvents(staged, authorityEvents, scope, indexes) {
  try {
    return await preparePartitionAuthorityEvents(staged, authorityEvents, scope, indexes);
  } catch (cause) {
    if (
      !(cause instanceof TypeError) &&
      !["SESSION_EVENT_CONFLICT", "SESSION_EVENT_SEQUENCE_CONFLICT"].includes(cause.code)
    )
      throw cause;
    throw Object.assign(
      new PartitionAdmissionRejection(cause.code ?? "SESSION_COMMIT_INPUT_INVALID", cause.message),
      { cause },
    );
  }
}

const OUTBOX_MAINTENANCE_KEY = "outboxMaintenance";

function readMaintenanceCursor(previous, sequence) {
  const after = previous === null ? 0 : previous.mutation.value?.cursor;
  if (!Number.isSafeInteger(after) || after < 0 || after > sequence)
    corrupt("Invalid partition outbox maintenance cursor");
  return after;
}

async function prepareMaintenance(view, options, { scope, sequence, limit }) {
  const key = OUTBOX_MAINTENANCE_KEY;
  const previous = (await view.entries("metadata", [key])).get(key);
  const after = readMaintenanceCursor(previous, sequence);
  const end = after + Math.min(limit, sequence - after);
  const committed = await readCommittedRange(view.getMany, { after, end, scope });
  const events = await filterDeliverableEvents(view, committed, sequence);
  const { outbox, compacted, removed, nextRetainedDeliveryAt } = admit(() =>
    compactAuthorityEventOutbox(events, options),
  );
  const retained = new Set(outbox);
  for (const event of events)
    if (!retained.has(event))
      view.set(PARTITION_OUTBOX_DELIVERY_COMPACTIONS, event.eventId, true, null);
  const hasMore = end < sequence;
  view.set("metadata", key, { cursor: hasMore ? end : 0 }, previous);
  return { compacted, removed, scanned: end - after, hasMore, nextRetainedDeliveryAt };
}

export async function preparePartitionOutbox({ view, mutations, changes, scope, snapshot }) {
  const {
    deliveries = [],
    outboxCursors = [],
    artifactEvents: authorityEvents = [],
    outboxMaintenance,
  } = changes;
  if (!deliveries.length && !outboxCursors.length && !authorityEvents.length && !outboxMaintenance)
    return null;
  const limit = partitionOutboxPageLimit(snapshot);
  admit(() => requireAuthorityOutboxCursorAdvances(outboxCursors, limit));
  const staged = outboxMutationView(view, mutations);
  const pendingMessages = new Set(
    mutations.filter(({ collection }) => collection === "messages").map(({ key }) => key),
  );
  staged.readVisibility = outboxTurnVisibility(staged.read, (record, messageUid) =>
    checkPartitionMessageStorage(record, {
      snapshot,
      scope,
      messageUid,
      generation: view.generation + (pendingMessages.has(messageUid) ? 1 : 0),
    }),
  );
  const result = {};
  if (authorityEvents.length) {
    const plan = createPartitionIndexMutations(view, mutations);
    result.eventIds = await admitAuthorityEvents(staged, authorityEvents, scope, {
      thinking: bindPartitionThinkingIndex(plan),
      artifacts: bindArtifactIndex(plan),
    });
    await plan.apply();
  }
  const sequence = await readOutboxTail(staged.get);
  if (deliveries.length)
    result.deliveries = await prepareDeliveries(staged, deliveries, { scope, sequence, limit });
  if (outboxCursors.length)
    result.outboxCursors = await prepareCursors(staged, outboxCursors, { scope, sequence });
  if (outboxMaintenance)
    result.outboxMaintenance = await prepareMaintenance(staged, outboxMaintenance, {
      scope,
      sequence,
      limit,
    });
  return result;
}

export async function preparePartitionOutboxRetirement({
  view,
  mutations,
  snapshot,
  turnScopeIds,
}) {
  const staged = outboxMutationView(view, mutations);
  const sequence = await readOutboxTail(staged.get);
  const { pageRecords } = snapshot.limits;
  for (let start = 0; start < turnScopeIds.length; start += pageRecords) {
    await prepareTurnRemovalPage(staged, turnScopeIds.slice(start, start + pageRecords), sequence);
  }
  const plan = createPartitionIndexMutations(view, mutations);
  const artifacts = bindArtifactIndex(plan);
  const thinking = bindPartitionThinkingIndex(plan);
  for (const turnScopeId of turnScopeIds) {
    await artifacts.retire(turnScopeId);
    await thinking.members(turnScopeId).retireThrough(sequence);
  }
  await plan.apply();
}

function outboxReadView(read, scope, snapshot) {
  const getMany = async (collection, keys) =>
    new Map(
      [...(await read({ collection, keys }))].map(([key, mutation]) => [
        key,
        mutation?.value ?? null,
      ]),
    );
  const get = async (collection, key) => (await getMany(collection, [key])).get(key);
  const readVisibility = outboxTurnVisibility(read, (record, messageUid) =>
    checkPartitionMessageStorage(record, {
      snapshot,
      scope,
      messageUid,
      generation: snapshot.sequence,
    }),
  );
  return { get, getMany, readVisibility, read };
}

async function readVisibleOutboxEvent(view, snapshot, event) {
  const sequence = await requireCommittedEventPosition(view.get, event);
  if (!(await filterDeliverableEvents(view, [event], sequence)).length) return null;
  partitionCollectionResultBytes(event, snapshot.limits.pageBytes);
  return event;
}

export async function readPartitionOutboxEvent(read, scope, snapshot, eventId) {
  const view = outboxReadView(read, scope, snapshot);
  const stored = await view.get("events", eventId);
  if (stored === null) return null;
  return readVisibleOutboxEvent(view, snapshot, eventRecord(stored, eventId, scope));
}

export async function readPartitionTaskCalls(read, scope, snapshot, tasks) {
  const view = outboxReadView(read, scope, snapshot);
  const tail = await readOutboxTail(view.get);
  return collectTaskCalls(tasks, {
    limit: partitionOutboxPageLimit(snapshot),
    async readRanges(ids) {
      const ranges = await view.getMany("turnOutbox", ids);
      for (const [id, stored] of ranges) {
        if (stored !== null) ranges.set(id, turnRange(stored, id, tail));
      }
      return ranges;
    },
    readPage: (after, end) => readCommittedRange(view.getMany, { after, end, scope }),
    visible: (starts) => filterDeliverableEvents(view, starts, tail),
  });
}

function projectIndexedThinkingEvent(thinking, envelope, { ordinal, refs, includeToolDetails }) {
  if (envelope.payload.eventType === MESSAGE_EVENT_TYPE.USER_INTERJECTION) {
    thinking.interjection = envelope.payload.contentFact;
    return;
  }
  const hasToolEvent = refs.some(({ key }) => key === PARTITION_THINKING_TOOL_EVENT_KEY);
  const hasTaskCheck = refs.some(({ key }) => key === PARTITION_THINKING_TASK_CHECK_KEY);
  if (!hasToolEvent && !hasTaskCheck) {
    thinking.activityTimeline.push(
      projectCanonicalActivityTimelineEvent(envelope, { authorityPosition: ordinal }),
    );
    return;
  }
  const projected = projectAuthorityOutboxEnvelope(envelope, ordinal);
  if (hasToolEvent) {
    const event = projectThinkingToolEvent(projected);
    thinking.toolEvents.push(includeToolDetails ? event : compactThinkingToolEvent(event));
  }
  if (hasTaskCheck) thinking.latestTaskCheck = projectLatestTaskCheck(projected);
}

export async function readPartitionLatestThinking(
  readPage,
  scope,
  snapshot,
  { turnScopeId, includeToolDetails = false, detailPage },
) {
  const thinking = { activityTimeline: [], interjection: null, toolEvents: [] };
  const { range, references, tail, thinkingDetailCount } = await readPage(async (read) => {
    const view = outboxReadView(read, scope, snapshot);
    const stored = await view.get("turnOutbox", turnScopeId);
    const index = await view.get("metadata", partitionThinkingIndexKey(turnScopeId));
    if ((stored === null) !== (index === null))
      corrupt("Thinking event reference index disagrees with turn range");
    const tail = stored === null ? null : await readOutboxTail(view.get);
    return {
      tail,
      thinkingDetailCount: await partitionThinkingMembers(view.get, turnScopeId).count(),
      range: stored === null ? null : turnRange(stored, turnScopeId, tail),
      references: index === null ? [] : requirePartitionThinkingReferences(index),
    };
  });
  if (
    references.some(({ ordinal }) => ordinal <= range.removedThrough || ordinal > range.lastOrdinal)
  )
    corrupt("Thinking reference is outside the visible turn range");
  const byOrdinal = Map.groupBy(references, (reference) => reference.ordinal);
  for (const ordinal of [...byOrdinal.keys()].sort((left, right) => left - right)) {
    const refs = byOrdinal.get(ordinal);
    const { eventId } = refs[0];
    const envelope = await readPage(async (read) => {
      const view = outboxReadView(read, scope, snapshot);
      const event = committedEvent(await view.get("events", eventId), eventId, scope, ordinal);
      assertCommittedEventPosition(
        event,
        tail,
        await view.get("eventOrder", authorityOutboxPositionKey(ordinal)),
      );
      const selectors = partitionThinkingEventSelectors(event.envelope);
      if (
        event.envelope.identity.turnScopeId !== turnScopeId ||
        refs.some((ref) => ref.eventId !== eventId || !selectors.includes(ref.key))
      )
        corrupt("Thinking reference disagrees with authority event");
      const isActivityPreview = detailPage && event.envelope.payload.activityId;
      if (isActivityPreview) {
        if (detailPage.nextCursor !== null) return null;
        const member = thinkingDetailEventMember(event.envelope);
        if (
          member !== null &&
          (await partitionThinkingMembers(view.get, turnScopeId).hasReferences(member))
        )
          return null;
      }
      return event.envelope;
    });
    if (envelope === null) continue;
    projectIndexedThinkingEvent(thinking, envelope, { ordinal, refs, includeToolDetails });
  }
  return { ...thinking, thinkingDetailCount, thinkingDetailGeneration: snapshot.sequence };
}

async function readIndexedArtifactEvent(view, { scope, snapshot, id, membership }) {
  if (membership !== true) corrupt("Invalid partition session artifact index entry");
  const event = eventRecord(await view.get("events", id), id, scope);
  if (!getEventFamily(event.envelope.protocol.family).sessionArtifact)
    corrupt("Partition session artifact index references a non-artifact event");
  const tail = await requireCommittedEventPosition(view.get, event);
  if (await isPartitionArtifactRetired(view.read, event, tail)) return null;
  partitionCollectionResultBytes(event, snapshot.limits.pageBytes);
  return event;
}

export function readPartitionSessionArtifactEventWindow(read, scope, snapshot, { ids, offset }) {
  const view = outboxReadView(read, scope, snapshot);
  const length = Math.min(snapshot.limits.pageRecords, ids.length - offset);
  return read.readWindow(length, async (index) => {
    const id = ids[offset + index];
    const membership = await view.get(PARTITION_SESSION_ARTIFACT_EVENTS, id);
    return readIndexedArtifactEvent(view, { scope, snapshot, id, membership });
  });
}

async function readVisibleArtifactCandidates(view, { scope, after, limit }) {
  const directory = sessionArtifactOrdinalDirectory(view, null);
  const ordinals = [];
  let hasMore = false;
  for await (const ordinal of directory.ordinals({ after: after ?? 0 })) {
    if (ordinals.length === limit) {
      hasMore = true;
      break;
    }
    ordinals.push(ordinal);
  }
  if (!ordinals.length) return { records: [], hasMore };
  const positions = ordinals.map(authorityOutboxPositionKey);
  const order = await view.getMany("eventOrder", positions);
  const ids = positions.map((key) => requireCommittedEventId(order.get(key)));
  const stored = await view.getMany("events", ids);
  const records = ids.map((id, index) => {
    const event = committedEvent(stored.get(id), id, scope, ordinals[index]);
    if (!getEventFamily(event.envelope.protocol.family).sessionArtifact)
      corrupt("Visible artifact index references a non-artifact event");
    return event;
  });
  return { records, hasMore };
}

export function readPartitionArtifactUpgradeTail(read, scope, snapshot) {
  return readOutboxTail(outboxReadView(read, scope, snapshot).get);
}

export async function readPartitionArtifactUpgradeWindow(read, { scope, snapshot, after, limit }) {
  const view = outboxReadView(read, scope, snapshot);
  const records = await readCommittedRange(view.getMany, { after, end: after + limit, scope });
  const visible = [];
  for (const event of records) {
    const { envelope } = event;
    if (!getEventFamily(envelope.protocol.family).sessionArtifact) continue;
    const key =
      envelope.protocol.family === SESSION_FILE_ARTIFACT_FAMILY
        ? sessionFileArtifactKey(envelope.payload.attachment)
        : pluginArtifactKey(envelope.payload);
    const entry = await readPartitionArtifactDirectoryEntry(read, key, scope);
    if (entry !== null && entry.event.eventId === event.eventId) visible.push(event);
  }
  return visible;
}

export async function readPartitionArtifactPageAnchor(read, scope, snapshot, ordinal) {
  const [event] = await readCommittedRange(outboxReadView(read, scope, snapshot).getMany, {
    after: ordinal - 1,
    end: ordinal,
    scope,
  });
  return event;
}

export async function readPartitionSessionArtifactPage({
  read,
  scope,
  snapshot,
  selection,
  measurePage = messageReadJsonBytes,
  readFileMetadata,
}) {
  const { page, position, budget } = createSessionArtifactDirectoryPage(scope, selection);
  const emptyPage = { ...page, events: [] };
  const emptyBytes = messageReadJsonBytes(emptyPage);
  budget.consume("bytes", measurePage(emptyPage) - emptyBytes);
  const limit = Math.min(selection.limit, snapshot.limits.pageRecords);
  const exact = Object.hasOwn(selection, "artifactKey");
  const entry = exact
    ? await readPartitionArtifactDirectoryEntry(read, selection.artifactKey, scope)
    : null;
  const { records, hasMore } = exact
    ? { records: entry === null ? [] : [entry.event], hasMore: false }
    : await readVisibleArtifactCandidates(outboxReadView(read, scope, snapshot), {
        scope,
        after: position.after,
        limit,
      });
  const candidates = records.map(({ ordinal, envelope }) => ({
    ordinal,
    envelope: projectAuthorityOutboxEnvelope(envelope, ordinal),
  }));
  const files = candidates.filter(
    ({ envelope }) => envelope.protocol.family === SESSION_FILE_ARTIFACT_FAMILY,
  );
  if (files.length) {
    const metadata = await readFileMetadata(
      files.map(({ envelope }) => envelope.payload.attachment),
    );
    for (const [index, event] of files.entries()) event.file = metadata[index];
  }
  let eventBytes = 0;
  for (const [index, event] of candidates.entries()) {
    const nextCursor =
      hasMore || index + 1 < candidates.length ? { ...position, after: event.ordinal } : null;
    eventBytes += messageReadJsonBytes(event) + (index === 0 ? 0 : 1);
    const bytes = measurePage({ ...emptyPage, nextCursor }) + eventBytes;
    if (index === 0) budget.consume("bytes", bytes - emptyBytes);
    if (bytes > selection.maxBytes) break;
    page.events.push(event);
    page.nextCursor = nextCursor;
  }
  return page;
}

function partitionOutboxPageLimit(snapshot) {
  return Math.min(AUTHORITY_OUTBOX_PAGE_LIMIT, snapshot.limits.pageRecords);
}

async function projectOutboxThinkingCounts(view, events, generation) {
  const turns = new Map();
  return Promise.all(
    events.map(async (event) => {
      if (event.envelope.protocol.family !== "message.timeline") return event;
      const { turnScopeId } = event.envelope.identity;
      if (!turns.has(turnScopeId))
        turns.set(turnScopeId, partitionThinkingMembers(view.get, turnScopeId).count());
      return {
        ...event,
        thinkingDetails: {
          thinkingDetailCount: await turns.get(turnScopeId),
          thinkingDetailGeneration: generation,
        },
      };
    }),
  );
}

export async function readPartitionOutboxPage(
  read,
  scope,
  snapshot,
  { consumerId, after, limit, includeThinkingCounts },
) {
  requireAuthorityOutboxConsumer(consumerId);
  if (limit === undefined) limit = partitionOutboxPageLimit(snapshot);
  requirePartitionCollectionPageLimit(snapshot, limit);
  const view = outboxReadView(read, scope, snapshot);
  const sequence = await readOutboxTail(view.get);
  if (after === undefined)
    after =
      consumerCursor(await view.get("outboxConsumers", consumerId), consumerId, sequence) ?? 0;
  const { cursor } = authorityOutboxCommittedPageWindow({ after, limit, tail: sequence });
  const records = await readRange(view, { after, end: cursor, scope, sequence });
  const events = records.flatMap((record) =>
    authorityEventConsumerDelivery(record, consumerId).deliveredAt ? [] : [record],
  );
  const page = {
    generation: snapshot.sequence,
    events: includeThinkingCounts
      ? await projectOutboxThinkingCounts(view, events, snapshot.sequence)
      : events,
    after,
    cursor,
    hasMore: cursor < sequence,
  };
  partitionCollectionResultBytes(page, snapshot.limits.pageBytes);
  return page;
}
