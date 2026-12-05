/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { attachmentIdentityKey, projectAttachmentIdentity } from "@noobot/attachment-protocol";
import { createLocator, locatorKey } from "@noobot/shared/locator";
import {
  encodeSessionDisplayOrderKey,
  sessionDisplayIdentityKey,
  updateSessionDisplayResourceIndex,
  seekSessionDisplayResource,
  iterateSessionDisplayResources,
  sessionDisplayArtifactResultKey,
  requireSessionDisplayResourceRequest,
  requireSessionDisplayResourceResponse,
  sessionDisplayResourceCursorScope,
} from "@noobot/session-protocol/session-reader";
import { messageReadJsonBytes } from "@noobot/session-protocol/message-read-budget";
import {
  PartitionAdmissionRejection,
  partitionJournalError,
} from "@noobot/session-protocol/partition-journal";
import { PARTITION_MESSAGE_COLLECTIONS } from "@noobot/session-protocol/partition-session-messages";
import { checkMessage, readTurnPosition } from "./partition-message-reader.js";
import {
  readIndexedDisplayArtifact,
  readIndexedTurnArtifacts,
} from "./partition-display-artifacts.js";

function attachmentKeys(message) {
  const identities = (message.attachments ?? []).map(projectAttachmentIdentity);
  const envelopes = (message.transferEnvelopes ?? []).filter(
    (envelope) => envelope.payload.mode === "attachment",
  );
  for (const envelope of envelopes)
    identities.push(...envelope.payload.attachments.map((reference) => reference.identity));
  return identities.map((identity) => `attachment:${attachmentIdentityKey(identity)}`);
}

function addLocatorKeys(keys, locator) {
  keys.add(`locator:${locatorKey(locator)}`);
  if (locator.view === "mount") {
    const absolute = createLocator({ view: "host", path: `${locator.mount}/${locator.path}` });
    keys.add(`locator:${locatorKey(absolute)}`);
  }
}

export function displayResourceKeys(message) {
  const keys = new Set(attachmentKeys(message));
  for (const reference of message.mutationRefs ?? []) {
    addLocatorKeys(keys, reference.locator);
    keys.add(`mutation:${reference.mutationId}`);
  }
  for (const reference of message.resourceRefs ?? []) {
    if (reference.origin !== undefined) addLocatorKeys(keys, reference.origin);
  }
  return keys;
}

const metadataStore = (plan) => ({
  get: (key) => plan.get("metadata", key),
  set: (key, value) => plan.set("metadata", key, value),
  remove: (key) => plan.remove("metadata", key),
});

function collectResourceTransitions(entries, sources, present) {
  for (const { order, record } of sources) {
    const reference = {
      messageUid: record.message.messageUid,
      sessionOrdinal: record.sessionOrdinal,
      position: encodeSessionDisplayOrderKey(order),
    };
    const selections = [...displayResourceKeys(record.message)].map((resource) => ({
      resource,
      order,
    }));
    for (const mutation of record.message.mutationRefs ?? [])
      selections.push({
        resource: `revision:${mutation.mutationId}`,
        order: [0, mutation.revision, 0],
      });
    for (const { resource, order: indexOrder } of selections) {
      const id = JSON.stringify([resource, indexOrder, reference]);
      const entry = entries.get(id) ?? {
        resource,
        order: indexOrder,
        reference,
        before: false,
        after: false,
      };
      entry[present ? "after" : "before"] = true;
      entries.set(id, entry);
    }
  }
}

export async function stageDisplayResourceSources(plan, before, after) {
  const entries = new Map();
  collectResourceTransitions(entries, before, false);
  collectResourceTransitions(entries, after, true);
  const changes = [...entries.values()].filter((entry) => entry.before !== entry.after);
  for (const [resource, edits] of Map.groupBy(changes, (entry) => entry.resource))
    await updateSessionDisplayResourceIndex(metadataStore(plan), resource, edits);
}

async function readRowResourceSources(rows, read, identities) {
  const references = [];
  for (const { order, row } of rows) {
    identities.set(sessionDisplayIdentityKey(row), null);
    if (row.turnPlaceholder === true) continue;
    const stored = (
      await read({ collection: PARTITION_MESSAGE_COLLECTIONS.messages, keys: [row.messageUid] })
    ).get(row.messageUid)?.value;
    if (stored?.sessionOrdinal !== row.sessionOrdinal)
      throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Missing display resource authority");
    references.push({ order, record: stored });
  }
  return references;
}

export async function stageDisplayRowResources(plan, before, after) {
  const identities = new Map();
  const previous = new Map(
    before.map(({ order, row }) => [
      sessionDisplayIdentityKey(row),
      {
        position: encodeSessionDisplayOrderKey(order),
        turnScopeId: row.turnScopeId,
      },
    ]),
  );
  const sources = [];
  for (const [rows, read] of [
    [before, plan.readOriginal],
    [after, plan.readStaged],
  ]) {
    sources.push(await readRowResourceSources(rows, read, identities));
  }
  for (const { order, row } of after)
    identities.set(sessionDisplayIdentityKey(row), {
      position: encodeSessionDisplayOrderKey(order),
      turnScopeId: row.turnScopeId,
    });
  for (const [key, value] of identities) {
    const stored = await plan.get("metadata", key);
    const prior = previous.get(key);
    if (
      prior !== undefined &&
      (stored?.position !== prior.position || stored?.turnScopeId !== prior.turnScopeId)
    )
      throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Display identity position mismatch");
    if (prior === undefined && stored !== null)
      throw new PartitionAdmissionRejection(
        "SESSION_TURN_IDENTITY_CONFLICT",
        "Display identity already belongs to a published message",
      );
    if (
      value !== null &&
      stored?.position === value.position &&
      stored?.turnScopeId === value.turnScopeId
    )
      continue;
    if (value === null) plan.remove("metadata", key);
    else plan.set("metadata", key, value);
  }
  await stageDisplayResourceSources(plan, ...sources);
}

export async function readArtifactResourceRecord(view, ordinal) {
  if (ordinal === null) return null;
  const { read, identity, state, changed } = view;
  if (state.membership === null)
    throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Resource source has no owning turn");
  return (
    changed.get(ordinal) ??
    (await readTurnPosition(
      read,
      {
        ...identity,
        dialogProcessId: state.membership.dialogProcessId,
      },
      ordinal,
    ))
  );
}

async function artifactResourceSources(view, order) {
  if (order === null) return [];
  const sources = [];
  for await (const first of view.directory("artifact-order").ordinals({ after: 0 })) {
    const key = sessionDisplayArtifactResultKey(view.identity.turnScopeId, first);
    const ordinal = (await view.read({ collection: "metadata", keys: [key] })).get(key)?.value;
    if (!Number.isSafeInteger(ordinal) || ordinal < 1)
      throw partitionJournalError(
        "SESSION_STORAGE_CORRUPT",
        "Missing indexed artifact resource source",
      );
    sources.push({ order, record: await readArtifactResourceRecord(view, ordinal) });
  }
  return sources;
}

export async function stageArtifactResourceChanges(
  plan,
  { previous, next, beforeOrder, afterOrder, changes },
) {
  if (JSON.stringify(beforeOrder) !== JSON.stringify(afterOrder)) {
    const before = await artifactResourceSources(previous, beforeOrder);
    const after = await artifactResourceSources(next, afterOrder);
    await stageDisplayResourceSources(plan, before, after);
    return;
  }
  if (beforeOrder === null) return;
  await stageDisplayResourceSources(
    plan,
    changes.flatMap(({ before }) =>
      before === null ? [] : [{ order: beforeOrder, record: before }],
    ),
    changes.flatMap(({ after }) => (after === null ? [] : [{ order: afterOrder, record: after }])),
  );
}

async function readTurnArtifactSelection(read, { snapshot, scope }, { turnScopeId, id }) {
  const selection = await readIndexedTurnArtifacts(read, { snapshot, scope, turnScopeId });
  const owner = selection.summary.ownerPresentationMessageId;
  if (owner !== null && owner !== id)
    throw partitionJournalError(
      "SESSION_STORAGE_CORRUPT",
      "Artifact owner is not the selected presentation",
    );
  return selection;
}

async function* turnArtifactResources({ summary, order, source, turn }, position, cursor) {
  if (summary.status !== "assigned") return;
  let count = 0;
  for await (const first of order.ordinals({ after: cursor?.sourceAfter ?? 0 })) {
    count += 1;
    yield {
      load: () => readIndexedDisplayArtifact(source, turn, first),
      position,
      cursor: { orderOffset: 0, sourceAfter: first },
    };
  }
  if (count === 0 || (cursor === null && count !== summary.toolArtifactCount))
    throw partitionJournalError(
      "SESSION_STORAGE_CORRUPT",
      "Artifact order and published count disagree",
    );
}

export async function readPartitionDisplayResources(read, { snapshot, scope }, request) {
  requireSessionDisplayResourceRequest(request);
  const store = {
    get: async (key) =>
      (await read({ collection: "metadata", keys: [key] })).get(key)?.value ?? null,
  };
  const { message, resource } = request;
  const identity = sessionDisplayIdentityKey({
    role: message.role,
    messageUid: message.role === "user" ? message.id : undefined,
    presentationMessageId: message.role === "assistant" ? message.id : undefined,
  });
  const owner = await store.get(identity);
  if (owner === null || owner.turnScopeId !== message.turnScopeId)
    throw partitionJournalError(
      "SESSION_MESSAGE_IDENTITY_CONFLICT",
      "Message is not published in this display snapshot",
    );
  const page = {
    generation: snapshot.sequence,
    position: owner.position,
    records: [],
    nextCursor: null,
  };
  const loadRecord = async (reference) => {
    const entry = (
      await read({
        collection: PARTITION_MESSAGE_COLLECTIONS.messages,
        keys: [reference.messageUid],
      })
    ).get(reference.messageUid);
    const record = checkMessage(entry?.value, {
      snapshot,
      scope,
      generation: snapshot.sequence,
      messageUid: reference.messageUid,
      indexed: true,
    });
    if (record.sessionOrdinal !== reference.sessionOrdinal)
      throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Resource source position mismatch");
    return record;
  };
  const append = (record, position, cursor) => {
    const source = record.message;
    const projected = {
      position,
      sessionOrdinal: record.sessionOrdinal,
      messageUid: source.messageUid,
      sessionId: scope.sessionId,
      turnScopeId: source.turnScopeId,
      toolName: source.type === "tool_result" ? source.toolName : null,
      attachments: source.attachments ?? [],
      transferEnvelopes: source.transferEnvelopes ?? [],
      mutationRefs: source.mutationRefs ?? [],
      resourceRefs: source.resourceRefs ?? [],
    };
    const nextCursor =
      cursor === undefined
        ? null
        : {
            ...cursor,
            scope: sessionDisplayResourceCursorScope(request),
          };
    const candidate = { ...page, records: [...page.records, projected], nextCursor };
    if (messageReadJsonBytes(candidate) > request.maxBytes) {
      if (page.records.length === 0)
        throw partitionJournalError(
          "SESSION_QUERY_BUDGET",
          "Resource source exceeds response byte budget",
        );
      return false;
    }
    page.records.push(projected);
    page.nextCursor = nextCursor;
    return true;
  };
  if (resource.kind === "key" || resource.kind === "revision") {
    const key = resource.kind === "revision" ? `revision:${resource.mutationId}` : resource.key;
    const bound = resource.kind === "revision" || resource.latest ? null : owner.position;
    const reference = await seekSessionDisplayResource(store, key, bound);
    if (reference !== null) append(await loadRecord(reference), reference.position);
    return requireSessionDisplayResourceResponse(page, request);
  }
  const selection =
    resource.kind === "turn"
      ? await readTurnArtifactSelection(read, { snapshot, scope }, message)
      : null;
  if (selection !== null) page.summary = selection.summary;
  const sources =
    selection !== null
      ? turnArtifactResources(selection, owner.position, resource.cursor)
      : iterateSessionDisplayResources(store, resource.key, resource.cursor);
  for await (const reference of sources) {
    if (
      page.records.length === request.limit ||
      !append(
        resource.kind === "turn" ? await reference.load() : await loadRecord(reference),
        reference.position,
        reference.cursor,
      )
    )
      return requireSessionDisplayResourceResponse(page, request);
  }
  page.nextCursor = null;
  return requireSessionDisplayResourceResponse(page, request);
}
