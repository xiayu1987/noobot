/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { PARTITION_MESSAGE_COLLECTIONS } from "@noobot/session-protocol/partition-session-messages";
import {
  canonicalToolTimelineItem,
  fileToolResultText,
} from "./session-repository-boundary.summaries.fixtures.js";

export function guardThinkingDetailReads(read) {
  const { messages, content } = PARTITION_MESSAGE_COLLECTIONS;
  return Object.assign((query) => {
    if (query.collection === messages)
      assert.ok(!query.keys.includes("sm-one"), "unselected message record must not be read");
    if (query.collection === content)
      assert.ok(
        !query.keys.some((key) => JSON.parse(key)[0] === "sm-two"),
        "ordinary body must not be read",
      );
    return read(query);
  }, read);
}

export function completedReadTool(toolCallId, { call, resultEvent }) {
  return canonicalToolTimelineItem({
    toolCallId,
    tool: "read_file",
    args: { filePath: `${toolCallId}.txt` },
    call,
    result: fileToolResultText(`${toolCallId}.txt`, { content: toolCallId }),
    success: true,
    resultEvent,
  });
}

export function committedTurn({ sessionId, turnScopeId, dialogProcessId, messages }) {
  return {
    sessionId,
    turnId: "turn-000001",
    artifactOrdinal: 1,
    committedBytes: 128,
    turnScopeId,
    dialogProcessId,
    messages: messages.map((message) => ({ sessionId, turnScopeId, dialogProcessId, ...message })),
    summarySnapshots: [],
  };
}

export async function withSessionDir(fn) {
  const sessionDir = await mkdtemp(path.join(os.tmpdir(), "noobot-thinking-turn-"));
  try {
    await fn(sessionDir);
  } finally {
    await rm(sessionDir, { recursive: true, force: true });
  }
}
