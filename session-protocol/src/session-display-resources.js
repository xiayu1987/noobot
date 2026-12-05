/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isCanonicalText, isPlainObject } from "@noobot/shared/value";
import { exactObject } from "./partition-journal-fields.js";
import {
  requirePageBudget,
  messageReadJsonBytes,
  requireDisplayArtifactSummary,
} from "./message-read-budget.js";
import { requireSessionDisplaySnapshotCursor } from "./session-display-page.js";

export const sessionDisplayIdentityKey = ({ role, messageUid, presentationMessageId }) => {
  if (role !== "user" && role !== "assistant") throw new TypeError("Invalid display resource role");
  const id = role === "user" ? messageUid : presentationMessageId;
  if (!isCanonicalText(id))
    throw new TypeError("Display resource lookup requires a message identity");
  return `display:identity:${JSON.stringify([role, id])}`;
};

function requireResourceCursor(request) {
  const cursor = request.resource.cursor;
  if (cursor === null) return;
  exactObject(cursor, ["scope", "orderOffset", "sourceAfter"], "resource position");
  if (cursor.scope !== sessionDisplayResourceCursorScope(request))
    throw new TypeError("Resource cursor belongs to another retained selection");
  if (![cursor.orderOffset, cursor.sourceAfter].every((n) => Number.isSafeInteger(n) && n >= 0))
    throw new TypeError("Invalid turn resource position");
}

export function requireSessionDisplayResourceRequest(request) {
  exactObject(
    request,
    ["sessionId", "snapshotCursor", "message", "resource", "limit", "maxBytes"],
    "display resource request",
  );
  if (!isCanonicalText(request.sessionId)) throw new TypeError("Invalid resource session identity");
  requireSessionDisplaySnapshotCursor(request.snapshotCursor);
  requirePageBudget(request);
  const { message, resource } = request;
  exactObject(message, ["role", "id", "turnScopeId"], "display resource message");
  if (
    !["assistant", "user"].includes(message.role) ||
    !isCanonicalText(message.id) ||
    !isCanonicalText(message.turnScopeId)
  )
    throw new TypeError("Invalid display resource message identity");
  if (!isPlainObject(resource)) throw new TypeError("Invalid display resource selection");
  if (resource.kind === "turn" || resource.kind === "sources") {
    if (resource.kind === "turn" && message.role !== "assistant")
      throw new TypeError("Turn artifacts require an assistant presentation");
    exactObject(
      resource,
      resource.kind === "turn" ? ["kind", "cursor"] : ["kind", "key", "cursor"],
      "resource source selection",
    );
    if (resource.kind === "sources" && !isCanonicalText(resource.key))
      throw new TypeError("Resource source selection requires a key");
    requireResourceCursor(request);
  } else if (resource.kind === "key") {
    exactObject(resource, ["kind", "key"], "resource key selection");
    if (!isCanonicalText(resource.key) || request.limit < 2)
      throw new TypeError("Invalid resource key selection");
  } else if (resource.kind === "revision") {
    exactObject(resource, ["kind", "mutationId"], "resource revision selection");
    if (!isCanonicalText(resource.mutationId)) throw new TypeError("Invalid mutation identity");
  } else throw new TypeError("Unknown display resource selection");
  return request;
}

function requireTurnResourceOwnership({ summary, records }, { message }) {
  requireDisplayArtifactSummary(summary, records.length);
  const { status, ownerPresentationMessageId } = summary;
  if (
    (ownerPresentationMessageId !== null && ownerPresentationMessageId !== message.id) ||
    (status === "assigned" ? records.length === 0 : records.length !== 0)
  )
    throw new TypeError("Turn artifact records do not match their display ownership");
}

function requireBoundResourceSources({ nextCursor, records, boundMessageUid }) {
  if (
    nextCursor !== null ||
    records.length > (boundMessageUid === null ? 1 : 2) ||
    new Set(records.map((record) => record.messageUid)).size !== records.length ||
    (boundMessageUid !== null &&
      (!isCanonicalText(boundMessageUid) || records[0]?.messageUid !== boundMessageUid))
  )
    throw new TypeError("Invalid bound and latest resource sources");
}

export function requireSessionDisplayResourceResponse(page, request) {
  requireSessionDisplayResourceRequest(request);
  const isTurn = request.resource.kind === "turn";
  const fields = ["generation", "position", "records", "nextCursor"];
  if (isTurn) fields.push("summary");
  const isKey = request.resource.kind === "key";
  if (isKey) fields.push("boundMessageUid");
  exactObject(page, fields, "display resources");
  if (
    !Number.isSafeInteger(page.generation) ||
    page.generation < 0 ||
    typeof page.position !== "string" ||
    !Array.isArray(page.records) ||
    page.records.length > request.limit ||
    page.records.some(
      (record) =>
        !isPlainObject(record) ||
        !isCanonicalText(record.messageUid) ||
        (record.toolName !== null && !isCanonicalText(record.toolName)) ||
        (request.resource.kind === "turn" &&
          (record.toolName === null || record.turnScopeId !== request.message.turnScopeId)) ||
        !["attachments", "transferEnvelopes", "mutationRefs", "resourceRefs"].every((key) =>
          Array.isArray(record[key]),
        ) ||
        Object.hasOwn(record, "content"),
    ) ||
    messageReadJsonBytes(page) > request.maxBytes
  )
    throw new TypeError("Invalid or oversized display resource response");
  if (isTurn) requireTurnResourceOwnership(page, request);
  if (isKey) requireBoundResourceSources(page);
  if (
    request.resource.kind === "revision" &&
    (page.records.length > 1 || page.nextCursor !== null)
  ) {
    throw new TypeError("A resource revision seek must return at most one authoritative source");
  }
  requireResourceContinuation(page, request);
  return page;
}

function requireResourceContinuation({ nextCursor, records }, request) {
  if (nextCursor === null) return;
  requireResourceCursor({ ...request, resource: { ...request.resource, cursor: nextCursor } });
  if (records.length === 0) throw new TypeError("Resource page did not advance");
  const previous = request.resource.cursor;
  if (
    previous !== null &&
    (nextCursor.orderOffset < previous.orderOffset ||
      (nextCursor.orderOffset === previous.orderOffset &&
        nextCursor.sourceAfter <= previous.sourceAfter))
  )
    throw new TypeError("Resource continuation did not advance");
}

export function sessionDisplayResourceCursorScope({
  sessionId,
  snapshotCursor,
  message,
  resource,
}) {
  return JSON.stringify([
    sessionId,
    snapshotCursor.token,
    message.role,
    message.id,
    message.turnScopeId,
    resource.kind,
    resource.kind === "turn" ? null : resource.key,
  ]);
}

export function projectSessionFileArtifacts(sources) {
  const writes = new Map();
  const patches = new Map();
  const byTool = new Map([
    ["write_file", writes],
    ["patch_file", patches],
  ]);
  for (const { toolName, mutationRefs } of sources) {
    const target = byTool.get(toolName);
    if (target === undefined) continue;
    for (const ref of mutationRefs) target.set(ref.mutationId, ref);
  }
  return { writeMutations: [...writes.values()], patchMutations: [...patches.values()] };
}

export function projectSessionResourceLinkContext(position, records) {
  const positions = [...new Set([position, ...records.map((record) => record.position)])].sort();
  const rank = new Map(positions.map((key, index) => [key, index]));
  const ordered = [...records].sort(
    (a, b) => rank.get(a.position) - rank.get(b.position) || a.sessionOrdinal - b.sessionOrdinal,
  );
  const linkSnapshots = ordered.flatMap((record) => [
    ...record.mutationRefs.map((ref) => ({
      kind: "mutation",
      ref,
      messageIndex: rank.get(record.position),
    })),
    ...record.resourceRefs
      .filter((ref) => ref.source === "attachment" && ref.origin !== undefined)
      .map((ref) => ({ kind: "attachment", ref, messageIndex: rank.get(record.position) })),
  ]);
  return { linkSnapshots, messageIndex: rank.get(position) };
}
