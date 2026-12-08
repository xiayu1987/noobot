/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isMessageInjected } from "./shared.js";
import {
  isContextSystemMessage,
  readContextMessageField,
  resolveContextMessageFlags,
} from "@noobot/context-protocol/message/codec";
import {
  buildHarnessInjectedMessage,
  harnessPromptInjectedMessageType,
} from "../handlers/shared/message/injected-message-utils.js";
import {
  resolveModelMessageBlocks,
  resolveModelMessages,
  writeMessageBlocks,
} from "../../core/message-store.js";
import { text, isObjectLike } from "@noobot/shared/value";

const HARNESS_TAKEOVER_INJECTED_MESSAGE_TYPE = "harness_takeover";
const SYSTEM_BLOCKS = ["system"];
const CONTEXT_BLOCKS = ["system", "history", "incremental"];

function findAfterLeadingSystemIndex(messages = []) {
  let index = 0;
  while (
    index < messages.length &&
    isContextSystemMessage(messages[index]) &&
    !resolveContextMessageFlags(messages[index]).injected
  ) {
    index += 1;
  }
  return index;
}

function removeInternalForcedMessages(blocks, directive, blockNames) {
  const removeAll = directive.cancelInternalForcedMessages === true;
  const types = directive.removeInternalMessageTypes;
  const removeTypes = new Set(
    !removeAll && Array.isArray(types) ? types.map((item) => text(item)).filter(Boolean) : [],
  );
  if (!removeAll && !removeTypes.size) return false;

  const retain = (message) => {
    const marker = readContextMessageField(message, "noobotInternalMessageType");
    return !marker || (!removeAll && !removeTypes.has(marker));
  };
  let changed = false;
  for (const blockName of blockNames) {
    const messages = blocks[blockName];
    const retained = messages.filter(retain);
    if (retained.length === messages.length) continue;
    blocks[blockName] = retained;
    changed = true;
  }
  return changed;
}

function buildTakeoverMessage(directive = {}) {
  const id = text(directive?.id);
  const content = text(directive?.content ?? directive?.text ?? directive?.message);
  if (!content) return null;
  const messageContent = id ? `<!-- ${id} -->\n${content}` : content;
  return {
    id,
    messageContent,
    message: buildHarnessInjectedMessage(messageContent, {
      injectedMessageType: id
        ? harnessPromptInjectedMessageType(id)
        : HARNESS_TAKEOVER_INJECTED_MESSAGE_TYPE,
    }),
  };
}

function insertTakeoverMessage(blocks, message, mode, systemOnly) {
  if (mode === "replace") {
    blocks.system = [message];
    if (!systemOnly) {
      blocks.history = [];
      blocks.incremental = [];
    }
    return;
  }

  const system = [...blocks.system];
  if (mode === "append") system.push(message);
  else if (systemOnly) system.unshift(message);
  else system.splice(findAfterLeadingSystemIndex(system), 0, message);
  blocks.system = system;
}

function isDuplicateTakeover({ ctx, blocks, directive, systemOnly, takeover }) {
  if (directive.dedupe === false) return false;
  const messages = systemOnly ? blocks.system : resolveModelMessages(ctx);
  return isMessageInjected(messages, takeover.id, takeover.messageContent);
}

function applyTakeover(ctx, directive, systemOnly) {
  const { system, history, incremental } = resolveModelMessageBlocks(ctx);
  const blocks = { system, history, incremental };
  const removed = removeInternalForcedMessages(
    blocks,
    directive,
    systemOnly ? SYSTEM_BLOCKS : CONTEXT_BLOCKS,
  );
  const takeover = buildTakeoverMessage(directive);
  if (!takeover || isDuplicateTakeover({ ctx, blocks, directive, systemOnly, takeover })) {
    if (removed) writeMessageBlocks(ctx, blocks);
    return removed;
  }
  insertTakeoverMessage(blocks, takeover.message, text(directive.mode), systemOnly);
  writeMessageBlocks(ctx, blocks);
  return true;
}

export function applyMessageTakeover(ctx = {}, takeover = {}) {
  if (!isObjectLike(takeover)) return false;
  if (takeover.enabled === false) return false;
  const target = text(takeover.target) || "auto";
  if (target === "agent_system") return applyTakeover(ctx, takeover, true);
  if (target === "auto" || target === "ctx_messages") return applyTakeover(ctx, takeover, false);
  return false;
}
