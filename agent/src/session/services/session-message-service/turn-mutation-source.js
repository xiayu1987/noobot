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

export async function readTurnMutationSource(reader, event) {
  const [metadata, header, current, receipt, accepted, timing] = await readSnapshotFacts([
    () => reader.readMetadata(),
    () => reader.readLifecycleHead(),
    () => reader.readTurnState(event.turnScopeId),
    () => (event.commandId ? reader.readCommand(event.commandId) : null),
    () => reader.readFirstTurnMessage(event.turnScopeId),
    () => reader.readTurnTiming(event.turnScopeId),
  ]);
  const selected = new Map([[event.turnScopeId, current]]);
  const continuationOwner = current === null ? event : current;
  for (const scope of [
    header.activeTurnScopeId,
    continuationOwner.continuationSource?.turnScopeId,
    receipt?.turnScopeId,
  ]) {
    if (scope && !selected.has(scope)) selected.set(scope, await reader.readTurnState(scope));
  }
  return {
    ...metadata,
    messages: accepted?.role === "user" ? [accepted] : [],
    turnTimings: timing ? [timing] : [],
    sessionArtifactEvents: [],
    turnLifecycle: {
      ...header,
      turns: Object.fromEntries([...selected].filter(([, turn]) => turn !== null)),
      replacedTurns: {},
      commandReceipts: receipt ? [receipt] : [],
    },
  };
}
