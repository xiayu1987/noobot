/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";
import { SessionPageReleaseError } from "@noobot/session-protocol/retained-session-page";

export function createSessionArtifactReader({ sessionId, readPage, release }) {
  let page = null;
  let pending = null;
  let closed = false;
  let failed = false;
  let failedReleaseCursor = null;
  let disposing = null;

  function next() {
    if (closed || failed)
      return Promise.reject(new Error("Artifact reader requires a new snapshot"));
    if (pending !== null) return pending;
    if (page !== null && page.nextCursor === null) return Promise.resolve(null);
    const request = {
      sessionId,
      cursor: page === null ? null : page.nextCursor,
      limit: QUANTITY_THRESHOLDS.sessionStorage.messageReadPageSize,
      maxBytes: LENGTH_THRESHOLDS.sessionStorage.messageReadBytes,
    };
    pending = (async () => {
      try {
        const result = await readPage(request, page);
        page = result.page;
        return closed ? null : page;
      } catch (error) {
        failed = true;
        if (error instanceof SessionPageReleaseError) failedReleaseCursor = error.cursor;
        page = null;
        throw error;
      } finally {
        pending = null;
      }
    })();
    return pending;
  }

  function dispose() {
    closed = true;
    if (disposing !== null) return disposing;
    disposing = (async () => {
      try {
        if (pending !== null) await Promise.allSettled([pending]);
        const cursor = failedReleaseCursor ?? page?.nextCursor;
        if (cursor != null) await release({ sessionId, cursor });
        failedReleaseCursor = null;
        page = null;
      } finally {
        disposing = null;
      }
    })();
    return disposing;
  }

  return { next, dispose };
}
