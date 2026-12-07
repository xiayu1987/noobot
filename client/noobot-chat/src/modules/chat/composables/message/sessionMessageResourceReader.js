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

async function collectMessageResources(keys, readsTurn, { read, readTurn }) {
  const { include, result } = resourceAccumulator();
  let turn = null;
  if (readsTurn) {
    turn = await readTurn();
    if (turn === null) return null;
    include(turn);
  }
  const revisions = new Set();
  for (const key of keys) {
    const page = include(await read({ kind: "key", key }));
    if (page.boundMessageUid === null) continue;
    for (const ref of page.records[0].mutationRefs) revisions.add(ref.mutationId);
  }
  for (const mutationId of revisions) include(await read({ kind: "revision", mutationId }));
  return { ...result(), turn };
}

export async function readMessageResources({ message, userId, withResourceReader }) {
  const keys = messageResourceSelections(
    typeof message.content === "string" ? message.content : "",
    message.workspaceRootDirectory ?? null,
  );
  const readsTurn = message.role === "assistant";
  const resources =
    readsTurn || keys.size > 0
      ? await withResourceReader((reader) => collectMessageResources(keys, readsTurn, reader))
      : { position: null, records: [], turn: null };
  if (resources === null) return null;
  const { position, records } = resources;
  const attachments = mergeAttachments(
    getMessageAttachments(message),
    records.flatMap(getMessageAttachments),
  );
  const context =
    position === null
      ? { linkSnapshots: [], messageIndex: 0 }
      : projectSessionResourceLinkContext(position, records);
  return {
    turn: resources.turn,
    attachmentRefIndex: buildAttachmentRefIndex(attachments, { userId }),
    ...context,
  };
}
