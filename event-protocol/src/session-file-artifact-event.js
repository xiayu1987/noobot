/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { ATTACHMENT_SOURCE, parseAttachmentIdentity } from "@noobot/attachment-protocol";
import { isCanonicalText, isPlainObject } from "@noobot/shared/value";
import { SESSION_FILE_ARTIFACT_FAMILY } from "@noobot/session-protocol/session-artifact-events";

export { SESSION_FILE_ARTIFACT_FAMILY };
export const SESSION_FILE_ARTIFACT_EVENT = "session.file-artifact.published";
export const SESSION_FILE_ARTIFACT_SCHEMA_VERSION = 1;
export const SESSION_FILE_ARTIFACT_TURN_HIDDEN = "SESSION_FILE_ARTIFACT_TURN_HIDDEN";

export function sessionFileArtifactTurnHidden(message) {
  return Object.assign(new TypeError(message), { code: SESSION_FILE_ARTIFACT_TURN_HIDDEN });
}

export function sessionFileArtifactKey(attachment) {
  const { attachmentSource, attachmentId } = parseAttachmentIdentity(attachment);
  return `file/${encodeURIComponent(attachmentSource)}/${encodeURIComponent(attachmentId)}`;
}

export function createSessionFileArtifactCommitRequest({
  attachment,
  sessionId,
  turnScopeId,
  toolId,
}) {
  const identity = parseAttachmentIdentity(attachment);
  if (
    identity.sessionId !== sessionId ||
    identity.attachmentSource !== ATTACHMENT_SOURCE.SESSION_ARTIFACT ||
    !isCanonicalText(turnScopeId) ||
    !isCanonicalText(toolId)
  )
    throw new TypeError(
      "File artifact requires a generated attachment from the producing session and turn",
    );
  return {
    family: SESSION_FILE_ARTIFACT_FAMILY,
    identity: { eventType: SESSION_FILE_ARTIFACT_EVENT, turnScopeId },
    causality: { correlationId: turnScopeId },
    ordering: {
      domain: SESSION_FILE_ARTIFACT_FAMILY,
      scopeId: JSON.stringify([sessionId, sessionFileArtifactKey(identity)]),
    },
    producer: { type: "tool", id: toolId },
    payload: { attachment: identity },
  };
}

export function validateSessionFileArtifactEnvelope(envelope) {
  try {
    const { identity, producer, ordering, payload, protocol } = envelope;
    const expected = createSessionFileArtifactCommitRequest({
      attachment: payload.attachment,
      sessionId: identity.sessionId,
      turnScopeId: identity.turnScopeId,
      toolId: producer.id,
    });
    if (
      !isPlainObject(payload) ||
      Object.keys(payload).length !== 1 ||
      protocol.family !== expected.family ||
      protocol.schemaVersion !== SESSION_FILE_ARTIFACT_SCHEMA_VERSION ||
      identity.eventType !== expected.identity.eventType ||
      producer.type !== expected.producer.type ||
      ordering.domain !== expected.ordering.domain ||
      ordering.scopeId !== expected.ordering.scopeId ||
      ordering.sequence !== 1 ||
      envelope.causality.correlationId !== expected.causality.correlationId
    )
      throw new TypeError("File artifact event does not match its publication identity");
    return { valid: true, errors: [] };
  } catch (error) {
    if (!(error instanceof TypeError) && error.name !== "AttachmentProtocolError") throw error;
    return { valid: false, errors: ["invalid_session_file_artifact"] };
  }
}
