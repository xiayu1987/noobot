/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  attachmentIdentityKey,
  ATTACHMENT_SOURCE,
  projectAttachmentIdentity,
  readRequiredAttachmentMetadata,
} from "@noobot/attachment-protocol";

function collectMissingAttachments(attachments, canonicalByIdentity, requested) {
  for (const attachment of attachments) {
    const identity = projectAttachmentIdentity(attachment);
    if (identity.attachmentSource === ATTACHMENT_SOURCE.SESSION_ARTIFACT) continue;
    const key = attachmentIdentityKey(identity);
    if (!canonicalByIdentity.has(key)) requested.set(key, identity);
  }
}

export function createSessionAttachmentProjection({ attachmentService, userId }) {
  const canonicalByIdentity = new Map();
  return async function projectMessages(messages) {
    const requested = new Map();
    for (const { attachments } of messages) {
      if (attachments?.length)
        collectMissingAttachments(attachments, canonicalByIdentity, requested);
    }
    if (requested.size > 0) {
      const records = await readRequiredAttachmentMetadata(attachmentService, {
        userId,
        identities: [...requested.values()],
      });
      let index = 0;
      for (const key of requested.keys()) {
        const { path: _path, relativePath: _storageRef, ...descriptor } = records[index++];
        canonicalByIdentity.set(key, descriptor);
      }
    }
    return messages.map((message) => {
      if (!message.attachments?.length) return message;
      return {
        ...message,
        attachments: message.attachments.map((attachment) => {
          const identity = projectAttachmentIdentity(attachment);
          return identity.attachmentSource === ATTACHMENT_SOURCE.SESSION_ARTIFACT
            ? attachment
            : canonicalByIdentity.get(attachmentIdentityKey(identity));
        }),
      };
    });
  };
}

export async function projectSessionAttachmentState({ attachmentService, userId, session }) {
  const projectMessages = createSessionAttachmentProjection({ attachmentService, userId });
  return { ...session, messages: await projectMessages(session.messages) };
}
