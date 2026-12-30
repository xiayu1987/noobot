/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomBytes } from "node:crypto";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { RUNTIME_EVENT_CATEGORIES, RUNTIME_EVENT_CHANNELS } from "@noobot/runtime-events";
import {
  validateInteractionAuthority,
  validateInteractionRequestPayload,
} from "@noobot/event-protocol";
import {
  registerPendingInteraction,
  rejectPendingInteractionsForTurn,
  unregisterPendingInteraction,
} from "./pending-interaction-registry.js";
import { isPlainObject, text, isFunction } from "@noobot/shared/value";

function normalizeInteractionTimeoutMs(
  timeoutMs,
  fallbackTimeoutMs = TIME_THRESHOLDS.service.userInteractionTimeoutMs,
) {
  const normalizedFallbackTimeoutMs =
    Number.isInteger(fallbackTimeoutMs) && fallbackTimeoutMs > 0
      ? fallbackTimeoutMs
      : TIME_THRESHOLDS.service.userInteractionTimeoutMs;
  const normalizedTimeoutMs = Number(timeoutMs);
  if (!Number.isInteger(normalizedTimeoutMs) || normalizedTimeoutMs <= 0) {
    return normalizedFallbackTimeoutMs;
  }
  return Math.min(normalizedTimeoutMs, normalizedFallbackTimeoutMs);
}

function normalizeInteractionAuthority(authority = {}) {
  const validation = validateInteractionAuthority(authority);
  if (!validation.valid) {
    throw new TypeError(`invalid user interaction authority: ${validation.errors.join(",")}`);
  }
  return validation.authority;
}

async function handleInteractionTimeout({
  requestItem,
  requestId,
  interactionId,
  interactionAuthority,
  effectiveTimeoutMs,
  translateText,
  getCurrentLocale,
  commitInteractionRequest,
  rejectInteraction,
}) {
  const error = new Error(translateText("ws.userInteractionTimeout", getCurrentLocale()));
  requestItem.recordLifecycle("service.websocket.interaction.failed", {
    interactionId,
    requestId,
    reason: "timeout",
    timeoutMs: effectiveTimeoutMs,
  });
  const terminalPayload = {
    ...requestItem.payload,
    lifecycle: "failed",
    resolvedBy: "system",
    interactionData: {
      ...(requestItem.payload?.interactionData || {}),
      reason: "timeout",
      error: { code: "user_interaction_timeout", message: error.message },
    },
    notification: {
      enabled: true,
      level: "error",
      title: "User interaction failed",
      content: error.message,
      data: { reason: "timeout" },
    },
  };
  try {
    await commitInteractionRequest({
      userId: interactionAuthority.session.userId,
      persistenceScope: interactionAuthority.persistenceScope,
      payload: terminalPayload,
    });
  } catch (commitError) {
    requestItem.recordLifecycle("service.websocket.interaction.terminalCommitFailed", {
      interactionId,
      requestId,
      reason: commitError?.message || "interaction_authority_commit_failed",
    });
    throw new AggregateError([commitError, error], "interaction timeout terminal commit failed", {
      cause: commitError,
    });
  }
  requestItem.recordLifecycle("service.websocket.interaction.terminalCommitted", {
    interactionId,
    requestId,
    lifecycle: "failed",
    reason: "timeout",
    timeoutMs: effectiveTimeoutMs,
  });
  rejectInteraction(error);
}

async function settleAfterLifecycleWrites(settlement, requestItem) {
  const [outcome] = await Promise.allSettled([settlement]);
  const writeErrors = (await Promise.all(requestItem.lifecycleWrites)).filter(Boolean);
  if (outcome.status === "rejected") {
    if (!writeErrors.length) throw outcome.reason;
    throw new AggregateError([outcome.reason, ...writeErrors], outcome.reason?.message, {
      cause: outcome.reason,
    });
  }
  if (writeErrors.length) {
    throw new AggregateError(writeErrors, "user interaction lifecycle write failed");
  }
  return outcome.value;
}

function createInteractionPayload(input, authority, requestId, effectiveTimeoutMs) {
  return {
    interactionId: text(input.interactionId),
    requestId,
    content: String(input.content || ""),
    fields: Array.isArray(input.fields) ? input.fields : [],
    dialogProcessId: authority.turn.dialogProcessId,
    requireEncryption: Boolean(input.requireEncryption),
    sessionId: authority.session.sessionId,
    parentSessionId: authority.session.parentSessionId,
    turnScopeId: authority.turn.turnScopeId,
    toolName: text(input.toolName),
    needConnectionInfo: Boolean(input.needConnectionInfo),
    connectorName: text(input.connectorName),
    connectorType: text(input.connectorType),
    interactionType: text(input.interactionType),
    lifecycle: text(input.lifecycle).toLowerCase() || "pending",
    resolvedBy: text(input.resolvedBy).toLowerCase(),
    notification: isPlainObject(input.notification) ? input.notification : {},
    timeoutMs: effectiveTimeoutMs,
    interactionData:
      input.interactionData && typeof input.interactionData === "object"
        ? input.interactionData
        : {},
  };
}

async function presentInteraction({ requestItem, presentation, signal, expiresAt, timeout }) {
  if (signal.aborted) return;
  if (Date.now() >= expiresAt) return timeout();
  const { requestId, interactionId, content } = requestItem.payload;
  try {
    const response = await presentation.present(
      { requestId, interactionId, content },
      expiresAt,
      signal,
    );
    if (!signal.aborted) requestItem.resolve(response);
  } catch (error) {
    if (signal.aborted && error === signal.reason) return;
    requestItem.recordLifecycle("service.websocket.interaction.displayFailed", {
      requestId,
      interactionId,
      reason: String(error?.message ?? error),
    });
    if (signal.aborted) requestItem.lifecycleWrites.push(Promise.resolve(error));
    else requestItem.reject(error, "display_failed");
  }
}

function startInteraction({
  payload,
  presentation,
  interactionAuthority,
  ownerUserId,
  writeInteractionLifecycle,
  commitInteractionRequest,
  translateText,
  getCurrentLocale,
  remember,
  forget,
}) {
  const { requestId, interactionId, sessionId, turnScopeId, timeoutMs } = payload;
  const settlement = Promise.withResolvers();
  const publication = Promise.withResolvers();
  const display = presentation ? new AbortController() : null;
  const expiresAt = Date.now() + timeoutMs;
  const cancel = () => requestItem.reject(new Error("ui_cancelled"));
  const commit = async (eventPayload) =>
    commitInteractionRequest({
      userId: interactionAuthority.session.userId,
      persistenceScope: interactionAuthority.persistenceScope,
      payload: eventPayload,
    });
  async function commitTerminal(lifecycle, interactionData) {
    await displayed;
    await commit({
      ...payload,
      lifecycle,
      resolvedBy: lifecycle === "resolved" ? "user" : "system",
      interactionData: { ...payload.interactionData, ...interactionData },
    });
  }
  const requestItem = {
    requestId,
    payload,
    ownerUserId,
    sessionId,
    turnScopeId,
    lifecycleWrites: [],
    recordLifecycle(event, data) {
      requestItem.lifecycleWrites.push(
        writeInteractionLifecycle(event, data, interactionAuthority).then(
          (result) => (result.ok ? null : result.error),
          (error) => error,
        ),
      );
    },
    resolve(response) {
      if (Date.now() >= expiresAt) timeout();
      else if (presentation && typeof response?.confirmed !== "boolean")
        requestItem.reject(new Error("invalid_confirmation"), "invalid_confirmation");
      else if (finishPending()) {
        requestItem.recordLifecycle("service.websocket.interaction.resolved", {
          interactionId,
          requestId,
        });
        if (presentation) {
          const { confirmed } = response;
          settlement.resolve(commitTerminal("resolved", { confirmed }).then(() => ({ confirmed })));
        } else settlement.resolve(publication.promise.then(() => response));
      }
      return result;
    },
    reject(error, reason = "cancelled") {
      if (!beginRejection()) return;
      if (presentation)
        commitTerminal("failed", { reason }).then(
          () => settlement.reject(error),
          settlement.reject,
        );
      else settlement.reject(error);
    },
  };
  function finishPending() {
    if (!unregisterPendingInteraction(requestItem)) return false;
    clearTimeout(timer);
    display?.abort();
    presentation?.signal.removeEventListener("abort", cancel);
    return true;
  }
  function beginRejection() {
    if (!finishPending()) return false;
    if (!presentation) forget();
    return true;
  }
  function timeout() {
    if (!beginRejection()) return;
    void displayed
      .then(() =>
        handleInteractionTimeout({
          requestItem,
          requestId,
          interactionId,
          interactionAuthority,
          effectiveTimeoutMs: timeoutMs,
          translateText,
          getCurrentLocale,
          commitInteractionRequest,
          rejectInteraction: settlement.reject,
        }),
      )
      .catch(settlement.reject);
  }

  registerPendingInteraction(requestItem);
  const settled = settleAfterLifecycleWrites(settlement.promise, requestItem);
  const result = presentation ? settled.finally(forget) : settled;
  remember(result);
  const timer = setTimeout(timeout, timeoutMs);
  const displayed = presentation
    ? publication.promise.then(() =>
        presentInteraction({
          requestItem,
          presentation,
          signal: display.signal,
          expiresAt,
          timeout,
        }),
      )
    : publication.promise;
  void displayed.catch(requestItem.reject);
  requestItem.recordLifecycle("service.websocket.interaction.timeoutScheduled", {
    interactionId,
    requestId,
    timeoutMs,
  });
  requestItem.recordLifecycle("service.websocket.interaction.registered", {
    interactionId,
    requestId,
  });
  if (presentation) {
    presentation.signal.addEventListener("abort", cancel, { once: true });
    if (presentation.signal.aborted) cancel();
  }
  publication.resolve(commit(payload));
  return result;
}

export function createUserInteractionBridge({
  ownerUserId,
  commitInteractionRequest,
  writeRuntimeEvent,
  translateText,
  getCurrentLocale = () => "",
  interactionTimeoutMs = TIME_THRESHOLDS.service.userInteractionTimeoutMs,
} = {}) {
  const interactionOwnerUserId = text(ownerUserId);
  if (!interactionOwnerUserId) throw new TypeError("ownerUserId is required");
  if (!isFunction(commitInteractionRequest)) {
    throw new TypeError("commitInteractionRequest is required");
  }
  if (!isFunction(writeRuntimeEvent)) {
    throw new TypeError("writeRuntimeEvent is required");
  }
  const interactionRequestsByIdentity = new Map();
  const writeInteractionLifecycle = async (event, data, authority) =>
    writeRuntimeEvent({
      scope: "session",
      source: "service",
      channel: RUNTIME_EVENT_CHANNELS.DIRECT,
      category: RUNTIME_EVENT_CATEGORIES.INTERACTION,
      event,
      userId: authority.session.userId,
      sessionId: authority.session.sessionId,
      persistenceScope: authority.persistenceScope,
      dialogProcessId: authority.turn.dialogProcessId,
      turnScopeId: authority.turn.turnScopeId,
      data,
    });
  const rejectTurnInteractions = ({ sessionId = "", turnScopeId = "" } = {}, error) =>
    rejectPendingInteractionsForTurn(
      { ownerUserId: interactionOwnerUserId, sessionId, turnScopeId },
      error,
    );

  const userInteractionBridge = {
    requestUserInteraction: (input = {}) => {
      const interactionAuthority = normalizeInteractionAuthority(input.authority);
      const { interactionId = "", timeoutMs = undefined } = input;
      const normalizedInteractionId = text(interactionId);
      const normalizedSessionId = interactionAuthority.session.sessionId;
      const interactionIdentityKey = normalizedInteractionId
        ? JSON.stringify([
            interactionAuthority.session.userId,
            normalizedSessionId,
            interactionAuthority.turn.turnScopeId,
            interactionAuthority.turn.dialogProcessId,
            normalizedInteractionId,
          ])
        : "";
      const existing = interactionRequestsByIdentity.get(interactionIdentityKey);
      if (existing) return existing;

      const requestId = randomBytes(12).toString("hex");
      const effectiveTimeoutMs = normalizeInteractionTimeoutMs(timeoutMs, interactionTimeoutMs);
      const payload = createInteractionPayload(
        input,
        interactionAuthority,
        requestId,
        effectiveTimeoutMs,
      );
      const validation = validateInteractionRequestPayload(payload);
      if (!validation.valid)
        return Promise.reject(
          new Error(`invalid interaction request: ${validation.errors.join(",")}`),
        );

      const { presentation } = input;
      if (
        presentation &&
        (!isFunction(presentation.present) || !(presentation.signal instanceof AbortSignal))
      )
        return Promise.reject(new TypeError("invalid interaction presentation"));
      return startInteraction({
        payload,
        presentation,
        interactionAuthority,
        ownerUserId: interactionOwnerUserId,
        writeInteractionLifecycle,
        commitInteractionRequest,
        translateText,
        getCurrentLocale,
        remember(result) {
          if (interactionIdentityKey)
            interactionRequestsByIdentity.set(interactionIdentityKey, result);
        },
        forget: () => interactionRequestsByIdentity.delete(interactionIdentityKey),
      });
    },
  };

  return { userInteractionBridge, rejectTurnInteractions };
}
