/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { isPlainObject } from "@noobot/shared/value";
import { safeStr, safeNum } from "../shared/utils/shared-utils.js";
import {
  attachmentIdentityKey,
  formatAttachmentIdentityRef,
  projectAttachmentIdentity,
} from "@noobot/attachment-protocol";

export const INVALID_CANONICAL_ATTACHMENT_ERROR_CODE = "INVALID_CANONICAL_ATTACHMENT";

function invalidCanonicalAttachmentError(message, cause) {
  const error = new Error(message, cause ? { cause } : undefined);
  error.statusCode = 400;
  error.code = INVALID_CANONICAL_ATTACHMENT_ERROR_CODE;
  return error;
}

function rethrowAsInvalidCanonicalAttachment(error) {
  throw invalidCanonicalAttachmentError(String(error?.message || error), error);
}

function cleanMetaValue(value) {
  if (value === undefined || value === null) return null;
  if (typeof value === "string") return safeStr(value) || null;
  if (isPlainObject(value)) return cleanPlainObject(value);
  if (Array.isArray(value)) return value.length ? value : null;
  return value;
}

function cleanPlainObject(value = {}) {
  if (!isPlainObject(value)) return null;
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    const normalized = cleanMetaValue(child);
    if (normalized !== null) out[key] = normalized;
  }
  return Object.keys(out).length ? out : null;
}

export function projectCanonicalAttachmentIdentity(attachmentItem = {}, expectedSessionId = "") {
  let identity;
  try {
    identity = projectAttachmentIdentity(attachmentItem);
  } catch (error) {
    rethrowAsInvalidCanonicalAttachment(error);
  }
  const normalizedExpectedSessionId = safeStr(expectedSessionId);
  if (normalizedExpectedSessionId && identity.sessionId !== normalizedExpectedSessionId) {
    throw invalidCanonicalAttachmentError(
      "attachment must be canonical and belong to the current session",
    );
  }
  return identity;
}

export function projectCanonicalAttachmentIdentities(attachments = [], expectedSessionId = "") {
  if (!Array.isArray(attachments)) {
    throw invalidCanonicalAttachmentError("attachments must be a canonical array");
  }
  return attachments.map((attachmentItem) =>
    projectCanonicalAttachmentIdentity(attachmentItem, expectedSessionId),
  );
}

export function projectAttachmentMetaForModel(attachmentItem = {}) {
  const identity = projectCanonicalAttachmentIdentity(attachmentItem);
  const hasSize = attachmentItem.size !== undefined && attachmentItem.size !== null;
  const size = hasSize ? Number(attachmentItem.size) : Number.NaN;
  return {
    attachmentRef: formatAttachmentIdentityRef(identity),
    ...(safeStr(attachmentItem.name) ? { name: safeStr(attachmentItem.name) } : {}),
    ...(safeStr(attachmentItem.mimeType) ? { mimeType: safeStr(attachmentItem.mimeType) } : {}),
    ...(Number.isFinite(size) ? { size } : {}),
  };
}

export function canonicalAttachmentIdentityKey(attachmentItem = {}) {
  try {
    return attachmentIdentityKey(attachmentItem);
  } catch (error) {
    rethrowAsInvalidCanonicalAttachment(error);
  }
}

export function assertCanonicalAttachments(attachments = [], expectedSessionId = "") {
  projectCanonicalAttachmentIdentities(attachments, expectedSessionId);
}

export function normalizeAttachmentOwnerMeta(attachmentItem = {}) {
  const explicitOwner = isPlainObject(attachmentItem?.owner) ? attachmentItem.owner : null;
  const baseOwner = cleanPlainObject(explicitOwner) || {};
  const type = safeStr(baseOwner.type);
  const id = safeStr(baseOwner.id);
  const normalized = {
    ...baseOwner,
    ...(type ? { type } : {}),
    ...(id ? { id } : {}),
  };
  return cleanPlainObject(normalized);
}

export function normalizeAttachmentTurnScopeMeta(attachmentItem = {}) {
  const explicitTurnScope = isPlainObject(attachmentItem?.turnScope)
    ? attachmentItem.turnScope
    : null;
  const baseTurnScope = cleanPlainObject(explicitTurnScope) || {};
  const normalized = {
    turnScopeId: safeStr(baseTurnScope.turnScopeId),
    dialogProcessId: safeStr(baseTurnScope.dialogProcessId),
    sessionId: safeStr(baseTurnScope.sessionId),
  };
  return cleanPlainObject(normalized);
}

export function normalizeAttachmentMetas(attachmentMetas = []) {
  if (!Array.isArray(attachmentMetas)) {
    throw new TypeError("attachments must be a canonical array");
  }
  const metas = [];
  attachmentMetas.forEach((item) => {
    const { origin, ...meta } = readCanonicalAttachmentMeta(item);
    for (const key of Object.keys(meta)) {
      if (!meta[key]) delete meta[key];
    }
    if (origin !== undefined) meta.origin = origin;
    metas.push(meta);
  });
  return metas;
}

function readCanonicalAttachmentMeta(item) {
  return {
    ...projectCanonicalAttachmentIdentity(item),
    clientAttachmentId: safeStr(item.clientAttachmentId),
    contentSha256: safeStr(item.contentSha256),
    name: safeStr(item.name),
    mimeType: safeStr(item.mimeType),
    size: safeNum(item.size),
    path: safeStr(item.path),
    relativePath: safeStr(item.relativePath),
    sandboxPath: safeStr(item.sandboxPath),
    generationSource: safeStr(item.generationSource),
    origin: item.origin,
  };
}

export function mapAttachmentRecordsToMetas(records = []) {
  if (!Array.isArray(records)) throw new TypeError("attachment records must be an array");
  return records.map((item) => {
    const { clientAttachmentId, contentSha256, origin, ...meta } =
      readCanonicalAttachmentMeta(item);
    const owner = normalizeAttachmentOwnerMeta(item);
    const turnScope = normalizeAttachmentTurnScopeMeta(item);
    return {
      ...meta,
      ...(clientAttachmentId ? { clientAttachmentId } : {}),
      ...(contentSha256 ? { contentSha256 } : {}),
      downloadUrl: safeStr(item.downloadUrl),
      previewUrl: safeStr(item.previewUrl),
      transferFilePath: safeStr(item.transferFilePath),
      generatedByModel: item.generatedByModel === true,
      ...(origin === undefined ? {} : { origin }),
      ...(owner ? { owner } : {}),
      ...(turnScope ? { turnScope } : {}),
      relations: Array.isArray(item.relations) ? item.relations : [],
    };
  });
}
