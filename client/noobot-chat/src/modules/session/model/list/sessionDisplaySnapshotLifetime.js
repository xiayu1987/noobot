/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export function createDisplaySnapshotLifetime() {
  const retired = new Set();

  function trackRead(owner, read) {
    const request = Promise.resolve()
      .then(read)
      .finally(() => owner.reads.delete(request));
    owner.reads.add(request);
    return request;
  }

  function releaseSnapshot(owner) {
    if (owner.releasing === null && !owner.cursorReleased) {
      owner.releasing = (async () => {
        await Promise.allSettled(owner.reads);
        const { sessionId, snapshotCursor } = owner.start;
        await owner.access.release({ sessionId, cursor: snapshotCursor });
        owner.cursorReleased = true;
      })().finally(() => {
        owner.releasing = null;
      });
    }
    return owner.releasing;
  }

  async function invalidateSnapshot(owner, error) {
    owner.snapshotFailure ??= error;
    try {
      await releaseSnapshot(owner);
    } catch (releaseError) {
      throw new AggregateError(
        [error, releaseError],
        "Display snapshot invalidation and release failed",
      );
    }
    throw error;
  }

  function deferRetirement(owner) {
    if (owner !== null) retired.add(owner);
  }

  async function retire(owner) {
    deferRetirement(owner);
    await releaseSnapshot(owner);
    retired.delete(owner);
  }

  async function drainRetired() {
    const results = await Promise.allSettled([...retired].map(retire));
    const failures = results
      .filter((result) => result.status === "rejected")
      .map((result) => result.reason);
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1)
      throw new AggregateError(failures, "Display snapshot retirement failed");
  }

  return { trackRead, releaseSnapshot, invalidateSnapshot, deferRetirement, retire, drainRetired };
}
