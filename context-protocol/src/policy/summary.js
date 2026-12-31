/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";

import {
  isInjectedMessage,
  resolveInjectedMessageType,
  shouldMarkCurrentTurnSummarizedByPolicy,
} from "./message.js";
import {
  markContextMessageSummarized,
  readContextMessageField,
  resolveContextMessageDialogProcessId,
  resolveContextMessageKey,
  resolveContextMessageContent,
  resolveContextMessageRole,
  resolveContextToolCallDeclarationId,
  resolveContextToolResultCallId,
  resolveContextToolCalls,
  resolveContextMessageSummarized,
  resolveContextSessionMessageUid,
} from "../message/codec.js";
import {
  CONTEXT_INJECTED_MESSAGE_TYPE,
  createAuxiliaryModelRelayType,
  SUMMARY_ALWAYS_RETAINED_INJECTED_MESSAGE_TYPES,
} from "../message/injected-types.js";
import { projectSessionRecordToContextMessage } from "../message/session-projection.js";
import { isContextControlMessage } from "./injected-message.js";
import {
  FLOW_CONTROL_ROLE,
  hasContextMessageFlowControlRole,
  hasToolCallFlowControlRole,
} from "../tool/context-policy.js";
import { text, isObjectLike, isPlainObject } from "@noobot/shared/value";
import {
  SESSION_ERROR_CODE,
  requireDialogProcessKey,
  resolveSessionMessageRecordDialogProcessId,
} from "@noobot/session-protocol";
import { requireCanonicalTurnScopeId } from "@noobot/session-protocol/turn-scope-identity";
import { requireCheckpointMessageUids } from "@noobot/session-protocol/summary-checkpoint-storage";
import { serializeContextMessage } from "./snapshot.js";

const summaryAlwaysRetainedInjectedTypes = new Set(SUMMARY_ALWAYS_RETAINED_INJECTED_MESSAGE_TYPES);

export function capturePhaseSummarySnapshot(blocks, messageKeys) {
  if (!Array.isArray(messageKeys) || !messageKeys.length) {
    throw new Error("phase summary requires canonical checkpoint targets");
  }
  const snapshot = Object.fromEntries(
    ["system", "history", "incremental"].map((key) => [
      key,
      blocks[key].map(serializeContextMessage),
    ]),
  );
  const { checkpointMessages, summaryMessages } = resolveSummaryScope(snapshot, { messageKeys });
  if (
    checkpointMessages.length !== messageKeys.length ||
    new Set(checkpointMessages.map(resolveContextMessageKey)).size !== messageKeys.length ||
    !summaryMessages.length
  ) {
    throw new Error("phase summary requires canonical checkpoint targets");
  }
  return { ...snapshot, checkpointMessages };
}

export function assertPhaseSummaryTargetsUnchanged(snapshot, blocks) {
  const candidates = snapshot.checkpointMessages;
  const messageKeys = candidates.map(resolveContextMessageKey);
  const { checkpointMessages } = selectCheckpointScope(blocks, { messageKeys }, false);
  for (const [index, candidate] of candidates.entries()) {
    const target = checkpointMessages[index];
    if (!target || JSON.stringify(serializeContextMessage(target)) !== JSON.stringify(candidate)) {
      throw new Error(`phase summary target changed during generation: ${messageKeys[index]}`);
    }
  }
  if (checkpointMessages.length !== candidates.length) {
    throw new Error("phase summary target changed during generation: duplicate target");
  }
}

export function requirePhaseSummaryText(output) {
  const content = typeof output?.text === "string" ? output.text.trim() : "";
  if (!content || !Array.isArray(output.toolCalls) || output.toolCalls.length) {
    throw new TypeError("phase summary requires non-empty text without tool calls");
  }
  return content;
}

export function countSummaryMessageChars(summaryMessages) {
  return summaryMessages.reduce(
    (total, message) => total + resolveContextMessageContent(message).length,
    0,
  );
}

const guidanceType = createAuxiliaryModelRelayType("guidance");
const guidanceKeys = Object.freeze([JSON.stringify(["injected", guidanceType])]);
const checkpointAndSupersededGuidanceKeys = Object.freeze([
  JSON.stringify(["injected", CONTEXT_INJECTED_MESSAGE_TYPE.PHASE_SUMMARY_RESULT]),
  ...guidanceKeys,
]);

export function resolveSummaryInjectedRetentionKeys(message) {
  const type = resolveInjectedMessageType(message);
  if (!isInjectedMessage(message) || !type || summaryAlwaysRetainedInjectedTypes.has(type))
    return [];
  if (type === CONTEXT_INJECTED_MESSAGE_TYPE.PHASE_SUMMARY_RESULT)
    return checkpointAndSupersededGuidanceKeys;
  if (type === guidanceType) return guidanceKeys;
  const owner = readContextMessageField(message, "injectedBy") || "injected";
  return [JSON.stringify(["injected", owner, type])];
}

function collectRetainedInjectedMessageIndexes(messages = []) {
  const latest = new Map();
  const retained = new Set();
  (Array.isArray(messages) ? messages : []).forEach((message, index) => {
    if (!isInjectedMessage(message)) return;
    const type = resolveInjectedMessageType(message);
    if (!type) return;
    if (summaryAlwaysRetainedInjectedTypes.has(type)) {
      retained.add(index);
      return;
    }
    for (const key of resolveSummaryInjectedRetentionKeys(message)) latest.set(key, index);
  });
  for (const index of latest.values()) retained.add(index);
  return retained;
}

function resolveToolCallName(call = {}) {
  return text(call?.name || call?.function?.name);
}

function hasToolCallWithFlowControlRole(message = {}, role = "") {
  return resolveContextToolCalls(message).some((call) => hasToolCallFlowControlRole(call, role));
}

function isToolResultWithFlowControlRole(message = {}, role = "") {
  return (
    resolveContextMessageRole(message) === "tool" && hasContextMessageFlowControlRole(message, role)
  );
}

function isFlowControlRoleMessage(message = {}, role = "") {
  return (
    hasToolCallWithFlowControlRole(message, role) || isToolResultWithFlowControlRole(message, role)
  );
}

function createToolCallBatchIndex(messages = []) {
  const source = Array.isArray(messages) ? messages : [];
  const toolResultIndexesByCallId = new Map();
  for (const [index, message] of source.entries()) {
    if (resolveContextMessageRole(message) !== "tool") continue;
    const callId = resolveContextToolResultCallId(message);
    if (!callId) continue;
    const resultIndexes = toolResultIndexesByCallId.get(callId) || [];
    resultIndexes.push(index);
    toolResultIndexesByCallId.set(callId, resultIndexes);
  }

  const assistantBatches = [];
  for (const [index, message] of source.entries()) {
    if (resolveContextMessageRole(message) !== "assistant") continue;
    const calls = resolveContextToolCalls(message);
    if (!calls.length) continue;
    const callIds = calls.map(resolveContextToolCallDeclarationId).filter(Boolean);
    const resultIndexes = [
      ...new Set(callIds.flatMap((callId) => toolResultIndexesByCallId.get(callId) || [])),
    ].sort((left, right) => left - right);
    const batch = {
      assistantIndex: index,
      calls,
      callIds,
      resultIndexes,
      complete:
        callIds.length === calls.length &&
        callIds.every((callId) => toolResultIndexesByCallId.has(callId)),
    };
    assistantBatches.push(batch);
  }
  return { assistantBatches };
}

function collectLatestFlowControlMessageIndexesByToolIdentity(
  messages = [],
  role = "",
  toolBatchIndex = createToolCallBatchIndex(messages),
) {
  const indexes = new Set();
  const latestBatchByTool = new Map();
  for (const batch of toolBatchIndex.assistantBatches) {
    indexFlowControlBatchByTool(batch, role, latestBatchByTool);
  }
  for (const batch of latestBatchByTool.values()) {
    indexes.add(batch.assistantIndex);
    batch.resultIndexes.forEach((index) => indexes.add(index));
  }
  return indexes;
}

function indexFlowControlBatchByTool(batch, role, latestBatchByTool) {
  for (const call of batch.calls) {
    if (!hasToolCallFlowControlRole(call, role)) continue;
    const toolName = resolveToolCallName(call);
    if (toolName) latestBatchByTool.set(toolName, batch);
  }
}

export function collectLatestCheckpointEvidenceMessageIndexes(messages = []) {
  return collectLatestFlowControlMessageIndexesByToolIdentity(
    messages,
    FLOW_CONTROL_ROLE.CHECKPOINT_EVIDENCE,
  );
}

export function shouldMarkCurrentTurnSummarizedMessageInScope(
  message = {},
  {
    messages = [],
    index = -1,
    retainedInjectedIndexes = null,
    latestCheckpointEvidenceIndexes = null,
  } = {},
) {
  const source = Array.isArray(messages) ? messages : [];
  if (isContextControlMessage(message)) return true;
  const injected = isInjectedMessage(message);
  const retainedInjected =
    retainedInjectedIndexes instanceof Set
      ? retainedInjectedIndexes
      : collectRetainedInjectedMessageIndexes(source);
  if (injected && retainedInjected.has(index)) return false;
  if (injected) return true;
  const latestEvidence =
    latestCheckpointEvidenceIndexes instanceof Set
      ? latestCheckpointEvidenceIndexes
      : collectLatestCheckpointEvidenceMessageIndexes(source);
  if (latestEvidence.has(index)) return false;
  return shouldMarkCurrentTurnSummarizedByPolicy(message);
}

function summaryScope(messages) {
  const source = Array.isArray(messages) ? messages : [];
  const toolBatchIndex = createToolCallBatchIndex(source);
  return {
    source,
    retainedInjectedIndexes: collectRetainedInjectedMessageIndexes(source),
    latestCheckpointEvidenceIndexes: collectLatestFlowControlMessageIndexesByToolIdentity(
      source,
      FLOW_CONTROL_ROLE.CHECKPOINT_EVIDENCE,
      toolBatchIndex,
    ),
    toolBatchIndex,
  };
}

function collectPreservedMessages(messages = [], indexes = new Set()) {
  const source = Array.isArray(messages) ? messages : [];
  const objects = new Set();
  const ids = new Set();
  for (const index of indexes instanceof Set ? indexes : []) {
    const message = source[index];
    if (!isObjectLike(message)) continue;
    objects.add(message);
    ids.add(resolveContextMessageKey(message));
  }
  return { objects, ids };
}

function isPreservedMessage(message = {}, preserved = null) {
  if (!preserved) return false;
  if (preserved.objects instanceof Set && preserved.objects.has(message)) return true;
  return preserved.ids instanceof Set && preserved.ids.has(resolveContextMessageKey(message));
}

function enforceToolCallBatchClosure(
  selectedMessages = [],
  source = [],
  retentionSource = [],
  toolBatchIndex = createToolCallBatchIndex(retentionSource),
) {
  const selected = Array.isArray(selectedMessages) ? selectedMessages : [];
  const sourceMessages = Array.isArray(source) ? source : [];
  const retainedMessages = Array.isArray(retentionSource) ? retentionSource : sourceMessages;
  const selectedObjects = new Set(selected);
  const selectedIds = new Set(selected.map(resolveContextMessageKey));
  const sourceObjects = new Set(sourceMessages);
  const sourceIds = new Set(sourceMessages.map(resolveContextMessageKey));
  const blockedObjects = new Set();
  const blockedIds = new Set();
  const has = (objects, ids, message) =>
    objects.has(message) || ids.has(resolveContextMessageKey(message));
  const block = (message) => {
    if (!has(sourceObjects, sourceIds, message)) return;
    blockedObjects.add(message);
    blockedIds.add(resolveContextMessageKey(message));
  };

  const claimedToolResultIds = new Set();
  const assistantBatches = toolBatchIndex.assistantBatches.map((batch) => {
    const resultMembers = batch.resultIndexes.map((index) => retainedMessages[index]);
    for (const result of resultMembers)
      claimedToolResultIds.add(resolveContextToolResultCallId(result));
    return {
      members: [retainedMessages[batch.assistantIndex], ...resultMembers],
      complete: batch.complete,
    };
  });

  for (const batch of assistantBatches) {
    const allInSource = batch.members.every((message) => has(sourceObjects, sourceIds, message));
    const allSelected = batch.members.every((message) =>
      has(selectedObjects, selectedIds, message),
    );
    if (batch.complete && allInSource && allSelected) continue;
    for (const member of batch.members) block(member);
  }
  for (const message of retainedMessages) {
    if (resolveContextMessageRole(message) !== "tool") continue;
    const toolCallId = resolveContextToolResultCallId(message);
    if (toolCallId && !claimedToolResultIds.has(toolCallId)) block(message);
  }
  return selected.filter(
    (message) => !blockedObjects.has(message) && !blockedIds.has(resolveContextMessageKey(message)),
  );
}

export function resolveToolLoopSummaryScope(messageBlocks, options) {
  return selectSummaryScope(messageBlocks, options, true);
}

export function resolveSummaryScope(messageBlocks, options) {
  return selectSummaryScope(messageBlocks, options, false);
}

function selectCheckpointScope(messageBlocks, { messageKeys = null } = {}, retainActiveToolBatch) {
  const blocks = messageBlocks && typeof messageBlocks === "object" ? messageBlocks : {};
  const history = Array.isArray(blocks.history) ? blocks.history : [];
  const incremental = Array.isArray(blocks.incremental) ? blocks.incremental : [];
  const sourceMessages = [...history, ...incremental];

  const sessionMessages = sourceMessages.filter((message) =>
    resolveContextSessionMessageUid(message),
  );
  const batches = createToolCallBatchIndex(sourceMessages);
  const latestCompleteBatch = retainActiveToolBatch
    ? batches.assistantBatches.findLast((batch) => batch.complete)
    : null;
  const frontier =
    latestCompleteBatch && latestCompleteBatch.assistantIndex >= history.length
      ? sourceMessages[latestCompleteBatch.assistantIndex]
      : null;
  const wantedKeys = messageKeys === null ? null : new Set(messageKeys);
  const checkpointMessages = enforceToolCallBatchClosure(
    frontier || wantedKeys
      ? sessionMessages.filter(
          (message) =>
            message !== frontier &&
            (!wantedKeys || wantedKeys.has(resolveContextMessageKey(message))),
        )
      : sessionMessages,
    sessionMessages,
    sourceMessages,
    batches,
  );
  return { history, incremental, sourceMessages, checkpointMessages, sessionMessages };
}

function selectSummaryScope(messageBlocks, options, retainActiveToolBatch) {
  const { history, incremental, sourceMessages, checkpointMessages, sessionMessages } =
    selectCheckpointScope(messageBlocks, options, retainActiveToolBatch);
  const summaryMessages = collectDialogScopedMessagesToSummarize(checkpointMessages, {
    maxMessages: checkpointMessages.length,
    limitToProvidedMessagesOnly: true,
    retentionMessages: sessionMessages,
  });
  return Object.freeze({
    history,
    incremental,
    sourceMessages,
    checkpointMessages,
    summaryMessages,
  });
}

export function collectCurrentTurnSummarizedMessageIndexes(messages = []) {
  const dimensions = summaryScope(messages);
  const indexes = new Set();
  dimensions.source.forEach((message, index) => {
    if (
      shouldMarkCurrentTurnSummarizedMessageInScope(message, {
        ...dimensions,
        messages: dimensions.source,
        index,
      })
    ) {
      indexes.add(index);
    }
  });
  return indexes;
}

function collectRecordSummarizedIndexes(records = []) {
  return collectCurrentTurnSummarizedMessageIndexes(
    records.map(projectSessionRecordToContextMessage),
  );
}

export function markCurrentTurnStoreSummarized(turnMessageStore) {
  const { markedCount, markedMessageUids, pendingMessageUids } =
    turnMessageStore.readCompletionSelection();
  for (const uid of pendingMessageUids) turnMessageStore.updateByUid(uid, { summarized: true });
  return { markedCount, markedMessageUids };
}

export function markCurrentTurnArraySummarized(records = []) {
  const indexes = collectRecordSummarizedIndexes(records);
  return records.map((record, index) =>
    indexes.has(index) ? { ...record, summarized: true } : record,
  );
}

export function mirrorSummarizedMessagesByUid(messages, messageUids) {
  for (const message of messages) {
    if (!messageUids.has(resolveContextSessionMessageUid(message))) continue;
    markContextMessageSummarized(message);
  }
}

function shouldSelectScopedMessage(
  message,
  { preservedInjected, preservedCheckpointEvidence, ...scope },
) {
  if (isContextControlMessage(message)) return true;
  if (isInjectedMessage(message)) {
    return !isPreservedMessage(message, preservedInjected);
  }
  if (isFlowControlRoleMessage(message, FLOW_CONTROL_ROLE.CHECKPOINT_EVIDENCE)) {
    return (
      !isPreservedMessage(message, preservedCheckpointEvidence) &&
      shouldMarkCurrentTurnSummarizedByPolicy(message)
    );
  }
  return shouldMarkCurrentTurnSummarizedMessageInScope(message, scope);
}

export function collectScopedMessagesToSummarize(
  messages = [],
  {
    maxMessages = Number.POSITIVE_INFINITY,
    limitToProvidedMessagesOnly = false,
    retentionMessages = messages,
    injectedRetentionMessages = retentionMessages,
  } = {},
) {
  const source = Array.isArray(messages) ? messages : [];
  const retentionSource = Array.isArray(retentionMessages) ? retentionMessages : source;
  const numericLimit = Number(maxMessages);
  const limit =
    Number.isFinite(numericLimit) && numericLimit >= 0
      ? Math.min(source.length, Math.floor(numericLimit))
      : source.length;
  const dimensions = summaryScope(source);
  const retentionDimensions = summaryScope(retentionSource);
  const preservedInjected = collectPreservedMessages(
    injectedRetentionMessages,
    collectRetainedInjectedMessageIndexes(injectedRetentionMessages),
  );
  const preservedCheckpointEvidence = collectPreservedMessages(
    retentionSource,
    retentionDimensions.latestCheckpointEvidenceIndexes,
  );
  const selectedMessages = [];
  for (let index = 0; index < limit; index += 1) {
    const message = source[index];
    if (
      shouldSelectScopedMessage(message, {
        ...dimensions,
        messages: source,
        index,
        preservedInjected,
        preservedCheckpointEvidence,
      }) &&
      !resolveContextMessageSummarized(message)
    ) {
      selectedMessages.push(message);
    }
  }
  return {
    messages: enforceToolCallBatchClosure(
      selectedMessages,
      source,
      retentionSource,
      retentionDimensions.toolBatchIndex,
    ),
    limitToProvidedMessagesOnly: limitToProvidedMessagesOnly === true,
  };
}

export function markScopedMessagesSummarized(messages = [], options = {}) {
  const selected = collectScopedMessagesToSummarize(messages, options);
  for (const message of selected.messages) {
    markContextMessageSummarized(message);
  }
  return {
    changedCount: selected.messages.length,
    limitToProvidedMessagesOnly: selected.limitToProvidedMessagesOnly,
  };
}

export function collectDialogScopedMessagesToSummarize(
  messages = [],
  { retentionMessages = messages, ...options } = {},
) {
  const sourceGroups = new Map();
  for (const message of Array.isArray(messages) ? messages : []) {
    const dialogProcessId = resolveContextMessageDialogProcessId(message);
    if (!dialogProcessId) {
      throw new Error("summary checkpoint message requires dialogProcessId");
    }
    const group = sourceGroups.get(dialogProcessId) || [];
    group.push(message);
    sourceGroups.set(dialogProcessId, group);
  }
  const retentionGroups = new Map();
  let latestSummary = null;
  for (const message of Array.isArray(retentionMessages) ? retentionMessages : []) {
    const dialogProcessId = resolveContextMessageDialogProcessId(message);
    if (!dialogProcessId) {
      throw new Error("summary retention message requires dialogProcessId");
    }
    const group = retentionGroups.get(dialogProcessId) || [];
    group.push(message);
    retentionGroups.set(dialogProcessId, group);
    if (
      resolveInjectedMessageType(message) === CONTEXT_INJECTED_MESSAGE_TYPE.PHASE_SUMMARY_RESULT
    ) {
      latestSummary = message;
    }
  }
  return [...sourceGroups.entries()].flatMap(
    ([dialogProcessId, group]) =>
      collectScopedMessagesToSummarize(group, {
        ...options,
        retentionMessages: retentionGroups.get(dialogProcessId) || group,
        injectedRetentionMessages: [
          ...(retentionGroups.get(dialogProcessId) || group).filter(
            (message) =>
              resolveInjectedMessageType(message) !==
              CONTEXT_INJECTED_MESSAGE_TYPE.PHASE_SUMMARY_RESULT,
          ),
          ...(latestSummary ? [latestSummary] : []),
        ],
      }).messages,
  );
}

export const TURN_SUMMARY_CHECKPOINT_STATE_ERROR_CODE = "INVALID_TURN_SUMMARY_CHECKPOINT_STATE";

function invalidCheckpointState(detail) {
  const error = new TypeError(`invalid turn summary checkpoint state: ${detail}`);
  error.code = TURN_SUMMARY_CHECKPOINT_STATE_ERROR_CODE;
  return error;
}

function requireCheckpointText(value, field) {
  if (typeof value !== "string" || !value || value !== value.trim()) {
    throw invalidCheckpointState(`${field} must be a non-empty trimmed string`);
  }
  return value;
}

function requireCheckpointInteger(value, field, minimum) {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw invalidCheckpointState(`${field} must be a safe integer >= ${minimum}`);
  }
  return value;
}

function requireCheckpointUidList(values, field) {
  return requireCheckpointMessageUids(values, field, invalidCheckpointState);
}

function assertSummaryReceipt(receipt) {
  if (!isPlainObject(receipt)) throw invalidCheckpointState("receipt must be a plain object");
  requireCheckpointText(receipt.checkpointId, "receipt.checkpointId");
  requireCheckpointText(receipt.requestHash, "receipt.requestHash");
  requireCheckpointText(receipt.committedAt, "receipt.committedAt");
  requireCheckpointInteger(receipt.checkpointRevision, "receipt.checkpointRevision", 1);
  requireCheckpointInteger(receipt.markedCount, "receipt.markedCount", 0);
  requireCheckpointUidList(receipt.persistedMessageUids, "receipt.persistedMessageUids");
  requireCheckpointUidList(receipt.summarizedMessageUids, "receipt.summarizedMessageUids");
  requireCheckpointUidList(receipt.retainedMessageUids, "receipt.retainedMessageUids");
}

export function assertTurnSummaryCheckpointState(state, turnScopeId) {
  if (!isPlainObject(state)) throw invalidCheckpointState("state must be a plain object");
  requireDialogProcessKey(state.dialogProcessId);
  if (requireCanonicalTurnScopeId(state.turnScopeId) !== turnScopeId) {
    throw invalidCheckpointState(`turnScopeId must equal its key: ${turnScopeId}`);
  }
  requireCheckpointInteger(state.checkpointRevision, "checkpointRevision", 0);
  if (!Array.isArray(state.receipts)) throw invalidCheckpointState("receipts must be an array");
  const receiptLimit = QUANTITY_THRESHOLDS.contextProtocol.turnSummaryCheckpointReceiptLimit;
  if (state.receipts.length > receiptLimit) {
    throw invalidCheckpointState(`receipts must not exceed ${receiptLimit}`);
  }
  state.receipts.forEach(assertSummaryReceipt);
  state.receipts.forEach((receipt, index) => {
    if (receipt.checkpointRevision > state.checkpointRevision) {
      throw invalidCheckpointState("receipt.checkpointRevision must not exceed checkpointRevision");
    }
    if (index > 0 && receipt.checkpointRevision <= state.receipts[index - 1].checkpointRevision) {
      throw invalidCheckpointState("receipt.checkpointRevision must strictly increase");
    }
  });
  return state;
}

export function assertTurnSummaryCheckpoints(checkpoints) {
  if (!isPlainObject(checkpoints)) {
    throw invalidCheckpointState("turnSummaryCheckpoints must be a plain object");
  }
  if (Object.keys(checkpoints).length === 0) {
    throw invalidCheckpointState("empty turnSummaryCheckpoints must be omitted");
  }
  for (const [turnScopeId, state] of Object.entries(checkpoints)) {
    assertTurnSummaryCheckpointState(state, turnScopeId);
  }
  return checkpoints;
}

export function writeTurnSummaryCheckpoints(session, checkpoints) {
  if (Object.keys(checkpoints).length === 0) {
    delete session.turnSummaryCheckpoints;
    return session;
  }
  session.turnSummaryCheckpoints = assertTurnSummaryCheckpoints(checkpoints);
  return session;
}

export function createEmptyTurnSummaryCheckpointState({ dialogProcessId, turnScopeId }) {
  return {
    dialogProcessId: requireDialogProcessKey(dialogProcessId),
    turnScopeId: requireCanonicalTurnScopeId(turnScopeId),
    checkpointRevision: 0,
    receipts: [],
  };
}

export function readTurnSummaryCheckpointState(session, { dialogProcessId, turnScopeId }) {
  const empty = createEmptyTurnSummaryCheckpointState({ dialogProcessId, turnScopeId });
  if (!("turnSummaryCheckpoints" in session)) return empty;
  const state = session.turnSummaryCheckpoints[turnScopeId];
  if (state === undefined) return empty;
  assertTurnSummaryCheckpointState(state, turnScopeId);
  if (state.dialogProcessId !== dialogProcessId) {
    const error = new Error("turn summary checkpoint belongs to another dialog process");
    error.code = SESSION_ERROR_CODE.TURN_SUMMARY_CHECKPOINT_OWNERSHIP_CONFLICT;
    error.statusCode = 409;
    throw error;
  }
  return state;
}

export function appendTurnSummaryCheckpointReceipt(state, receipt) {
  assertSummaryReceipt(receipt);
  if (receipt.checkpointRevision !== state.checkpointRevision + 1) {
    throw invalidCheckpointState("receipt.checkpointRevision must advance checkpointRevision by 1");
  }
  return {
    ...state,
    checkpointRevision: receipt.checkpointRevision,
    receipts: [...state.receipts, receipt].slice(
      -QUANTITY_THRESHOLDS.contextProtocol.turnSummaryCheckpointReceiptLimit,
    ),
  };
}

function collectTurnMessageOwnership(messages) {
  const allMessageUids = new Set();
  const ownedByTurn = new Map();
  for (const message of messages) {
    const messageUid = message.messageUid;
    allMessageUids.add(messageUid);
    const key = `${resolveSessionMessageRecordDialogProcessId(message)}\u0000${message.turnScopeId}`;
    const owned = ownedByTurn.get(key) || new Set();
    owned.add(messageUid);
    ownedByTurn.set(key, owned);
  }
  return { allMessageUids, ownedByTurn };
}

function isSummaryReceiptLive(receipt, owned, allMessageUids) {
  return (
    receipt.persistedMessageUids.every((uid) => owned.has(uid)) &&
    receipt.summarizedMessageUids.every((uid) => allMessageUids.has(uid))
  );
}

export function pruneTurnSummaryCheckpoints(checkpoints, messages) {
  assertTurnSummaryCheckpoints(checkpoints);
  const { allMessageUids, ownedByTurn } = collectTurnMessageOwnership(messages);
  const pruned = {};
  for (const [turnScopeId, state] of Object.entries(checkpoints)) {
    const owned = ownedByTurn.get(`${state.dialogProcessId}\u0000${turnScopeId}`);
    if (!owned) continue;
    pruned[turnScopeId] = {
      ...state,
      receipts: state.receipts.filter((receipt) =>
        isSummaryReceiptLive(receipt, owned, allMessageUids),
      ),
    };
  }
  return pruned;
}
