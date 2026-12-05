/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
const listeners = new Set();

export function notifySessionArtifactChange(sessionId) {
  for (const listener of listeners) listener(sessionId);
}

export function subscribeSessionArtifactChanges(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
