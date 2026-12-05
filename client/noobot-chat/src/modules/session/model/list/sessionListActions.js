/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { SESSION_CALLER } from "@noobot/shared/session-caller";
import {
  buildSessionIdentityMap,
  findSessionByAnyId as findSessionByAnyIdInList,
  resolveSessionPrimaryId as resolveSessionPrimaryIdInList,
} from "../../../chat/model/sessionIdentity.js";
import {
  mapDisplaySnapshotToSession,
  mapSummaryEntryToSession,
  reconcileSessionObject,
  revokeMessagePreviewUrls,
} from "./sessionRecords.js";
import {
  removeSessionRuntime,
  sessionRuntimeId,
} from "../../../chat/runtime/run-state-machine/turnRuntimeRegistry.js";
import { clearSessionTurnUiStates } from "../../../chat/runtime/engine/turnUiStore.js";
import { requireFunctionDependencies, text } from "@noobot/shared/value";
import { isApiRequestError, readApiResponseEnvelope } from "@noobot/shared/request-error";
import {
  SESSION_SUMMARY_AVAILABILITY,
  compareSessionSummaries,
  requireSessionsSummaryPayload,
} from "@noobot/session-protocol/sessions-summary";
import { SESSION_ERROR_CODE } from "@noobot/session-protocol/errors";
import { observeServerClock } from "../../../chat/model/serverClock.js";

export function createSessionListActions({
  sessions,
  activeSessionId,
  loadingSessions,
  turnRuntimeRegistry,
  userId,
  authFetch,
  ensureConnected,
  getSessionsApi,
  deleteSessionApi,
  renameSessionApi,
  createConnectorPanelState,
  fetchSessionDetail,
  fetchRoutedSessionDetail,
  ownsReadableSnapshot,
  createLocalSession,
  refreshSessionConnectorsAsync,
  translate,
  notify,
}) {
  requireFunctionDependencies("createSessionListActions", {
    ensureConnected,
    getSessionsApi,
    deleteSessionApi,
    renameSessionApi,
    createConnectorPanelState,
    fetchSessionDetail,
    fetchRoutedSessionDetail,
    ownsReadableSnapshot,
    createLocalSession,
    refreshSessionConnectorsAsync,
    translate,
    notify,
  });

  async function selectSession(sessionId, options = {}) {
    const { force = false, requireFresh = false } = options;
    if (!sessionId) return;
    const target = findSessionByAnyIdInList(sessions.value, sessionId);
    if (!target) return;
    const targetPrimaryId = target.sessionId;
    const canReuseListState = !force && !requireFresh;
    if (target.isUnavailable === true) {
      notify({ type: "warning", message: target.unavailableReason.message });
      return;
    }
    if (
      canReuseListState &&
      targetPrimaryId === activeSessionId.value &&
      (target.isLocal || ownsReadableSnapshot(target))
    )
      return;
    activeSessionId.value = targetPrimaryId;
    if (target.isLocal) {
      refreshSessionConnectorsAsync(targetPrimaryId);
      return;
    }
    let detail;
    try {
      detail = await fetchSessionDetail(targetPrimaryId);
    } catch (error) {
      if (!isApiRequestError(error)) throw error;
      return;
    }
    if (detail === null || activeSessionId.value !== targetPrimaryId) return;
    refreshSessionConnectorsAsync(targetPrimaryId);
  }

  function reportSessionListRequestFailure(error) {
    notify({ type: "error", message: error.message });
    if (!sessions.value.length) createLocalSession();
    return false;
  }

  async function requestSessionListData() {
    try {
      return {
        status: "loaded",
        data: requireSessionsSummaryPayload(
          observeServerClock(
            await readApiResponseEnvelope(
              await getSessionsApi({ userId: userId.value }, { fetcher: authFetch }),
            ),
          ),
        ),
      };
    } catch (error) {
      if (!isApiRequestError(error)) throw error;
      return { status: "failed", failure: reportSessionListRequestFailure(error) };
    }
  }

  function buildNextSessionList({ data, existingSessionsById }) {
    const persistedSessionIds = new Set();
    const nextSessions = data.sessions
      .filter((sessionItem) => sessionItem.caller === SESSION_CALLER.USER)
      .sort(compareSessionSummaries)
      .map((sessionItem) => {
        const mappedSession = mapSummaryEntryToSession(sessionItem, { createConnectorPanelState });
        persistedSessionIds.add(mappedSession.sessionId);
        return reconcileSessionObject(
          mappedSession,
          existingSessionsById.get(mappedSession.sessionId),
        );
      });
    const retainedLocalSessions = sessions.value.filter(
      (session) => session.isLocal === true && !persistedSessionIds.has(session.sessionId),
    );
    return [...nextSessions, ...retainedLocalSessions];
  }

  function revokeReplacedSessionPreviews(existingSessionsById) {
    const nextSessionsById = buildSessionIdentityMap(sessions.value);
    for (const existingSession of existingSessionsById.values()) {
      const nextSession = nextSessionsById.get(existingSession.sessionId);
      if (nextSession && nextSession.messages === existingSession.messages) continue;
      revokeMessagePreviewUrls(existingSession.messages);
    }
  }

  async function resolveRequestedSessionDetail(requestedSessionId, initialActiveId) {
    if (
      !requestedSessionId ||
      activeSessionId.value !== initialActiveId ||
      findSessionByAnyIdInList(sessions.value, requestedSessionId)
    ) {
      return { status: "skipped" };
    }
    let detail;
    try {
      detail = await fetchRoutedSessionDetail(requestedSessionId, createRouteTarget);
    } catch (error) {
      if (!isApiRequestError(error)) throw error;
      if (error.serverErrorCode === SESSION_ERROR_CODE.SESSION_NOT_FOUND)
        return { status: "skipped" };
      notify({ type: "error", message: error.message });
      return { status: "failed", failure: false };
    }
    if (detail === null) return { status: "skipped" };
    return { status: "loaded", resolvedSessionId: detail.start.sessionId };
  }

  function createRouteTarget(snapshot) {
    return mapDisplaySnapshotToSession(snapshot, { createConnectorPanelState });
  }

  function resolveInitialSessionId(data, nextSessions) {
    const runningSummary = data.sessions
      .filter(
        (summary) =>
          summary.caller === SESSION_CALLER.USER &&
          summary.availability === SESSION_SUMMARY_AVAILABILITY.AVAILABLE &&
          summary.activeTurnScopeId !== "",
      )
      .sort(compareSessionSummaries)[0];
    return runningSummary === undefined ? nextSessions[0].sessionId : runningSummary.sessionId;
  }

  async function loadSessionList(preferredActiveId, { forceCurrentSessionRerender }) {
    const initialActiveId = activeSessionId.value;
    const requestedSessionId = text(preferredActiveId);

    const listResult = await requestSessionListData();
    if (listResult.status === "failed") return listResult.failure;

    const existingSessionsById = buildSessionIdentityMap(sessions.value);
    const optimisticSelection = existingSessionsById.get(activeSessionId.value);
    const wasLocal = optimisticSelection?.isLocal === true;
    const nextSessions = buildNextSessionList({
      data: listResult.data,
      existingSessionsById,
    });
    sessions.value.splice(0, sessions.value.length, ...nextSessions);
    revokeReplacedSessionPreviews(existingSessionsById);

    const requestedResult = await resolveRequestedSessionDetail(
      requestedSessionId,
      initialActiveId,
    );
    if (requestedResult.status === "failed") return requestedResult.failure;

    if (requestedResult.status === "loaded") {
      if (activeSessionId.value === requestedResult.resolvedSessionId)
        refreshSessionConnectorsAsync(requestedResult.resolvedSessionId);
      return true;
    }
    if (!sessions.value.length) {
      createLocalSession();
      return true;
    }
    const selectionChanged = activeSessionId.value !== initialActiveId;

    const selectionId = selectionChanged
      ? activeSessionId.value
      : requestedSessionId || activeSessionId.value;
    const retainedPrimaryId = findSessionByAnyIdInList(sessions.value, selectionId)
      ? resolveSessionPrimaryIdInList(sessions.value, selectionId)
      : "";
    if (
      !forceCurrentSessionRerender &&
      wasLocal &&
      retainedPrimaryId === activeSessionId.value &&
      findSessionByAnyIdInList(sessions.value, retainedPrimaryId) === optimisticSelection
    )
      return true;
    await selectSession(
      retainedPrimaryId || resolveInitialSessionId(listResult.data, nextSessions),
      {
        force: forceCurrentSessionRerender,
        requireFresh: forceCurrentSessionRerender,
      },
    );
    return true;
  }

  async function fetchSessions(preferredActiveId = "", options = {}) {
    const { silent = false, forceCurrentSessionRerender = false } = options;
    if (!ensureConnected()) return false;
    if (!silent) loadingSessions.value = true;
    try {
      return await loadSessionList(preferredActiveId, {
        forceCurrentSessionRerender,
      });
    } finally {
      if (!silent) loadingSessions.value = false;
    }
  }

  async function renameSession(sessionId = "", title = "") {
    const targetSessionId = text(sessionId);
    const normalizedTitle = text(title);
    if (!targetSessionId) return false;
    if (!normalizedTitle) {
      notify({ type: "warning", message: translate("common.sessionTitleRequired") });
      return false;
    }
    const targetSession = findSessionByAnyIdInList(sessions.value, targetSessionId);
    if (!targetSession) return false;
    if (targetSession.isUnavailable === true) {
      notify({ type: "warning", message: targetSession.unavailableReason.message });
      return false;
    }
    if (text(targetSession.title) === normalizedTitle) {
      notify({ type: "info", message: translate("common.sessionTitleUnchanged") });
      return false;
    }
    if (targetSession?.isLocal) {
      targetSession.title = normalizedTitle;
      return true;
    }
    if (!ensureConnected()) return false;
    const resolvedSessionId = String(targetSession.sessionId || targetSessionId).trim();
    await readApiResponseEnvelope(
      await renameSessionApi(
        { userId: userId.value, sessionId: resolvedSessionId, title: normalizedTitle },
        { fetcher: authFetch },
      ),
    );
    await fetchSessions(targetSessionId);
    return true;
  }

  async function deleteSession(sessionIds) {
    if (!Array.isArray(sessionIds)) {
      throw new TypeError("delete_session_ids_array_required");
    }
    const targetSessionIds = new Set(sessionIds.map((sessionId) => text(sessionId)));
    const targetSessions = sessions.value.filter((sessionItem) =>
      targetSessionIds.has(sessionItem.sessionId),
    );
    if (!targetSessions.length) return false;

    const remoteSessionIds = targetSessions
      .filter((sessionItem) => sessionItem.isLocal !== true)
      .map((sessionItem) => sessionItem.sessionId);
    if (remoteSessionIds.length) {
      if (!ensureConnected()) return false;
      await readApiResponseEnvelope(
        await deleteSessionApi(
          { userId: userId.value, sessionIds: remoteSessionIds },
          { fetcher: authFetch },
        ),
      );
    }

    for (const targetSession of targetSessions) {
      revokeMessagePreviewUrls(targetSession.messages);
      const runtimeSessionId = sessionRuntimeId(targetSession);
      removeSessionRuntime(turnRuntimeRegistry.value, runtimeSessionId);
      clearSessionTurnUiStates(runtimeSessionId);
    }
    const isDeletingActive = targetSessionIds.has(activeSessionId.value);
    const remainingSessions = sessions.value.filter(
      (sessionItem) => !targetSessionIds.has(sessionItem.sessionId),
    );
    sessions.value.splice(0, sessions.value.length, ...remainingSessions);

    if (remoteSessionIds.length) {
      await fetchSessions(
        isDeletingActive ? text(remainingSessions[0]?.sessionId) : activeSessionId.value,
      );
      return true;
    }
    if (!sessions.value.length) {
      createLocalSession();
    } else if (isDeletingActive) {
      await selectSession(sessions.value[0].sessionId, { force: true });
    }
    return true;
  }

  return {
    fetchSessions,
    selectSession,
    deleteSession,
    renameSession,
  };
}
