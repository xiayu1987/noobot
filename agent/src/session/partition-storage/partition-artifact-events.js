/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { validateProtocolEvent } from "@noobot/event-protocol";
import { PARTITION_SESSION_ARTIFACT_EVENTS } from "@noobot/session-protocol/partition-collections";
import { indexPartitionThinkingEvent } from "./partition-thinking-index.js";
import {
  assertAuthorityEventSequenceAdvance,
  assertNewAuthorityEventScope,
  assertUncommittedAuthorityEvent,
  appendAuthorityOutboxTurnRange,
  authorityOutboxPositionKey,
  authorityOutboxSequenceKey,
  encodeStoredAuthorityOutboxEvent,
  normalizeAuthorityEventOutbox,
  requireAuthorityOutboxTurnRange,
} from "@noobot/event-protocol/outbox";
import {
  PLUGIN_ARTIFACT_FAMILY,
  artifactRetirementKey,
  isCommittedArtifactRetired,
  pluginArtifactKey,
  reducePluginArtifact,
  requirePluginArtifactProjection,
  requirePluginArtifactAuthority,
} from "@noobot/event-protocol/plugin-artifact-event";
import {
  SESSION_FILE_ARTIFACT_FAMILY,
  sessionFileArtifactKey,
  sessionFileArtifactTurnHidden,
} from "@noobot/event-protocol/session-file-artifact-event";
import { SESSION_ARTIFACT_DIRECTORY_COLLECTION } from "@noobot/session-protocol/session-artifact-events";
import { sessionPageCursorConflict } from "@noobot/session-protocol/message-read-budget";
import { isCanonicalText } from "@noobot/shared/value";
import { applySessionMetadataCommit, decideAggregateConcurrency } from "@noobot/session-protocol";
import {
  PARTITION_LIFECYCLE_HEADER,
  requirePartitionOutboxTail,
} from "@noobot/session-protocol/partition-transaction";
import { partitionJournalError } from "@noobot/session-protocol/partition-journal";
import {
  partitionAuthorityEventRecord,
  requireCommittedEventPosition,
} from "./partition-event-visibility.js";
import { requirePartitionEventSequenceFloor } from "@noobot/session-protocol/partition-session-state";

function corrupt(message, cause) {
  throw Object.assign(partitionJournalError("SESSION_STORAGE_CORRUPT", message), { cause });
}

function requireArtifact(current, identity) {
  try {
    return requirePluginArtifactProjection(current, identity);
  } catch (cause) {
    corrupt("Invalid partition plugin artifact projection", cause);
  }
}

async function requireArtifactRetirement(readRetirement, event, tail) {
  try {
    return await isCommittedArtifactRetired(readRetirement, event, tail);
  } catch (cause) {
    if (!(cause instanceof TypeError)) throw cause;
    corrupt("Invalid partition artifact retirement", cause);
  }
}

export function isPartitionArtifactRetired(read, event, tail) {
  return requireArtifactRetirement(
    async (key) => {
      const entry = (await read({ collection: "metadata", keys: [key] })).get(key);
      return entry === null ? null : entry.value;
    },
    event,
    tail,
  );
}

export async function assertPartitionArtifactPageVisible(read, events) {
  const { collection, key } = PARTITION_LIFECYCLE_HEADER;
  const header = (await read({ collection, keys: [key] })).get(key);
  const tail = requirePartitionOutboxTail(header?.value);
  const keys = [
    ...new Set(events.map(({ envelope }) => artifactRetirementKey(envelope.identity.turnScopeId))),
  ];
  const entries = await read({ collection: "metadata", keys });
  const readRetirement = (key) => {
    const entry = entries.get(key);
    return entry === null ? null : entry.value;
  };
  for (const event of events) {
    if (await requireArtifactRetirement(readRetirement, event, tail))
      throw sessionPageCursorConflict("Artifact page contains a retired turn");
  }
}

export async function readPartitionPluginArtifact(read, identity, { scope }) {
  const key = pluginArtifactKey(identity);
  const entry = await readPartitionArtifactDirectoryEntry(read, key, scope);
  return entry === null ? null : entry.current;
}

export async function readPartitionArtifactDirectoryEntry(read, key, scope) {
  const record = (
    await read({ collection: SESSION_ARTIFACT_DIRECTORY_COLLECTION, keys: [key] })
  ).get(key);
  if (record === null) return null;
  const current = record.value;
  const eventId = current?.eventId;
  if (!isCanonicalText(eventId)) corrupt("Missing partition artifact event identity");
  const stored = (await read({ collection: "events", keys: [eventId] })).get(eventId);
  const event = partitionAuthorityEventRecord(stored?.value, eventId, scope);
  requireDirectoryAuthority(key, current, event.envelope);
  const tail = await requireCommittedEventPosition(async (collection, key) => {
    const entry = (await read({ collection, keys: [key] })).get(key);
    return entry === null ? null : entry.value;
  }, event);
  return (await isPartitionArtifactRetired(read, event, tail)) ? null : { current, event };
}

async function advanceAggregate(staged, envelope) {
  const metadata = await staged.get("metadata", "session");
  if (metadata === null) corrupt("Missing partition session metadata");
  const concurrency = decideAggregateConcurrency({
    expectedAggregateVersion: null,
    aggregateVersion: metadata.aggregateVersion,
  });
  if (
    !concurrency.allowed ||
    envelope.ordering.aggregateVersion !== concurrency.nextAggregateVersion
  )
    throw new TypeError("Authority event aggregate version mismatch");
  staged.set(
    "metadata",
    "session",
    applySessionMetadataCommit(metadata, {
      aggregateVersion: concurrency.nextAggregateVersion,
      committedAt: metadata.updatedAt,
    }),
    (await staged.entries("metadata", ["session"])).get("session"),
  );
}

function matchesDirectoryAuthority(key, current, envelope) {
  if (envelope.protocol.family === SESSION_FILE_ARTIFACT_FAMILY)
    return (
      Object.keys(current).length === 1 &&
      sessionFileArtifactKey(envelope.payload.attachment) === key
    );
  if (envelope.protocol.family !== PLUGIN_ARTIFACT_FAMILY) return false;
  requirePluginArtifactAuthority(requireArtifact(current), envelope);
  return pluginArtifactKey(current) === key;
}

function requireDirectoryAuthority(key, current, envelope) {
  try {
    if (!matchesDirectoryAuthority(key, current, envelope))
      throw new TypeError("Partition artifact directory key mismatch");
  } catch (cause) {
    if (!(cause instanceof TypeError)) throw cause;
    corrupt("Invalid partition artifact authority", cause);
  }
}

async function projectArtifact(staged, envelope, scope) {
  const collection = SESSION_ARTIFACT_DIRECTORY_COLLECTION;
  if (envelope.protocol.family === SESSION_FILE_ARTIFACT_FAMILY) {
    const key = sessionFileArtifactKey(envelope.payload.attachment);
    if ((await staged.entries(collection, [key])).get(key) !== null)
      throw new TypeError("File artifact already published");
    staged.set(collection, key, { eventId: envelope.identity.eventId }, null);
    return null;
  }
  if (envelope.protocol.family !== PLUGIN_ARTIFACT_FAMILY)
    throw new TypeError("Missing projection for session artifact family");
  const key = pluginArtifactKey(envelope.payload);
  const previous = (await staged.entries(collection, [key])).get(key);
  const current = await readPartitionArtifactDirectoryEntry(staged.read, key, scope);
  const reduced = reducePluginArtifact(current === null ? null : current.current, envelope);
  if (!reduced.applied) throw new TypeError(`Plugin artifact rejected: ${reduced.reason}`);
  staged.set(collection, key, reduced.artifact, previous);
  return current === null ? null : current.event;
}

async function requireVisibleAuthorityTurn(staged, { identity, protocol }) {
  const { turnScopeId } = identity;
  const visibility = await staged.readVisibility([turnScopeId]);
  if (visibility.get(turnScopeId)) return;
  if (protocol.family === SESSION_FILE_ARTIFACT_FAMILY)
    throw sessionFileArtifactTurnHidden("File artifact requires a visible turn");
  throw new TypeError("Authority event requires a visible turn");
}

async function stageArtifactProjection(staged, scope, index, { envelope, eventId, ordinal }) {
  await advanceAggregate(staged, envelope);
  const replaced = await projectArtifact(staged, envelope, scope);
  if (replaced !== null) await index.update(replaced.envelope, replaced.ordinal, false);
  await index.update(envelope, ordinal, true);
  staged.set(PARTITION_SESSION_ARTIFACT_EVENTS, eventId, true, null);
}

export async function preparePartitionAuthorityEvents(staged, sources, scope, indexes) {
  const eventIds = [];
  for (const source of sources) {
    const [record] = normalizeAuthorityEventOutbox([source]);
    assertNewAuthorityEventScope(record, scope);
    const { envelope, eventId } = record;
    const validation = validateProtocolEvent(envelope);
    if (!validation.valid)
      throw new TypeError(`Invalid authority event: ${validation.errors.join(",")}`);
    const isArtifact = validation.descriptor.sessionArtifact === true;
    await requireVisibleAuthorityTurn(staged, envelope);
    assertUncommittedAuthorityEvent(await staged.get("events", eventId));
    const key = authorityOutboxSequenceKey(envelope.ordering.domain, envelope.ordering.scopeId);
    const previousSequence = (await staged.entries("eventSequences", [key])).get(key);
    const floor =
      previousSequence === null || previousSequence.mutation.remove
        ? 0
        : requirePartitionEventSequenceFloor(previousSequence.mutation.value);
    assertAuthorityEventSequenceAdvance(envelope, floor);
    const { collection, key: headerKey } = PARTITION_LIFECYCLE_HEADER;
    const previousHeader = (await staged.entries(collection, [headerKey])).get(headerKey);
    const header = await staged.get(collection, headerKey);
    const tail = requirePartitionOutboxTail(header);
    const ordinal = tail + 1;
    authorityOutboxPositionKey(ordinal);
    const turnScopeId = envelope.identity.turnScopeId;
    if (isArtifact)
      await stageArtifactProjection(staged, scope, indexes.artifacts, {
        envelope,
        eventId,
        ordinal,
      });
    const previousRange = (await staged.entries("turnOutbox", [turnScopeId])).get(turnScopeId);
    const range = await staged.get("turnOutbox", turnScopeId);
    if (range !== null) requireAuthorityOutboxTurnRange(range, turnScopeId, tail);
    else if ((await staged.get("turns", turnScopeId)) === null)
      await indexes.thinking.members(turnScopeId).initialize();
    staged.set(
      "turnOutbox",
      turnScopeId,
      appendAuthorityOutboxTurnRange(range, turnScopeId, ordinal),
      previousRange,
    );
    staged.set(collection, headerKey, { ...header, outboxTail: ordinal }, previousHeader);
    staged.set("events", eventId, encodeStoredAuthorityOutboxEvent({ ...record, ordinal }), null);
    staged.set("eventOrder", authorityOutboxPositionKey(ordinal), eventId, null);
    await indexPartitionThinkingEvent(
      indexes.thinking,
      { envelope, eventId, ordinal },
      range === null,
      range?.removedThrough ?? 0,
    );
    staged.set(
      "eventSequences",
      key,
      envelope.ordering.sequence,
      (await staged.entries("eventSequences", [key])).get(key),
    );
    eventIds.push(eventId);
  }
  return eventIds;
}
