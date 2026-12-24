/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { resolveTurnTerminalStateApi } from "../../../infrastructure/api/chat/chatApi.js";
import { isTerminalTurnEvent, validateTurnTerminalResolution } from "@noobot/session-protocol";
import { SESSION_RUN_EVENT } from "./run-state-machine/constants.js";
import { terminalResolutionMetadata } from "./terminalResolutionMetadata.js";
import { text as clean, requireFunctionDependencies } from "@noobot/shared/value";
import { isApiRequestError } from "@noobot/shared/request-error";

const HTTP_TOO_MANY_REQUESTS = 429;
const TERMINAL_RESOLUTION_FAILURE_COOLDOWN_MS = 1000;

function keyOf(userId, sessionId, turnScopeId) {
  return `${clean(valueOf(userId))}::${clean(sessionId)}::${clean(turnScopeId)}`;
}

function valueOf(input) {
  return input && typeof input === "object" && "value" in input ? input.value : input;
}

function versionOf(input = {}) {
  const metadata = terminalResolutionMetadata(input);
  return {
    revision: metadata.revision,
    sequence: metadata.sequence,
    completionCommitId: metadata.completionCommitId,
    summaryVersion: metadata.summaryVersion,
  };
}

function compareVersion(left = {}, right = {}) {
  const leftCommit = clean(left.completionCommitId);
  const rightCommit = clean(right.completionCommitId);
  if (leftCommit && rightCommit && leftCommit !== rightCommit) return null;
  if (
    left.summaryVersion != null &&
    right.summaryVersion != null &&
    left.summaryVersion !== right.summaryVersion
  ) {
    return left.summaryVersion > right.summaryVersion ? 1 : -1;
  }
  const comparisons = [];
  for (const field of ["revision", "sequence"]) {
    const a = left[field];
    const b = right[field];
    if (a == null || b == null) continue;
    if (a !== b) comparisons.push(a > b ? 1 : -1);
  }
  if (comparisons.includes(1) && comparisons.includes(-1)) return null;
  return comparisons[0] || 0;
}

function hasVersion(input = {}) {
  return (
    input.revision != null ||
    input.sequence != null ||
    input.summaryVersion != null ||
    Boolean(clean(input.completionCommitId))
  );
}

function maxVersion(left = {}, right = {}) {
  if (!hasVersion(left)) return right;
  if (!hasVersion(right)) return left;
  const comparison = compareVersion(left, right);
  return comparison === 1 ? left : right;
}

function isTerminalNotification(event = {}) {
  return (
    event?.type === SESSION_RUN_EVENT.BACKEND_TURN_LIFECYCLE &&
    isTerminalTurnEvent(clean(event.eventType).toLowerCase())
  );
}

export function createTerminalResolutionCoordinator({
  userId = "",
  fetcher,
  applyTurnTerminalResolution,
  onDiscovery = () => {},
  maxRetries = 3,
  onUnresolved = () => {},
  onTrace = () => {},
} = {}) {
  requireFunctionDependencies("createTerminalResolutionCoordinator", {
    fetcher,
    applyTurnTerminalResolution,
  });
  const entries = new Map();
  let requestSequence = 0;
  let disposed = false;
  const trace = (event, details) => {
    try {
      onTrace(event, details);
    } catch (error) {
      console.warn(`[noobot:terminal-resolution] trace failed for ${event}`, error);
    }
  };

  const getEntry = (key) => {
    let entry = entries.get(key);
    if (!entry) {
      entry = {
        sessionId: "",
        turnScopeId: "",
        inFlight: null,
        timer: null,
        targetVersion: {},
        resolvedVersion: null,
        resolvedResult: null,
        exhaustedVersion: null,
        exhaustedResult: null,
        cooldownUntil: 0,
        cooldownResult: null,
        generation: 0,
      };
      entries.set(key, entry);
    }
    return entry;
  };

  const traceCache = (identity, decision, extra = {}) =>
    trace("stateMachine.terminal.cache", { ...identity, decision, ...extra });

  const readResolvedCache = (entry, requestedVersion, identity) => {
    const comparison = compareVersion(requestedVersion, entry.resolvedVersion || {});
    if (!entry.resolvedResult || comparison === null || comparison > 0) return null;
    const cached = entry.resolvedResult;
    traceCache(identity, "resolved", {
      applied: cached?.applied === true,
      reason: cached?.reason || "",
    });
    return Promise.resolve(cached);
  };

  const readExhaustedCache = (entry, requestedVersion, identity) => {
    const comparison = compareVersion(requestedVersion, entry.exhaustedVersion || {});
    if (!entry.exhaustedResult || comparison === null || comparison > 0) return null;
    traceCache(identity, "exhausted", { reason: entry.exhaustedResult?.reason || "" });
    return Promise.resolve(entry.exhaustedResult);
  };

  const readCachedResult = (entry, requestedVersion, identity) => {
    if (entry.cooldownUntil > Date.now()) {
      traceCache(identity, "cooldown", { reason: entry.cooldownResult?.reason || "" });
      return Promise.resolve(entry.cooldownResult);
    }
    if (entry.cooldownUntil) {
      entry.cooldownUntil = 0;
      entry.cooldownResult = null;
    }
    const cached =
      readResolvedCache(entry, requestedVersion, identity) ||
      readExhaustedCache(entry, requestedVersion, identity);
    if (cached) return cached;
    if (entry.inFlight) {
      traceCache(identity, "in_flight");
      return entry.inFlight;
    }
    if (entry.timer) {
      traceCache(identity, "retry_timer");
      return entry.timer.promise;
    }
    return null;
  };

  const resolve = (sessionId, turnScopeId, options = {}) => {
    const session = clean(sessionId);
    const scope = clean(turnScopeId);
    if (!session || !scope) {
      trace("stateMachine.terminal.skipped", {
        sessionId: session,
        turnScopeId: scope,
        reason: "missing_turn_identity",
      });
      return Promise.resolve({ applied: false, reason: "missing_turn_identity" });
    }
    if (disposed) {
      trace("stateMachine.terminal.skipped", {
        sessionId: session,
        turnScopeId: scope,
        reason: "terminal_resolution_disposed",
      });
      return Promise.resolve({ applied: false, reason: "terminal_resolution_disposed" });
    }
    const key = keyOf(userId, session, scope);
    const entry = getEntry(key);
    entry.sessionId = session;
    entry.turnScopeId = scope;
    const requestedVersion = versionOf(options);
    onDiscovery({
      sessionId: session,
      turnScopeId: scope,
      source: options.source || "unknown",
      revision: Number(requestedVersion.revision || 0),
      sequence: Number(requestedVersion.sequence || 0),
      summaryVersion: Number(requestedVersion.summaryVersion || 0),
    });
    entry.targetVersion = maxVersion(entry.targetVersion, requestedVersion);

    if (options.force === true) {
      entry.exhaustedVersion = null;
      entry.exhaustedResult = null;
      entry.cooldownUntil = 0;
      entry.cooldownResult = null;
    }

    const identity = { sessionId: session, turnScopeId: scope };
    const cached = readCachedResult(entry, requestedVersion, identity);
    if (cached) return cached;

    const retry = Number(options.retry || 0);
    const commandId =
      clean(options.commandId) ||
      `terminal-resolution:${Date.now().toString(36)}:${(++requestSequence).toString(36)}`;
    const generation = ++entry.generation;

    const followUp = (extra = {}) =>
      resolve(session, scope, {
        ...extra,
        commandId,
        source: options.source || "terminal_resolution_retry",
        ...entry.targetVersion,
      });

    const traceFetchResult = (response) => {
      const turn = response?.turn;
      trace("stateMachine.terminal.fetch.result", {
        ...identity,
        resolved: response?.resolved === true,
        retryable: response?.retryable === true,
        reason: response?.reason || "",
        revision: turn?.revision ?? null,
        sequence: turn?.sequence ?? null,
        terminalState: turn?.state || "",
        responseSessionId: clean(response?.sessionId),
        responseTurnScopeId: clean(response?.turnScopeId),
      });
    };

    const traceApplyResult = (result) => {
      const projection = result?.subSessionEffect?.subSessionProjection;
      trace("stateMachine.terminal.apply", {
        ...identity,
        applied: result?.applied === true,
        retryable: result?.retryable === true,
        reason: result?.reason || "",
        state: result?.turn?.displayState || result?.turn?.state || "",
        terminal: result?.turn?.terminal || null,
        projectionApplied: projection?.applied === true,
        projectionReason: projection?.reason || "",
      });
    };

    const settleResolvedResponse = (response) => {
      if (generation !== entry.generation || disposed) {
        return { applied: false, reason: "terminal_resolution_cancelled" };
      }
      const result = applyTurnTerminalResolution(response);
      traceApplyResult(result);
      if (generation !== entry.generation) return result;
      entry.resolvedVersion = versionOf(response.turn);
      entry.resolvedResult = result;
      entry.exhaustedVersion = null;
      entry.exhaustedResult = null;
      if (result.applied !== true) return result;
      const pendingComparison = compareVersion(entry.targetVersion, entry.resolvedVersion);
      if (pendingComparison !== 1 && pendingComparison !== null) return result;
      if (entry.inFlight === request) entry.inFlight = null;
      return followUp();
    };

    const scheduleRetry = (response) => {
      const delay = response.retryAfterMs;
      trace("stateMachine.terminal.retry", { ...identity, retry: retry + 1, delayMs: delay });
      let timerId;
      let resolveRetryPromise;
      const retryPromise = new Promise((resolveRetry) => {
        resolveRetryPromise = resolveRetry;
        timerId = setTimeout(() => {
          if (entry.timer?.id === timerId) entry.timer = null;
          if (entry.inFlight === request) entry.inFlight = null;
          resolveRetry(followUp({ retry: retry + 1 }));
        }, delay);
      });
      const timer = {
        id: timerId,
        promise: retryPromise,
        cancel(reason) {
          clearTimeout(timerId);
          if (entry.timer === timer) entry.timer = null;
          resolveRetryPromise({ applied: false, reason });
        },
      };
      entry.timer = timer;
      return retryPromise;
    };

    const settleUnresolved = (response) => {
      const result = {
        applied: false,
        reason: response.reason,
        response,
      };
      if (response.retryable !== true || retry >= maxRetries) {
        entry.exhaustedVersion = { ...entry.targetVersion };
        entry.exhaustedResult = result;
      }
      return result;
    };

    const settleInvalidResponse = (response, errors) => {
      const result = { applied: false, reason: "invalid_terminal_resolution", errors, response };
      trace("stateMachine.terminal.fetch.invalid", { ...identity, errors });
      if (generation === entry.generation) {
        entry.exhaustedVersion = { ...entry.targetVersion };
        entry.exhaustedResult = result;
      }
      return result;
    };

    const settleResponse = (response) => {
      if (generation !== entry.generation || disposed) {
        return { applied: false, reason: "terminal_resolution_cancelled" };
      }
      traceFetchResult(response);
      const validation = validateTurnTerminalResolution(response);
      if (!validation.valid) return settleInvalidResponse(response, validation.errors);
      if (response.resolved === true) return settleResolvedResponse(response);
      onUnresolved({ ...identity, response, retry });
      if (response.retryable === true && retry < maxRetries && !disposed) {
        return scheduleRetry(response);
      }
      return settleUnresolved(response);
    };

    const settleFetchError = (error) => {
      if (!isApiRequestError(error)) throw error;
      const status = error.status;
      const rateLimited = status === HTTP_TOO_MANY_REQUESTS;
      const retryAfterMs = rateLimited
        ? error.retryAfterMs
        : TERMINAL_RESOLUTION_FAILURE_COOLDOWN_MS;
      const result = {
        applied: false,
        reason: rateLimited ? "terminal_resolution_rate_limited" : "terminal_resolution_failed",
        retryable: false,
        retryAfterMs,
        error,
      };
      trace("stateMachine.terminal.fetch.failed", {
        ...identity,
        status,
        reason: result.reason,
        retryAfterMs,
      });
      if (generation === entry.generation) {
        entry.cooldownUntil = Date.now() + retryAfterMs;
        entry.cooldownResult = result;
      }
      return result;
    };

    trace("stateMachine.terminal.fetch.start", {
      ...identity,
      source: options.source || "unknown",
      retry,
      revision: Number(requestedVersion.revision || 0),
      sequence: Number(requestedVersion.sequence || 0),
    });
    const request = Promise.resolve()
      .then(() =>
        resolveTurnTerminalStateApi(
          { userId: valueOf(userId), ...identity, commandId },
          { fetcher },
        ),
      )
      .then(settleResponse, settleFetchError)
      .finally(() => {
        if (entry.inFlight === request) entry.inFlight = null;
      });
    entry.inFlight = request;
    return request;
  };

  const observe = (event = {}) => {
    if (!isTerminalNotification(event)) return null;
    return resolve(event.sessionId, event.turnScopeId, {
      commandId: event.commandId || "",
      source: "realtime_notification",
      ...versionOf(event),
    });
  };

  const invalidate = (sessionId, turnScopeId) => {
    const key = keyOf(userId, sessionId, turnScopeId);
    const entry = entries.get(key);
    if (entry) entry.generation += 1;
    entry?.timer?.cancel("terminal_resolution_invalidated");
    entries.delete(key);
  };

  const dispose = () => {
    disposed = true;
    for (const entry of entries.values()) {
      entry.generation += 1;
      entry.timer?.cancel("terminal_resolution_disposed");
    }
    entries.clear();
  };

  return { observe, resolve, invalidate, dispose };
}
