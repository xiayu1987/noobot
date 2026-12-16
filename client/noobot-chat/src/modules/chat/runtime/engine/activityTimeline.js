/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { selectCanonicalActivityTimeline } from "@noobot/event-protocol/activity-timeline";
import { MESSAGE_EVENT_TYPE } from "@noobot/event-protocol/message-event";
import { text } from "@noobot/shared/value";

export function selectActivityTimelineLogs(message = {}) {
  return selectCanonicalActivityTimeline(message);
}

export function selectLatestAnalysisActivities(message = {}) {
  const timeline = selectCanonicalActivityTimeline(message);
  const latestModelAnalysis =
    timeline.findLast(
      (item) => item.eventType === MESSAGE_EVENT_TYPE.MODEL_ANALYSIS && text(item.text),
    ) || null;
  return {
    activityTimeline: timeline,
    activityTimelineCount: timeline.length,
    latestModelAnalysis,
  };
}
