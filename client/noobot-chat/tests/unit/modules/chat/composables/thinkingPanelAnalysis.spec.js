/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import { ref } from "vue";
import { MESSAGE_EVENT_TYPE } from "@noobot/event-protocol/message-event";
import { createThinkingAnalysisProjection } from "../../../../../src/modules/chat/composables/thinkingPanelAnalysis.js";

function createProjection(messageItem) {
  return createThinkingAnalysisProjection({
    props: { messageItem },
    currentAnalysisProjection: ref({
      latestModelAnalysis: {
        eventId: "activity-1",
        text: "the streamed response",
      },
      latestGuidance: null,
      activityTimelineCount: 1,
    }),
    timelineMessage: (message) => message,
  });
}

describe("createThinkingAnalysisProjection", () => {
  it("keeps the previous analysis through whitespace-only tool drafts and their reset", () => {
    const previous = {
      activityId: "previous",
      activityKind: "main_model_analysis",
      eventId: "event-1",
      eventType: MESSAGE_EVENT_TYPE.MODEL_ANALYSIS,
      authority: "authoritative",
      authorityPosition: 1,
      sequence: 1,
      sequenceScopeId: "scope",
      sequenceDomain: "domain",
      timestamp: "2026-12-16T10:22:09.035Z",
      sessionId: "session",
      turnScopeId: "turn",
      presentationMessageId: "message",
      text: "previous analysis",
    };
    const draft = {
      ...previous,
      eventId: "event-2",
      activityId: "next",
      authorityPosition: null,
      text: " \n",
    };
    const projection = createProjection({});
    const latest = (...activityTimeline) =>
      projection.getLatestModelAnalysisLog({ activityTimeline });
    expect(latest(draft)).toBeNull();
    expect(latest(previous, draft)).toBe(previous);
    expect(latest(previous)).toBe(previous);
    draft.text += "new analysis";
    expect(latest(previous, draft)).toBe(draft);
  });

  it("keeps dedicated model analysis visible independently of final content", () => {
    const message = {};
    expect(createProjection(message).getLatestModelAnalysisLog(message)).toMatchObject({
      eventId: "activity-1",
    });
  });
});
