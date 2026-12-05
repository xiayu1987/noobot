/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

export const SESSION_PAGE_CURSOR_OWNERSHIP = Object.freeze({
  fromRequest: (request) => request.cursor ?? null,
  fromResponse: (page) => page?.nextCursor,
});

export class SessionPageReleaseError extends AggregateError {
  constructor(cursor, requestError, releaseError) {
    super([requestError, releaseError], "Session page request and snapshot release failed", {
      cause: requestError,
    });
    this.cursor = cursor;
  }
}

export async function readRetainedSessionPage({
  cursor,
  receive,
  accept,
  release,
  ownedCursor = SESSION_PAGE_CURSOR_OWNERSHIP.fromResponse,
}) {
  let releaseCursor = cursor;
  try {
    const { page, ...metadata } = await receive();
    releaseCursor ??= ownedCursor(page);
    return await accept(page, metadata);
  } catch (error) {
    if (releaseCursor != null) await releaseFailedPage(release, releaseCursor, error);
    throw error;
  }
}

async function releaseFailedPage(release, cursor, error) {
  try {
    await release(cursor);
  } catch (releaseError) {
    throw new SessionPageReleaseError(cursor, error, releaseError);
  }
}
