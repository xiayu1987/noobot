/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  decideSessionMutationApplication,
  requireMessageDeleteResponse,
  requireTurnReplaceResponse,
} from "@noobot/session-protocol";
import { findSessionByAnyId } from "../../../chat/model/sessionIdentity.js";
import { hasCurrentSessionDetail } from "./sessionRecords.js";

export function createSessionMutationApplicator({ sessions, fetchSessionDetail }) {
  return async function applySessionMutation(input) {
    const response = Object.hasOwn(input, "turnReplacement")
      ? requireTurnReplaceResponse(input)
      : requireMessageDeleteResponse(input);
    const target = findSessionByAnyId(sessions.value, response.sessionId);
    if (!target) return false;
    const decision = decideSessionMutationApplication({
      sessionId: response.sessionId,
      projection: response.projection,
      appliedGeneration: hasCurrentSessionDetail(target) ? target.displaySnapshot.generation : null,
      knownGeneration: target.knownGeneration,
      currentGeneration: response.generation,
    });
    if (decision.action === "unchanged") return true;
    target.knownGeneration = decision.requiredGeneration;
    await fetchSessionDetail(response.sessionId);
    if (findSessionByAnyId(sessions.value, response.sessionId) !== target) return false;
    return hasCurrentSessionDetail(target);
  };
}
