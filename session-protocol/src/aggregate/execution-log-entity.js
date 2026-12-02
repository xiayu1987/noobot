/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { text } from "@noobot/shared/value";
import { isCanonicalMessageTimestamp } from "../message-entity-contract.js";

export function normalizeExecutionLogEntity(executionLog) {
  if (!isCanonicalMessageTimestamp(executionLog?.ts)) {
    throw new TypeError("execution log requires canonical ISO ts");
  }
  const normalized = {
    userId: text(executionLog.userId),
    sessionId: text(executionLog.sessionId),
    parentSessionId: text(executionLog.parentSessionId),
    dialogProcessId: text(executionLog.dialogProcessId),
    turnScopeId: text(executionLog.turnScopeId),
    event: text(executionLog.event),
    category: text(executionLog.category),
    type: text(executionLog.type),
    data: executionLog.data && typeof executionLog.data === "object" ? executionLog.data : {},
    ts: executionLog.ts,
  };
  const keys = Object.keys(normalized);
  return Object.keys(executionLog).length === keys.length &&
    keys.every((key) => Object.hasOwn(executionLog, key) && executionLog[key] === normalized[key])
    ? executionLog
    : normalized;
}

export function bindExecutionLogIdentity(record, scope) {
  const keys = Object.keys(scope);
  for (const key of keys) {
    if (key !== "userId" && key !== "sessionId" && key !== "parentSessionId") {
      throw new TypeError("execution log scope contains an unsupported identity field");
    }
  }
  return keys.every((key) => record[key] === scope[key]) ? record : { ...record, ...scope };
}
