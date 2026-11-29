/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
async function readSnapshotFacts(reads) {
  const results = await Promise.allSettled(reads.map((read) => Promise.resolve().then(read)));
  return results.map((result) => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  });
}

export async function readTurnMutationSource(reader, turnScopeId, materializesUserMessage) {
  if (!materializesUserMessage) {
    const { aggregateVersion } = await reader.readMetadata();
    return { aggregateVersion, current: null, userMessage: null };
  }
  const [{ aggregateVersion }, { current, firstMessage }] = await readSnapshotFacts([
    () => reader.readMetadata(),
    () => reader.readTurnWithFirstMessage(turnScopeId),
  ]);
  return {
    aggregateVersion,
    current,
    userMessage: firstMessage?.role === "user" ? firstMessage : null,
  };
}
