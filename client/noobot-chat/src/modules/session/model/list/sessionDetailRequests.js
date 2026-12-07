/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { thinkingDetailService } from "../../../../infrastructure/api/thinking/thinkingDetailService.js";
import { createSessionDisplayWindow } from "./sessionDisplayWindow.js";
import {
  getSessionDetailStartApi,
  getSessionDisplayPageApi,
  getSessionMessageContentPageApi,
  releaseSessionDisplayPageApi,
} from "../../../../infrastructure/api/chat/chatApi.js";
import { observeServerClock } from "../../../chat/model/serverClock.js";
import { findSessionByAnyId } from "../../../chat/model/sessionIdentity.js";
import { shallowRef, watch } from "vue";

function createDisplayAccess(accountId, authFetch) {
  const apiOptions = { fetcher: (url, options) => authFetch(url, options, accountId) };
  return {
    accountId,
    start: (request) => getSessionDetailStartApi({ userId: accountId, request }, apiOptions),
    readPage: (request, previous) =>
      getSessionDisplayPageApi({ userId: accountId, request, previous }, apiOptions),
    release: (request) => releaseSessionDisplayPageApi({ userId: accountId, request }, apiOptions),
    readContent: (selection) =>
      getSessionMessageContentPageApi({ userId: accountId, ...selection }, apiOptions),
  };
}

function runCommittedDetailEffect({
  window,
  candidate,
  activeSessionId,
  sessionItem,
  apply,
  report,
}) {
  const snapshot = candidate.start;
  void Promise.resolve()
    .then(() => {
      if (window.getCurrent() === candidate && activeSessionId.value === snapshot.sessionId)
        return apply({ sessionItem, snapshot });
    })
    .catch(report);
}

function sameDisplayRequest(previous, request) {
  return (
    previous !== null &&
    previous.target === request.target &&
    previous.identity === request.identity &&
    previous.selection === request.selection &&
    previous.createRouteTarget === request.createRouteTarget
  );
}

export function createSessionDetailRequests({
  userId,
  authFetch,
  sessions,
  activeSessionId,
  applySessionDetail,
  onSessionDetailApplied,
  onSessionDetailEffectFailure,
  resolveReconcileTurnScopeIds,
  resolveNavigationTurnScopeId = () => undefined,
  onRetirementFailure,
}) {
  const window = createSessionDisplayWindow({ onRetirementFailure });
  const pending = shallowRef(null);
  const failure = shallowRef(null);
  let selectionRevision = 0;

  function dispose() {
    pending.value = null;
    failure.value = null;
    return window.dispose();
  }

  watch(
    userId,
    () => {
      void dispose().catch(onRetirementFailure);
    },
    { flush: "sync" },
  );

  function fetchSessionDetail(sessionId, completionCommitId) {
    return requestDetail(sessionId, null, completionCommitId);
  }

  function fetchRoutedSessionDetail(sessionId, createRouteTarget) {
    return requestDetail(sessionId, createRouteTarget);
  }

  async function requestDetail(sessionId, createRouteTarget, completionCommitId) {
    const accountId = userId.value;
    const selection = selectionRevision;
    const target = findSessionByAnyId(sessions.value, sessionId);
    if (createRouteTarget === null && (activeSessionId.value !== sessionId || target === null))
      return null;
    if (createRouteTarget !== null && target !== null) return null;
    const reconcileTurnScopeIds = resolveReconcileTurnScopeIds(sessionId);
    const navigationTurnScopeId = resolveNavigationTurnScopeId(sessionId);
    const identity = JSON.stringify([
      accountId,
      sessionId,
      target?.aggregateVersion,
      target?.knownGeneration,
      reconcileTurnScopeIds,
      navigationTurnScopeId,
      completionCommitId,
    ]);
    const owner = { target, identity, sessionId, selection, createRouteTarget, request: null };
    if (sameDisplayRequest(pending.value, owner)) return pending.value.request;
    const ownsSelection = () =>
      pending.value === owner &&
      userId.value === accountId &&
      selectionRevision === selection &&
      resolveNavigationTurnScopeId(sessionId) === navigationTurnScopeId &&
      findSessionByAnyId(sessions.value, sessionId) === target;
    let published = false;
    const commitSnapshot = (candidate) => {
      if (!ownsSelection()) return null;
      const snapshot = candidate.start;
      if (snapshot.sessionId !== sessionId)
        throw new TypeError("Display session identity mismatch");
      const sessionItem = target === null ? createRouteTarget(snapshot) : target;
      observeServerClock({ serverNow: candidate.serverNow });
      if (!applySessionDetail(sessionItem, candidate)) return null;
      return () => {
        published = true;
        failure.value = null;
        if (target === null) {
          sessions.value.unshift(sessionItem);
          activeSessionId.value = snapshot.sessionId;
        }
        runCommittedDetailEffect({
          window,
          candidate,
          activeSessionId,
          sessionItem,
          apply: onSessionDetailApplied,
          report: onSessionDetailEffectFailure,
        });
      };
    };
    owner.request = window.refresh({
      sessionId,
      reconcileTurnScopeIds,
      navigationTurnScopeId,
      commitSnapshot,
      access: createDisplayAccess(accountId, authFetch),
    });
    pending.value = owner;
    try {
      return await owner.request;
    } catch (error) {
      if (!published && ownsSelection())
        failure.value = { target, sessionId, navigationTurnScopeId, error };
      throw error;
    } finally {
      if (pending.value === owner) pending.value = null;
    }
  }

  async function retireOtherSession(sessionId) {
    selectionRevision += 1;
    if (failure.value !== null && failure.value.sessionId !== sessionId) failure.value = null;
    if (
      (pending.value !== null && pending.value.sessionId !== sessionId) ||
      (window.getCurrent() !== null && window.getCurrent().start.sessionId !== sessionId)
    ) {
      await dispose();
    }
  }

  watch(
    activeSessionId,
    (sessionId) => void retireOtherSession(sessionId).catch(onRetirementFailure),
    { flush: "sync" },
  );

  function getStartFailure(sessionId) {
    const failed = failure.value;
    return failed !== null &&
      failed.sessionId === sessionId &&
      failed.navigationTurnScopeId === resolveNavigationTurnScopeId(sessionId) &&
      failed.target === findSessionByAnyId(sessions.value, sessionId)
      ? failed.error
      : null;
  }

  return {
    fetchSessionDetail,
    fetchRoutedSessionDetail,
    fetchThinkingDetail,
    releaseThinkingDetail,
    displayWindow: window,
    disposeSessionDisplay: dispose,
    isStarting: (sessionId) => pending.value?.sessionId === sessionId,
    getStartFailure,
  };
}

async function fetchThinkingDetail({
  userId: requestUserId,
  sessionId,
  dialogProcessId,
  turnScopeId,
  cursor = null,
  snapshot = null,
}) {
  return thinkingDetailService.getPage({
    userId: requestUserId,
    sessionId,
    dialogProcessId,
    turnScopeId,
    cursor,
    snapshot,
  });
}

async function releaseThinkingDetail({
  userId: requestUserId,
  sessionId,
  dialogProcessId,
  turnScopeId,
  cursor,
}) {
  return thinkingDetailService.release({
    userId: requestUserId,
    sessionId,
    dialogProcessId,
    turnScopeId,
    cursor,
  });
}
