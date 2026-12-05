/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createEventEnvelope, createEventId, validateProtocolEvent } from "@noobot/event-protocol";
import { decideAggregateConcurrency } from "@noobot/session-protocol";
import {
  PLUGIN_ARTIFACT_FAMILY,
  decidePluginArtifactCommit,
  createPluginArtifactCommitRejection,
} from "@noobot/event-protocol/plugin-artifact-event";
import {
  SESSION_FILE_ARTIFACT_FAMILY,
  sessionFileArtifactKey,
  sessionFileArtifactTurnHidden,
} from "@noobot/event-protocol/session-file-artifact-event";
import { prepareOutboxChanges } from "./authority-outbox.js";

async function getFilePublicationReceipt(reader, request) {
  const entry = await reader.readArtifactDirectoryEntry(
    sessionFileArtifactKey(request.payload.attachment),
  );
  if (entry === null)
    throw sessionFileArtifactTurnHidden("Previously published file artifact is no longer visible");
  const { envelope } = entry.event;
  if (
    envelope.identity.turnScopeId !== request.identity.turnScopeId ||
    envelope.producer.id !== request.producer.id
  )
    throw new TypeError("File artifact publication identity conflict");
  return { committed: true, deduplicated: true, envelope };
}

export async function planAuthorityEventCommit(service, reader, request, descriptor) {
  const { sessionId, family, identity, causality, ordering, producer, payload } = request;
  const eventPayload = { ...payload };
  const isPluginArtifact = family === PLUGIN_ARTIFACT_FAMILY;
  const isFileArtifact = family === SESSION_FILE_ARTIFACT_FAMILY;
  if (isPluginArtifact) {
    const decision = decidePluginArtifactCommit(await reader.readPluginArtifact(payload), payload);
    if (!decision.allowed) return () => createPluginArtifactCommitRejection(decision);
    eventPayload.revision = decision.revision;
  }
  const concurrency =
    descriptor.sessionArtifact === true
      ? decideAggregateConcurrency({
          expectedAggregateVersion: null,
          aggregateVersion: (await reader.readMetadata()).aggregateVersion,
        })
      : null;
  if (concurrency && !concurrency.allowed)
    throw new TypeError(`authority event commit rejected: ${concurrency.reason}`);
  const floor = (await reader.readEventSequence(ordering.domain, ordering.scopeId)) ?? 0;
  if (!Number.isSafeInteger(floor) || floor < 0 || !Number.isSafeInteger(floor + 1))
    throw new TypeError("Invalid authority event sequence floor");
  const occurredAt = service.now();
  const envelope = createEventEnvelope({
    family,
    schemaVersion: descriptor.schemaVersion,
    identity: { ...identity, eventId: createEventId(), sessionId },
    causality,
    ordering: {
      ...ordering,
      sequence: isFileArtifact ? 1 : floor + 1,
      ...(isPluginArtifact ? { revision: eventPayload.revision } : {}),
      ...(concurrency ? { aggregateVersion: concurrency.nextAggregateVersion } : {}),
    },
    producer,
    occurredAt,
    payload: eventPayload,
  });
  const validation = validateProtocolEvent(envelope);
  if (!validation.valid)
    throw new TypeError(`invalid committed authority event: ${validation.errors.join(",")}`);
  if (isFileArtifact && floor > 0) {
    const receipt = await getFilePublicationReceipt(reader, envelope);
    return () => receipt;
  }
  const prepared = await prepareOutboxChanges(service, reader, {
    artifactEvents: [
      { eventId: envelope.identity.eventId, envelope, committedAt: occurredAt, deliveries: {} },
    ],
  });
  return async (commit) => {
    const committed = await commit(prepared);
    const committedEnvelope = committed.result.events.find(
      (item) => item.identity.eventId === envelope.identity.eventId,
    );
    if (!committedEnvelope) throw new TypeError("Committed authority event is missing");
    return {
      committed: true,
      envelope: committedEnvelope,
      ...(concurrency ? { aggregateVersion: concurrency.nextAggregateVersion } : {}),
    };
  };
}
