/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { SESSION_EVENT } from "@noobot/agent-transport-protocol";
import { projectTaskSummary } from "@noobot/session-protocol";

export async function subscribeSessionEvents(session, scope, res) {
  let sequence;
  const queued = [];
  const send = (type, payload) => {
    if (res.destroyed) return;
    if (res.writableNeedDrain) return res.destroy();
    res.write(`${JSON.stringify({ sessionId: scope.sessionId, sequence, type, payload })}\n`);
  };
  const upsert = (task) => {
    if (sequence === undefined) return queued.push(task);
    sequence++;
    send(SESSION_EVENT.UPSERT, projectTaskSummary(task));
  };
  const subscription = await session.backgroundTasks({
    ...scope,
    onChange: upsert,
    onError: (error) => res.destroy(error),
  });
  if (res.destroyed) return subscription.unsubscribe();
  res.once("close", subscription.unsubscribe);
  res.setHeader("Content-Type", "application/x-ndjson");
  res.setHeader("Cache-Control", "no-store, no-transform");
  res.setHeader("X-Accel-Buffering", "no");
  sequence = subscription.sequence;
  send(SESSION_EVENT.SNAPSHOT, { tasks: subscription.tasks.map(projectTaskSummary) });
  subscription.pending.forEach(upsert);
  queued.forEach(upsert);
  queued.length = 0;
}
