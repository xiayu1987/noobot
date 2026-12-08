/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { HOOK_POINT } from "@noobot/hook-protocol";
import { isMessageInjected } from "./shared.js";
import {
  buildHarnessInjectedMessage,
  harnessPromptInjectedMessageType,
} from "../handlers/shared/message/injected-message-utils.js";
import {
  appendMessage,
  resolveModelMessageBlocks,
  writeMessageBlocks,
} from "../../core/message-store.js";
import { isPlainObject, text, isObjectLike } from "@noobot/shared/value";

function normalizeStringArray(input) {
  if (!Array.isArray(input)) return [];
  return input.map((item) => text(item)).filter(Boolean);
}

function permitsCommit(commitType, takeover) {
  const allowCommitTypes = normalizeStringArray(takeover.allowCommitTypes);
  if (allowCommitTypes.length && !allowCommitTypes.includes(commitType)) return false;
  return !normalizeStringArray(takeover.blockCommitTypes).includes(commitType);
}

function applyMemoryTakeoverForStateCommit(ctx, takeover) {
  if (!isObjectLike(ctx) || !isObjectLike(ctx.payload)) return false;
  if (!permitsCommit(text(ctx.commitType), takeover)) return false;

  let changed = false;
  const payload = ctx.payload;

  if (isPlainObject(takeover.overridePayload)) {
    Object.assign(payload, takeover.overridePayload);
    changed = true;
  }

  for (const key of normalizeStringArray(takeover.stripPayloadKeys || takeover.redactPayloadKeys)) {
    if (!Object.hasOwn(payload, key)) continue;
    delete payload[key];
    changed = true;
  }

  if (takeover.clearToolCalls === true && Array.isArray(payload.tool_calls)) {
    payload.tool_calls = [];
    changed = true;
  }

  if (takeover.clearAttachments === true && Array.isArray(payload.attachments)) {
    payload.attachments = [];
    changed = true;
  }

  return editCommitContent(payload, takeover) || changed;
}

function editCommitContent(payload, takeover) {
  const replaceContent = takeover.content ?? takeover.replaceContent;
  if (replaceContent !== undefined && payload.content !== undefined) {
    payload.content = String(replaceContent || "");
    return true;
  }
  if (typeof payload.content !== "string") return false;
  const prepend = text(takeover.prependContent);
  const append = text(takeover.appendContent);
  if (!prepend && !append) return false;
  payload.content = `${prepend}${payload.content}${append}`;
  return true;
}

function applyMemoryTakeoverForModelContext(ctx = {}, takeover = {}) {
  if (!isObjectLike(ctx)) return false;
  let changed = false;
  const blocks = resolveModelMessageBlocks(ctx);
  const history = blocks.history;
  if (takeover?.clearHistory === true && history.length) {
    writeMessageBlocks(ctx, { ...blocks, history: [] });
    changed = true;
  } else {
    const trimTo = Number(takeover?.trimHistoryTo);
    if (Number.isFinite(trimTo) && trimTo >= 0 && history.length > trimTo) {
      writeMessageBlocks(ctx, { ...blocks, history: history.slice(history.length - trimTo) });
      changed = true;
    }
  }

  const memoryNote = text(takeover?.memoryNote || takeover?.injectSystemNote);
  if (memoryNote) {
    const marker = text(takeover?.id) || "harness-memory-takeover";
    const content = `<!-- ${marker} -->\n${memoryNote}`;
    if (!isMessageInjected(resolveModelMessageBlocks(ctx).system, marker, content)) {
      appendMessage(
        ctx,
        buildHarnessInjectedMessage(content, {
          role: "system",
          injectedMessageType: harnessPromptInjectedMessageType(marker),
        }),
        { block: "system" },
      );
      changed = true;
    }
  }

  return changed;
}

export function applyMemoryTakeover(point = "", ctx = {}, takeover = {}) {
  if (!isObjectLike(takeover)) return false;
  if (takeover.enabled === false) return false;
  let changed = false;
  if (point === HOOK_POINT.AGENT.BEFORE_STATE_COMMIT) {
    changed = applyMemoryTakeoverForStateCommit(ctx, takeover) || changed;
  }
  changed = applyMemoryTakeoverForModelContext(ctx, takeover) || changed;
  return changed;
}
