/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export function checkContinuity(previous, current, expirationMs) {
  if (
    current.observedAt <= previous.observedAt ||
    current.updatedAt < previous.updatedAt ||
    current.updatedAt > current.observedAt ||
    previous.updatedAt > previous.observedAt ||
    current.observedAt - previous.updatedAt >= expirationMs
  )
    throw new Error("Heartbeat continuity cannot be established");
}
