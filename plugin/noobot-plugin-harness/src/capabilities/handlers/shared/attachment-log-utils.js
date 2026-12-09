/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import { WORKFLOW_PARAMS } from "../../../core/workflow-params.js";
import { CAPABILITY_DOMAIN, PROMPT_ENVELOPE } from "./constants.js";
import { ensureHarnessBucket } from "./bucket-utils.js";
import { resolveCurrentTurnMessagesStore } from "./message/injected-message-utils.js";
import { resolveModelMessages } from "../../../core/message-store.js";
import {
  readContextMessageValue,
  writeContextMessageMetadata,
} from "@noobot/context-protocol/message/codec";
import {
  HARNESS_SUMMARY_BUSINESS_POINT,
  mergeTransferEnvelopes,
  normalizeTransferEnvelopes,
  SEMANTIC_TRANSFER_REGISTRATION,
  TRANSFER_REASON,
  TRANSFER_SOURCE,
} from "@noobot/semantic-transfer-protocol";
import { ATTACHMENT_SOURCE } from "@noobot/attachment-protocol";

const SHARED_EVENTS = WORKFLOW_PARAMS.logging.events.shared;
const { HARNESS_STRATEGIES, SCENARIOS } = SEMANTIC_TRANSFER_REGISTRATION;
const TRANSFER_BY_DOMAIN = Object.freeze({
  [CAPABILITY_DOMAIN.ACCEPTANCE]: {
    strategy: HARNESS_STRATEGIES.ACCEPTANCE,
    category: "acceptance",
    reason: TRANSFER_REASON.HARNESS_ACCEPTANCE_OUTPUT,
  },
  [CAPABILITY_DOMAIN.PLANNING]: {
    strategy: HARNESS_STRATEGIES.PLANNING,
    category: "planning",
    reason: TRANSFER_REASON.HARNESS_PLANNING_OUTPUT,
  },
  [CAPABILITY_DOMAIN.GUIDANCE]: {
    strategy: HARNESS_STRATEGIES.SUMMARY,
    category: "summary",
    reason: TRANSFER_REASON.HARNESS_SUMMARY,
  },
});

export function normalizeTransferPayload(payload = {}) {
  const source = isPlainObject(payload) ? payload : {};
  const transferEnvelopes = normalizeTransferEnvelopes(source.transferEnvelopes);
  return {
    transferEnvelopes,
  };
}

export function applyTransferPayloadToMessage(message = {}, payload = {}) {
  if (!isObjectLike(message)) return message;
  const transferPayload = normalizeTransferPayload(payload);
  if (transferPayload.transferEnvelopes.length) {
    message.transferEnvelopes = mergeTransferEnvelopes(
      message.transferEnvelopes || [],
      transferPayload.transferEnvelopes,
    );
  }
  return message;
}

import {
  isHarnessInjectedMessage as isHarnessInjectedContextMessageBase,
  isHarnessInjectedSessionRecord as isHarnessInjectedSessionRecordBase,
} from "./message/utils.js";
import { isPlainObject, text, isObjectLike } from "@noobot/shared/value";

function isHarnessInjectedContextMessage(message = {}) {
  return isHarnessInjectedContextMessageBase(message, { role: "user" });
}

function isHarnessInjectedSessionRecord(record = {}) {
  return isHarnessInjectedSessionRecordBase(record, { role: "user" });
}

function applyTransferPayloadToContextMessage(message = {}, payload = {}) {
  const transferPayload = normalizeTransferPayload(payload);
  if (!transferPayload.transferEnvelopes.length) return message;
  const current = readContextMessageValue(message, "transferEnvelopes");
  return writeContextMessageMetadata(message, {
    transferEnvelopes: mergeTransferEnvelopes(
      Array.isArray(current) ? current : [],
      transferPayload.transferEnvelopes,
    ),
  });
}

export function attachTransferPayloadToLatestInjectedMessage(ctx = {}, transferPayload = {}) {
  const normalizedTransferPayload = normalizeTransferPayload(transferPayload);
  if (!normalizedTransferPayload.transferEnvelopes.length) return false;
  const messages = resolveModelMessages(ctx);
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const item = messages[index] || {};
    if (!isHarnessInjectedContextMessage(item)) continue;
    applyTransferPayloadToContextMessage(item, normalizedTransferPayload);
    const turnStore = resolveCurrentTurnMessagesStore(ctx);
    if (turnStore && typeof turnStore.updateLast === "function") {
      turnStore.updateLast(
        applyTransferPayloadToMessage({}, normalizedTransferPayload),
        (record = {}) => isHarnessInjectedSessionRecord(record),
      );
    }
    return true;
  }
  return false;
}

export function appendCapabilityLog(
  ctx = {},
  { domain = "", event = "", traceId = "", detail = {} } = {},
) {
  const holder = ensureHarnessBucket(ctx);
  if (!holder) return false;
  const { bucket } = holder;
  if (!domain || !bucket?.logs?.[domain] || !Array.isArray(bucket.logs[domain])) return false;
  const inputDetail = detail && typeof detail === "object" ? detail : {};
  const normalizedPurpose =
    text(inputDetail?.purpose) || text(ctx?.harnessCapabilityPurpose) || "unknown";
  const normalizedPromptVersion =
    text(inputDetail?.promptVersion) || text(ctx?.harnessPromptVersion) || PROMPT_ENVELOPE.VERSION;
  const normalizedEnvelopeType =
    text(inputDetail?.envelopeType) || text(ctx?.harnessEnvelopeType) || PROMPT_ENVELOPE.TYPE;
  const entry = {
    ...(text(traceId) ? { traceId: String(traceId).trim() } : {}),
    domain,
    event: text(event) || "unknown",
    timestamp: new Date().toISOString(),
    point: text(ctx?.phase) || undefined,
    turn: Number.isFinite(Number(ctx?.turn)) ? Number(ctx.turn) : undefined,
    detail: {
      ...inputDetail,
      purpose: normalizedPurpose,
      promptVersion: normalizedPromptVersion,
      envelopeType: normalizedEnvelopeType,
    },
  };
  bucket.logs[domain].push(entry);
  if (!Array.isArray(ctx.harnessCapabilityLogs)) {
    ctx.harnessCapabilityLogs = [];
  }
  ctx.harnessCapabilityLogs.push(entry);
  return true;
}

export function deferCapabilityLogs(ctx = {}, entries = []) {
  const holder = ensureHarnessBucket(ctx);
  if (!holder) return 0;
  const logs = Array.isArray(entries)
    ? entries.filter((entry) => entry && typeof entry === "object")
    : [];
  if (!logs.length) return 0;
  if (!Array.isArray(holder.bucket.capabilityLogOutbox)) {
    holder.bucket.capabilityLogOutbox = [];
  }
  holder.bucket.capabilityLogOutbox.push(...logs);
  return logs.length;
}

export function consumeDeferredCapabilityLogs(ctx = {}) {
  const holder = ensureHarnessBucket(ctx);
  if (!holder || !Array.isArray(holder.bucket.capabilityLogOutbox)) return 0;
  const logs = holder.bucket.capabilityLogOutbox.splice(0);
  if (!logs.length) return 0;
  if (!Array.isArray(ctx.harnessCapabilityLogs)) ctx.harnessCapabilityLogs = [];
  ctx.harnessCapabilityLogs.push(...logs);
  return logs.length;
}

function sanitizeArtifactFileNamePart(value = "") {
  return text(value)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function buildCapabilityArtifactName({ purpose = "" } = {}) {
  const normalizedPurpose = sanitizeArtifactFileNamePart(purpose) || "unknown";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  return `harness-${normalizedPurpose}-${stamp}.md`;
}

export async function saveCapabilityOutputAsTransferArtifacts(
  ctx = {},
  {
    purpose = "",
    content = "",
    name = "",
    mimeType = "text/markdown",
    generationSource = "",
    domain = CAPABILITY_DOMAIN.PLANNING,
  } = {},
) {
  const runtime = ctx?.agentContext?.bindings?.runtime || null;
  const transferSemanticContent = runtime?.sharedTools?.semanticTransfer?.transferSemanticContent;
  const normalizedText = text(content);
  if (!normalizedText) return { transferEnvelopes: [] };
  const producerId = text(purpose);
  if (!producerId) throw new Error("harness_semantic_transfer_producer_required");
  const transferOperationId = randomUUID();
  try {
    const transfer = TRANSFER_BY_DOMAIN[domain];
    if (!transfer) throw new Error(`harness_semantic_transfer_domain_unregistered:${domain}`);
    const businessPoint =
      transfer.strategy === HARNESS_STRATEGIES.SUMMARY ? HARNESS_SUMMARY_BUSINESS_POINT : purpose;
    if (typeof transferSemanticContent === "function") {
      const staged = await transferSemanticContent({
        scenario: SCENARIOS.HARNESS,
        ...transfer,
        businessPoint,
        summary: "",
        detail: normalizedText,
        name: text(name) || buildCapabilityArtifactName({ purpose }),
        mimeType: text(mimeType) || "text/markdown",
        attachmentSource: ATTACHMENT_SOURCE.MODEL,
        generationSource: String(generationSource || purpose || "harness_capability_output").trim(),
        source: TRANSFER_SOURCE.PLUGIN,
        producer: { type: "plugin", id: `harness:${producerId}` },
        transferKey: transferOperationId,
        direction: "output",
        meta: {
          purpose: text(purpose),
        },
      });
      return normalizeTransferPayload(staged);
    }
    throw new Error("semantic transfer runtime is required for harness output");
  } catch (error) {
    appendCapabilityLog(ctx, {
      domain,
      event: SHARED_EVENTS.capabilityOutputAttachmentSaveFailed,
      detail: {
        purpose: text(purpose) || "unknown",
        error: String(error?.message || error || ""),
      },
    });
    throw error;
  }
}

export async function appendCapabilityModelTraceLog(
  ctx = {},
  { domain = "", purpose = "", pluginFlow = undefined, chain = undefined, response = null } = {},
) {
  const modelAttempts = Array.isArray(response?.execution?.attempts)
    ? response.execution.attempts
    : [];
  if (!modelAttempts.length) return false;
  const detail = {
    purpose: text(purpose) || undefined,
    pluginFlow: text(pluginFlow) || undefined,
    chain: text(chain) || undefined,
    modelAttempts,
  };
  const log = {
    traceId: randomUUID(),
    domain,
    event: SHARED_EVENTS.capabilityModelTrace,
    detail,
  };
  appendCapabilityLog(ctx, log);
  return true;
}
