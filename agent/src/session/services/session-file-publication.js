/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { ATTACHMENT_SOURCE } from "@noobot/attachment-protocol";
import {
  createSessionFileArtifactCommitRequest,
  SESSION_FILE_ARTIFACT_FAMILY,
  SESSION_FILE_ARTIFACT_TURN_HIDDEN,
} from "@noobot/event-protocol/session-file-artifact-event";
import {
  acknowledgeAttachmentPublication,
  listPendingAttachmentPublications,
} from "../../artifacts/index-manager.js";
import { logWarn } from "../../observability/console/logger.js";

export function createSessionFilePublication(pathResolver, sessionMessages) {
  const location = ({ userId, sessionId }) => [
    pathResolver.resolveBasePath(userId),
    { sessionId, attachmentSource: ATTACHMENT_SOURCE.SESSION_ARTIFACT },
  ];
  async function commit(request) {
    const result = await sessionMessages.commitAuthorityEvent(request);
    if (request.family === SESSION_FILE_ARTIFACT_FAMILY && result.committed === true) {
      const { attachmentId } = result.envelope.payload.attachment;
      try {
        await acknowledgeAttachmentPublication(...location(request), attachmentId);
      } catch (error) {
        logWarn("Session artifact publication acknowledgement failed", {
          attachmentId,
          sessionId: request.sessionId,
          error,
        });
      }
    }
    return result;
  }
  async function reconcileIntent(request, intent) {
    try {
      const receipt = await sessionMessages.commitAuthorityEvent({
        ...request,
        ...createSessionFileArtifactCommitRequest({ ...intent, sessionId: request.sessionId }),
      });
      if (receipt.committed !== true) throw new Error("Session file publication was not committed");
      return "published";
    } catch (error) {
      if (error.code !== SESSION_FILE_ARTIFACT_TURN_HIDDEN) throw error;
      return "cancelled";
    }
  }
  async function recover(request) {
    const catalog = location(request);
    const pending = await listPendingAttachmentPublications(...catalog);
    const result = { published: 0, cancelled: 0 };
    for (const intent of pending) {
      const outcome = await reconcileIntent(request, intent);
      await acknowledgeAttachmentPublication(...catalog, intent.attachment.attachmentId);
      result[outcome]++;
    }
    return result;
  }
  return { commit, recover };
}
