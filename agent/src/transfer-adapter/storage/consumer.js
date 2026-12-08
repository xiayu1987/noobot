/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isPlainObject } from "@noobot/shared/value";
import {
  getTransferAttachmentReferences,
  normalizeTransferEnvelopes,
} from "@noobot/semantic-transfer-protocol";

function transferEnvelopeInput(value) {
  return isPlainObject(value) && Array.isArray(value.transferEnvelopes)
    ? value.transferEnvelopes
    : value;
}

export function getTransferEnvelopes(value = null) {
  return normalizeTransferEnvelopes(transferEnvelopeInput(value));
}

function readAttachmentReferences(value) {
  return getTransferAttachmentReferences(transferEnvelopeInput(value));
}

export function getTransferAttachments(value = null) {
  return [...readAttachmentReferences(value)];
}

export function getPrimaryTransferAttachment(value = null) {
  return readAttachmentReferences(value)[0] ?? null;
}

export function getTransferAttachmentIdentities(value = null) {
  return readAttachmentReferences(value).map(({ identity }) => identity);
}
