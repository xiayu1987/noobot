/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { messageResourceSelections } from "./useMarkdownRenderer.js";
import { projectSessionResourceLinkContext } from "@noobot/session-protocol/session-reader";
import { getMessageAttachments } from "../../model/messageModel.js";
import { mergeAttachments } from "../../model/dialogProcessChain.js";
import { buildAttachmentRefIndex } from "./attachmentInlineRefPlugin.js";

function resourceAccumulator() {
  const records = new Map();
  let position = null;
  const include = (page) => {
    if (position !== null && position !== page.position)
      throw new Error("Resource message position changed");
    position = page.position;
    for (const record of page.records) records.set(record.messageUid, record);
    return page;
  };
  return { include, result: () => ({ position, records: [...records.values()] }) };
}

export async function readTurnArtifactResources(read) {
  const { include, result } = resourceAccumulator();
  const first = include(await read({ kind: "turn", cursor: null }));
  let cursor = first.nextCursor;
  while (cursor !== null) {
    const page = include(await read({ kind: "turn", cursor }));
    if (Object.keys(first.summary).some((key) => first.summary[key] !== page.summary[key]))
      throw new Error("Turn artifact ownership changed within a retained snapshot");
    cursor = page.nextCursor;
  }
  const turn = result();
  if (
    first.summary.status === "assigned" &&
    turn.records.length !== first.summary.toolArtifactCount
  )
    throw new Error("Turn artifact records do not match the retained count");
  return { ...turn, summary: first.summary };
}

export async function readMessageResources({ message, userId, read, readTurn }) {
  const { include, result } = resourceAccumulator();
  if (message.role === "assistant") {
    const turn = await readTurn();
    if (turn === null) return null;
    include(turn);
  }
  const keys = messageResourceSelections(
    typeof message.content === "string" ? message.content : "",
    message.workspaceRootDirectory ?? null,
  );
  for (const key of keys) {
    const bound = include(await read({ kind: "key", key, latest: false }));
    include(await read({ kind: "key", key, latest: true }));
    const revisions = new Set(
      bound.records.flatMap((record) => record.mutationRefs.map((ref) => ref.mutationId)),
    );
    for (const mutationId of revisions) include(await read({ kind: "revision", mutationId }));
  }
  const { position, records } = result();
  const attachments = mergeAttachments(
    getMessageAttachments(message),
    records.flatMap(getMessageAttachments),
  );
  const context =
    position === null
      ? { linkSnapshots: [], messageIndex: 0 }
      : projectSessionResourceLinkContext(position, records);
  return {
    attachmentRefIndex: buildAttachmentRefIndex(attachments, { userId }),
    ...context,
  };
}
