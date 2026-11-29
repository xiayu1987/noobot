/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { computed } from "vue";
import { getMessageSessionId, getMessageTurnScopeId } from "../model/messageIdentity.js";
import { mergeToolTimelines, preferProjectedTaskCheck } from "../runtime/engine/toolTimeline.js";
import {
  mergeCanonicalActivityTimelines,
  selectMessageActivityTimeline,
} from "@noobot/event-protocol/activity-timeline";
import { projectThinkingDetailContentTimeline } from "@noobot/event-protocol/thinking-detail-content";
import {
  mergeThinkingToolEventWindows,
  selectMessageToolEvents,
  selectMessageToolTimeline,
} from "@noobot/event-protocol/tool-timeline";

const sessionTimelines = new WeakMap();
const roundProjections = new WeakMap();
const EMPTY_MESSAGES = Object.freeze([]);
const roundKey = (message) =>
  JSON.stringify([getMessageSessionId(message), getMessageTurnScopeId(message)]);

function createSessionTimelines(messages) {
  const membersByRound = computed(() => {
    const rounds = new Map();
    for (const message of messages) {
      const key = roundKey(message);
      if (!rounds.has(key)) rounds.set(key, []);
      rounds.get(key).push(message);
    }
    return rounds;
  });
  return (message) => {
    const key = roundKey(message);
    const current = membersByRound.value.get(key) || EMPTY_MESSAGES;
    if (!current.length) return null;
    const first = current[0];
    let projection = roundProjections.get(first);
    if (
      !projection ||
      projection.members.value.length !== current.length ||
      current.some((member, index) => member !== projection.members.value[index])
    ) {
      const members = computed(() => current);
      const tools = computed(() =>
        mergeToolTimelines(...members.value.map(selectMessageToolTimeline)),
      );
      const toolEvents = computed(() =>
        mergeThinkingToolEventWindows(...members.value.map(selectMessageToolEvents)),
      );
      const activities = computed(() =>
        mergeCanonicalActivityTimelines(...members.value.map(selectMessageActivityTimeline)),
      );
      const latestTaskCheck = computed(() =>
        members.value.reduce(
          (latest, member) => preferProjectedTaskCheck(latest, member.latestTaskCheck),
          undefined,
        ),
      );
      const content = computed(() =>
        projectThinkingDetailContentTimeline(members.value, activities.value),
      );
      projection = {
        members,
        facets: Object.freeze({
          get toolTimeline() {
            return tools.value;
          },
          get toolEvents() {
            return toolEvents.value;
          },
          get latestTaskCheck() {
            return latestTaskCheck.value;
          },
          get activityTimeline() {
            return activities.value;
          },
          get thinkingContentTimeline() {
            return content.value;
          },
        }),
      };
      roundProjections.set(first, projection);
    }
    return projection;
  };
}

export function selectThinkingRoundTimeline(messages, message) {
  let select = sessionTimelines.get(messages);
  if (!select) {
    select = createSessionTimelines(messages);
    sessionTimelines.set(messages, select);
  }
  return select(message);
}
