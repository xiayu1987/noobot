/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { assertAttachmentBelongsToScope } from "../identity.js";
import { AttachmentProtocolError } from "../errors.js";
import { parsePersistedAttachmentRecord } from "./record-v1.js";
import { isCanonicalText, isPlainObject } from "@noobot/shared/value";

export const ATTACHMENT_CATALOG = Object.freeze({
  file: "attachments.catalog",
  legacyFile: "attachments.json",
  legacySqlite: Object.freeze({
    file: "attachments.sqlite",
    applicationId: 0x4e4f4f41,
    version: 1,
  }),
  version: 2,
  collections: Object.freeze(["owner", "records", "clients", "storage", "pending"]),
});

export const ATTACHMENT_CATALOG_ERROR = Object.freeze({
  UPGRADE_REQUIRED: "ATTACHMENT_CATALOG_UPGRADE_REQUIRED",
  INVALID: "ATTACHMENT_CATALOG_INVALID",
});

const sessionFilePublicationKeyPrefix = ":session-file:";

export function attachmentPublicationWorkKey(attachmentId) {
  return `${sessionFilePublicationKeyPrefix}${attachmentId}`;
}

export function attachmentPublicationWorkId(key) {
  return key.startsWith(sessionFilePublicationKeyPrefix)
    ? key.slice(sessionFilePublicationKeyPrefix.length)
    : null;
}

export function requireAttachmentPublicationWork(value) {
  if (
    !isPlainObject(value) ||
    Reflect.ownKeys(value).length !== 2 ||
    !isCanonicalText(value.turnScopeId) ||
    !isCanonicalText(value.toolId)
  )
    throw new AttachmentProtocolError(ATTACHMENT_CATALOG_ERROR.INVALID, {
      field: "publicationWork",
    });
  return value;
}

export function requireAttachmentCatalogRecord(raw, scope) {
  const record = parsePersistedAttachmentRecord(raw);
  assertAttachmentBelongsToScope(record.identity, scope);
  return record;
}

export function attachmentCatalogRecordKeys(record) {
  const keys = [["storage", record.storageRef.ref]];
  if (record.descriptor.clientAttachmentId !== undefined)
    keys.push(["clients", record.descriptor.clientAttachmentId]);
  return keys;
}

export function requireAttachmentCatalogOwner(owner, scope) {
  if (
    owner?.version !== ATTACHMENT_CATALOG.version ||
    owner.sessionId !== scope.sessionId ||
    owner.attachmentSource !== scope.attachmentSource ||
    (owner.migrationDigest !== null && !/^[a-f0-9]{64}$/.test(owner.migrationDigest))
  )
    throw new AttachmentProtocolError(ATTACHMENT_CATALOG_ERROR.INVALID, { scope });
  return owner;
}
