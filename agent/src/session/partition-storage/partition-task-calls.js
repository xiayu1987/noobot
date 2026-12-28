/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { MESSAGE_EVENT_TYPE } from "@noobot/event-protocol/message-event";

async function pendingTurns(tasks, { limit, readRanges }) {
  const groups = Map.groupBy(tasks, (task) => task.turnScopeId);
  const ids = [...groups.keys()];
  const pending = [];
  for (let index = 0; index < ids.length; index += limit) {
    const ranges = await readRanges(ids.slice(index, index + limit));
    enqueueTurns(pending, ranges, groups);
  }
  return pending.sort((left, right) => left.lastOrdinal - right.lastOrdinal);
}

function enqueueTurns(pending, ranges, groups) {
  for (const [id, range] of ranges) {
    if (!range?.eventCount) continue;
    const wanted = new Map(groups.get(id).map((task) => [task.toolCallId, task]));
    pending.push({ ...range, wanted });
  }
}

function takeCandidate(event, active) {
  const { identity, payload } = event.envelope;
  const turn = active.get(identity.turnScopeId);
  if (!turn || event.ordinal <= turn.removedThrough) return false;
  turn.eventCount -= 1;
  if (!turn.eventCount) active.delete(identity.turnScopeId);
  if (payload.eventType !== MESSAGE_EVENT_TYPE.TOOL_CALL_START) return false;
  const task = turn.wanted.get(payload.toolCallId);
  return (
    task &&
    task.sessionId === identity.sessionId &&
    task.toolName === payload.tool &&
    task.dialogProcessId === payload.dialogProcessId
  );
}

async function resolvePage(events, active, visible, found) {
  const candidates = [];
  const turns = new Map();
  for (const event of events) {
    const id = event.envelope.identity.turnScopeId;
    const turn = active.get(id);
    if (takeCandidate(event, active)) {
      turns.set(id, turn);
      candidates.push(event);
    }
  }
  if (!candidates.length) return;
  for (const {
    envelope: { identity, payload },
  } of await visible(candidates)) {
    const { wanted } = turns.get(identity.turnScopeId);
    const task = wanted.get(payload.toolCallId);
    if (!task) continue;
    found.set(task.taskId, payload.args);
    wanted.delete(task.toolCallId);
    if (!wanted.size) active.delete(identity.turnScopeId);
  }
}

export async function collectTaskCalls(tasks, source) {
  const pending = await pendingTurns(tasks, source);
  const active = new Map();
  const found = new Map();
  let end = 0;
  while (pending.length || (end > 0 && active.size)) {
    if (!active.size) end = pending.at(-1).lastOrdinal;
    const after = Math.max(0, end - source.limit);
    while (pending.length && pending.at(-1).lastOrdinal > after) {
      const turn = pending.pop();
      active.set(turn.turnScopeId, turn);
    }
    const events = await source.readPage(after, end);
    await resolvePage(events.reverse(), active, source.visible, found);
    end = after;
  }
  return found;
}
