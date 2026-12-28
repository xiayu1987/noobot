/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { emitEvent } from "../../events/index.js";
import { resolveErrorDetails, resolveErrorMessage } from "../../shared/utils/error-utils.js";
import { classifyEngineError } from "./error-classifier.js";
import {
  resolveExecutionAbortMessage,
  resolveExecutionAbortReason,
} from "@noobot/session-protocol/execution-abort";
import { text } from "@noobot/shared/value";

function journalCauseDiagnostics(error) {
  const pending = [error.cause];
  const seen = new Set();
  const entries = [];
  while (pending.length && seen.size < 12) {
    const cause = pending.pop();
    if (!(cause instanceof Error) || seen.has(cause)) continue;
    seen.add(cause);
    const entry = {};
    if (typeof cause.code === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(cause.code))
      entry.code = cause.code;
    if (typeof cause.syscall === "string" && /^[a-z][a-z0-9_]{0,31}$/.test(cause.syscall))
      entry.syscall = cause.syscall;
    if (Number.isSafeInteger(cause.errno)) entry.errno = cause.errno;
    if (Object.keys(entry).length) entries.push(entry);
    if (cause instanceof AggregateError) pending.push(...cause.errors.slice(0, 12).reverse());
    pending.push(cause.cause);
  }
  return entries;
}

export function buildEngineErrorPayload({ error, abortSignal = null, metadata = {} } = {}) {
  const normalizedClassification = classifyEngineError(error, abortSignal);
  const details = resolveErrorDetails(error);
  const abortReason = resolveExecutionAbortReason({ error, abortSignal });

  const name = text(error?.name || error?.cause?.name);
  const message =
    normalizedClassification === "abort"
      ? resolveExecutionAbortMessage({ error, abortSignal })
      : resolveErrorMessage(error);

  return {
    classification: normalizedClassification,
    message,
    ...metadata,
    error: {
      classification: normalizedClassification,
      name: name || undefined,
      message,
      ...details,
      ...(error?.code === "SESSION_COMMIT_UNCERTAIN" && {
        journalCauses: journalCauseDiagnostics(error),
      }),
      ...(abortReason && { type: abortReason.type }),
      source: text(metadata?.source) || undefined,
    },
  };
}

export function handleEngineError({
  error,
  abortSignal = null,
  eventListener = null,
  event = "agent_error",
  metadata = {},
} = {}) {
  const payload = buildEngineErrorPayload({ error, abortSignal, metadata });
  emitEvent(eventListener, event, payload);
  return {
    classification: payload.classification,
    error,
    payload,
  };
}
