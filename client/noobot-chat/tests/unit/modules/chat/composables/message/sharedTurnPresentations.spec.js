/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import { effectScope, reactive } from "vue";
import { selectSharedTurnPresentations } from "../../../../../../src/modules/chat/runtime/engine/sharedTurnPresentations.js";
import { createTurnRuntimeRegistryState } from "../../../../../../src/modules/chat/runtime/run-state-machine/turnRuntimeRegistry.js";
import { createWorkflowNodeStateRegistry } from "../../../../../../src/modules/chat/stores/workflowEventOperations.js";

describe("shared turn presentation projection", () => {
  it("shares list and navigation projection after the first consumer stops", () => {
    const message = (turnScopeId, role = "assistant") => ({
      sessionId: "session-1",
      turnScopeId,
      role,
      content: "hello",
      presentationMessageId: `${role}-${turnScopeId}`,
      toolTimeline: [],
      attachments: [],
      activityTimeline: [],
    });
    const args = {
      activeSession: reactive({ sessionId: "session-1", messages: [message("turn-1")] }),
      workflowRegistry: reactive(createWorkflowNodeStateRegistry()),
      turnRuntimeRegistry: reactive(createTurnRuntimeRegistryState()),
    };
    const scope = effectScope();
    const first = scope.run(() => selectSharedTurnPresentations(args));
    expect(selectSharedTurnPresentations(args)).toBe(first);
    args.activeSession.messages[0].activityTimeline.push({ eventId: "delta", text: "analysis" });
    expect(selectSharedTurnPresentations(args)).toBe(first);
    scope.stop();
    args.activeSession.messages.push(message("turn-2", "user"));
    const updated = selectSharedTurnPresentations(args);
    expect(updated).not.toBe(first);
    expect(updated).toHaveLength(2);
    expect(selectSharedTurnPresentations(args)).toBe(updated);
  });
});
