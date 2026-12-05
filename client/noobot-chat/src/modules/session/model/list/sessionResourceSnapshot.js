/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  getSessionDisplayPageApi,
  getSessionDisplayResourcesApi,
  releaseSessionDisplayPageApi,
} from "../../../../infrastructure/api/chat/chatApi.js";
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";
import { onScopeDispose, watch } from "vue";

async function releaseResourceSnapshot(scope, failure) {
  try {
    await releaseSessionDisplayPageApi(scope.request, { fetcher: scope.fetcher });
  } catch (error) {
    if (failure !== null)
      throw new AggregateError([failure, error], "Resource read and snapshot release failed");
    throw error;
  }
}

async function withSessionResourceSnapshot({ sessionId, userId, fetcher }, read) {
  const { page } = await getSessionDisplayPageApi(
    {
      userId,
      previous: null,
      request: {
        sessionId,
        direction: "backward",
        cursor: null,
        limit: QUANTITY_THRESHOLDS.sessionStorage.resourceSnapshotPageSize,
        maxBytes: LENGTH_THRESHOLDS.sessionStorage.messageReadBytes,
      },
    },
    { fetcher },
  );
  let failure = null;
  try {
    return await read(page);
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    await releaseResourceSnapshot(
      { request: { userId, request: { sessionId, cursor: page.snapshotCursor } }, fetcher },
      failure,
    );
  }
}

export function createSessionResourceAccess({ userId, activeSessionId, authFetch }) {
  let scope = {};
  const retire = () => {
    scope = {};
  };
  watch([userId, activeSessionId], retire, { flush: "sync" });
  onScopeDispose(retire);
  const fetcherFor = (accountId) => (url, options) => authFetch(url, options, accountId);
  return {
    readResourcePage: (request, accountId) =>
      getSessionDisplayResourcesApi(
        { userId: accountId, request },
        { fetcher: fetcherFor(accountId) },
      ),
    async withLiveResourceSnapshot(sessionId, accountId, read) {
      const owner = scope;
      const requireScope = () => {
        if (scope !== owner || userId.value !== accountId || activeSessionId.value !== sessionId)
          throw new Error("Resource scope has retired");
      };
      requireScope();
      const result = await withSessionResourceSnapshot(
        { sessionId, userId: accountId, fetcher: fetcherFor(accountId) },
        (page) => {
          requireScope();
          return read(page);
        },
      );
      requireScope();
      return result;
    },
  };
}
