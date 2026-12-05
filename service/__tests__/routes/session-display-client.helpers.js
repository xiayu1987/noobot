/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  getSessionDetailStartApi,
  getSessionDisplayPageApi,
  releaseSessionDisplayPageApi,
} from "../../../client/noobot-chat/src/infrastructure/api/chat/chatApi.js";

export const displayPageSelection = {
  cursor: null,
  direction: "backward",
  limit: 1,
  maxBytes: 4096,
};
export const displayStartSelection = {
  ...displayPageSelection,
  terminalLimit: 1,
  reconcileTurnScopeIds: [],
};
export function createDisplayPageTestClient(baseUrl, { userId, sessionId }, fetcher) {
  const request = (api, selection, previous) =>
    api(
      { userId, request: { ...selection, sessionId }, previous },
      {
        fetcher:
          fetcher ?? ((path, options) => fetch(`${baseUrl}${path.slice("/api".length)}`, options)),
      },
    );
  return {
    start: (reconcileTurnScopeIds = []) =>
      request(getSessionDetailStartApi, { ...displayStartSelection, reconcileTurnScopeIds }),
    next: (previous, cursor = previous.nextCursor, direction = displayPageSelection.direction) =>
      request(getSessionDisplayPageApi, { ...displayPageSelection, cursor, direction }, previous),
    release: (cursor) => request(releaseSessionDisplayPageApi, { cursor }),
  };
}
