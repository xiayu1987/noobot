/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { resolveMessageViewKey } from "@noobot/event-protocol/message-event";
import { toRaw } from "vue";
import { requireCommittedMessageTimestamp } from "@noobot/session-protocol";
import { sessionDisplayNextCursor } from "@noobot/session-protocol/session-reader";
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";
import { resolveTurnPresentationSource } from "../../../chat/runtime/engine/turnPresentation.js";
import {
  readMessageResources,
  readTurnArtifactResources,
} from "../../../chat/composables/message/sessionMessageResourceReader.js";

export const SESSION_DISPLAY_CONTROLLER = Symbol("sessionDisplayController");

function findRetainedRow(owner, message) {
  const key = resolveMessageViewKey(message);
  const row = owner.messages.find((item) => resolveMessageViewKey(item) === key);
  if (row !== undefined) return row;
  return owner.start.replayPresentations.find((item) => resolveMessageViewKey(item) === key);
}

function createRetainedContentReader(displayWindow, getAppliedWindow) {
  const contentRequests = new WeakMap();
  return function readMessageContent(presentation) {
    const message = resolveTurnPresentationSource(presentation);
    const requestKey = toRaw(message);
    if (message.contentState === "loaded") return Promise.resolve(true);
    const owner = getAppliedWindow(message.sessionId);
    if (owner === null) return Promise.resolve(false);
    const row = findRetainedRow(owner, message);
    if (row === undefined || row.contentReference !== message.contentReference)
      throw new Error("Message content does not belong to the active display snapshot");
    const reference = message.contentReference;
    const pending = contentRequests.get(requestKey);
    if (pending?.owner === owner && pending.row === row) return pending.promise;
    const job = { owner, row, promise: null };
    const isCurrent = () =>
      contentRequests.get(requestKey) === job &&
      getAppliedWindow(message.sessionId) === owner &&
      message.contentReference === reference;
    job.promise = Promise.resolve().then(async () => {
      try {
        if (!isCurrent()) return false;
        const content = await displayWindow.readMessageContent(row);
        if (content === undefined || !isCurrent() || message.contentState !== "loading")
          return false;
        Object.assign(message, { content, contentState: "loaded" });
        return true;
      } catch (error) {
        if (!isCurrent()) return false;
        if (message.contentState === "loading")
          Object.assign(message, { contentState: "error", contentError: error.message });
        throw error;
      } finally {
        finishContentRequest(contentRequests, requestKey, job, message);
      }
    });
    contentRequests.set(requestKey, job);
    Object.assign(message, { contentState: "loading", contentError: null });
    return job.promise;
  };
}

function finishContentRequest(requests, key, job, message) {
  if (requests.get(key) !== job) return;
  requests.delete(key);
  if (message.contentReference === job.row.contentReference && message.contentState === "loading")
    message.contentState = "unloaded";
}

function createResourceReader(readResourcePage, { message, start, accountId }) {
  return async (resource) => {
    const page = await readResourcePage(
      {
        sessionId: start.sessionId,
        snapshotCursor: start.snapshotCursor,
        message: {
          role: message.role,
          id: message.role === "user" ? message.messageUid : message.presentationMessageId,
          turnScopeId: message.turnScopeId,
        },
        resource,
        limit: QUANTITY_THRESHOLDS.sessionStorage.messageReadPageSize,
        maxBytes: LENGTH_THRESHOLDS.sessionStorage.messageReadBytes,
      },
      accountId,
    );
    if (page.generation !== start.generation)
      throw new Error("Resources do not belong to the retained display generation");
    return page;
  };
}

export function createSessionDisplayController({
  displayWindow,
  sessions,
  activeSessionId,
  makeViewMessage,
  readResourcePage,
  withLiveResourceSnapshot,
}) {
  const turnRequests = new WeakMap();

  function getAppliedWindow(sessionId) {
    if (activeSessionId.value !== sessionId) return null;
    const owner = displayWindow.getCurrent();
    const session = sessions.value.find((item) => item.sessionId === sessionId);
    return owner !== null && toRaw(session?.displaySnapshot) === owner.start ? owner : null;
  }

  function getMessageSnapshot(message) {
    const owner = getAppliedWindow(message.sessionId);
    return owner !== null && findRetainedRow(owner, message) !== undefined ? owner.start : null;
  }

  function getSnapshotFailure(sessionId) {
    return getAppliedWindow(sessionId)?.snapshotFailure ?? null;
  }

  async function loadHistory(readPage) {
    if (getAppliedWindow(activeSessionId.value) === null) return false;
    const window = await readPage();
    if (window === null || getAppliedWindow(window.start.sessionId) !== window) return false;
    const session = sessions.value.find((item) => item.sessionId === window.start.sessionId);
    if (session === undefined || toRaw(session.displaySnapshot) !== window.start) return false;
    const observed = new Map(
      session.messages.map((message) => [resolveMessageViewKey(message), message]),
    );
    const history = window.messages.map((row) => {
      const key = resolveMessageViewKey(row);
      const message = observed.get(key);
      observed.delete(key);
      return message ?? makeViewMessage(row, { sessionId: window.start.sessionId });
    });
    session.messages = [...history, ...observed.values()];
    session.hasOlderMessages = sessionDisplayNextCursor(window.page, "backward") !== null;
    session.hasNewerMessages = window.newerPage !== null && window.newerPage.nextCursor !== null;
    return true;
  }

  function getSessionGeneration(sessionId) {
    const session = sessions.value.find((item) => item.sessionId === sessionId);
    return session?.displaySnapshot?.generation ?? null;
  }

  function isPersistedMessage(message) {
    if (message.ts === undefined && !Object.hasOwn(message, "ts")) return false;
    requireCommittedMessageTimestamp(message);
    return true;
  }

  function resourceReader(message, start, accountId) {
    return createResourceReader(readResourcePage, { message, start, accountId });
  }

  function readRetainedTurn(owner, row) {
    if (!turnRequests.has(owner)) turnRequests.set(owner, new WeakMap());
    const requests = turnRequests.get(owner);
    const pending = requests.get(row);
    if (pending !== undefined) return pending;
    const request = displayWindow.readResources(owner, (start) =>
      readTurnArtifactResources(resourceReader(row, start, owner.access.accountId)),
    );
    requests.set(row, request);
    const clear = () => requests.delete(row);
    void request.then((value) => {
      if (value === null) clear();
    }, clear);
    return request;
  }

  function readArtifacts(message) {
    const owner = getAppliedWindow(message.sessionId);
    if (owner === null) return Promise.resolve(null);
    const row = findRetainedRow(owner, message);
    return row === undefined ? Promise.resolve(null) : readRetainedTurn(owner, row);
  }

  async function readResources(message, userId) {
    if (!Object.hasOwn(message, "contentReference") && message.turnPlaceholder !== true) {
      const source = resolveTurnPresentationSource(message);
      const session = sessions.value.find((item) => item.sessionId === message.sessionId);
      const requireOwner = () => {
        if (
          activeSessionId.value !== message.sessionId ||
          session === undefined ||
          !sessions.value.includes(session) ||
          !session.messages.includes(source)
        )
          throw new Error("Resource session has retired");
      };
      requireOwner();
      const result = await readMessageResources({
        message,
        userId,
        withResourceReader: (collect) =>
          withLiveResourceSnapshot(message.sessionId, userId, (start) => {
            requireOwner();
            const readPage = resourceReader(message, start, userId);
            const read = async (selection) => {
              requireOwner();
              const page = await readPage(selection);
              requireOwner();
              return page;
            };
            return collect({ read, readTurn: () => readTurnArtifactResources(read) });
          }),
      });
      requireOwner();
      return result;
    }
    const owner = getAppliedWindow(message.sessionId);
    if (owner === null) return null;
    const row = findRetainedRow(owner, message);
    if (row === undefined || row.contentReference !== message.contentReference)
      throw new Error("Resource body does not belong to the retained snapshot");
    const body = { ...row, content: message.content };
    return readMessageResources({
      message: body,
      userId,
      withResourceReader: async (collect) => {
        const turn = row.role === "assistant" ? await readRetainedTurn(owner, row) : null;
        return displayWindow.readResources(owner, (start) =>
          collect({
            read: resourceReader(row, start, owner.access.accountId),
            readTurn: () => turn,
          }),
        );
      },
    });
  }

  return {
    readMessageContent: createRetainedContentReader(displayWindow, getAppliedWindow),
    readResources,
    readArtifacts,
    loadOlder: () => loadHistory(displayWindow.loadOlder),
    loadNewer: () => loadHistory(displayWindow.loadNewer),
    getMessageSnapshot,
    getSnapshotFailure,
    getSessionGeneration,
    isPersistedMessage,
  };
}
