/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { getTransferAttachments } from "../../transfer-adapter/storage/consumer.js";
import {
  TRANSFER_REASON,
  normalizeTransferEnvelopes,
  selectUntransferredAttachments,
} from "@noobot/semantic-transfer-protocol";
import { ATTACHMENT_SOURCE } from "@noobot/attachment-protocol";
import {
  readSessionMessageDraftAttachments,
  TOOL_RESULT_MESSAGE_TYPE,
} from "@noobot/session-protocol";
import {
  compactTransferEnvelopes,
  dedupeSessionAttachmentRefs,
} from "../../session/transfer-attachment-refs.js";
import { isPlainObject, text } from "@noobot/shared/value";

const HIDDEN_INTERMEDIATE_GENERATION_SOURCES = new Set([TRANSFER_REASON.TOOL_RESULT_OVERFLOW]);

function shouldPromoteAttachmentToAssistant(attachmentItem = {}) {
  if (!isPlainObject(attachmentItem)) return false;
  const generationSource = text(attachmentItem?.generationSource);
  if (HIDDEN_INTERMEDIATE_GENERATION_SOURCES.has(generationSource)) return false;
  const attachmentSource = text(attachmentItem?.attachmentSource);
  return (
    attachmentItem?.generatedByModel === true ||
    attachmentSource === ATTACHMENT_SOURCE.MODEL ||
    attachmentSource === ATTACHMENT_SOURCE.SESSION_ARTIFACT ||
    Boolean(generationSource)
  );
}

function resolveTransferEnvelopesFromMessage(messageItem = {}) {
  return normalizeTransferEnvelopes(messageItem.transferEnvelopes);
}

function dedupeTransferEnvelopes(envelopes = []) {
  return normalizeTransferEnvelopes(compactTransferEnvelopes(envelopes));
}

function shouldPromoteTransferEnvelope(envelope = {}) {
  if (!isPlainObject(envelope)) return false;
  const attachments = getTransferAttachments(envelope);
  if (!attachments.length) return true;
  return attachments.some((item = {}) => {
    const attributes = isPlainObject(envelope?.meta?.attributes) ? envelope.meta.attributes : {};
    return shouldPromoteAttachmentToAssistant({
      ...attributes,
      ...item,
      attachmentSource: item?.identity?.attachmentSource,
    });
  });
}

export function projectGeneratedArtifactsToFinalAssistant(finalAssistant, sourceMessages) {
  const nativeTransfers = resolveTransferEnvelopesFromMessage(finalAssistant);
  const delivery = [...nativeTransfers];
  const durable = [...nativeTransfers];
  for (const source of sourceMessages) {
    if (source.messageUid === finalAssistant.messageUid) continue;
    const transfers = resolveTransferEnvelopesFromMessage(source).filter(
      shouldPromoteTransferEnvelope,
    );
    delivery.push(...transfers);
    if (source.type !== TOOL_RESULT_MESSAGE_TYPE) durable.push(...transfers);
  }
  const attachments = dedupeSessionAttachmentRefs(
    sourceMessages.flatMap((messageItem = {}) =>
      selectUntransferredAttachments(
        readSessionMessageDraftAttachments(messageItem),
        resolveTransferEnvelopesFromMessage(messageItem),
      ).filter(shouldPromoteAttachmentToAssistant),
    ),
  );
  const mergedTransferEnvelopes = dedupeTransferEnvelopes(delivery);
  const mergedAttachments = selectUntransferredAttachments(
    dedupeSessionAttachmentRefs([
      ...readSessionMessageDraftAttachments(finalAssistant),
      ...attachments,
    ]),
    mergedTransferEnvelopes,
  );
  return {
    delivery: { attachments: mergedAttachments, transferEnvelopes: mergedTransferEnvelopes },
    durable: {
      ...(attachments.length ? { attachments: mergedAttachments } : {}),
      ...(durable.length > nativeTransfers.length
        ? { transferEnvelopes: dedupeTransferEnvelopes(durable) }
        : {}),
    },
  };
}
