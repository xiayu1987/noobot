/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import { computed, effectScope, reactive } from "vue";
import { selectThinkingRoundTimeline } from "../../../../../src/modules/chat/composables/thinkingRoundTimeline.js";

function message(sessionId, turnScopeId, id) {
  return {
    sessionId,
    turnScopeId,
    role: "assistant",
    messageUid: id,
    activityTimeline: [],
    toolTimeline: [
      {
        key: `call:${id}`,
        toolCallId: id,
        tool: "read_file",
        args: {},
        call: { eventId: id, sequence: 1 },
      },
    ],
  };
}

describe("shared thinking round timeline", () => {
  it("shares the projection across panels and reacts after the first panel is released", () => {
    const messages = reactive([
      message("session", "turn", "first"),
      message("session", "turn", "second"),
    ]);
    const owner = effectScope();
    const first = owner.run(() => selectThinkingRoundTimeline(messages, messages[0]));
    const selected = computed(() => selectThinkingRoundTimeline(messages, messages[1]));
    const second = selected.value;
    expect(first).toBe(second);
    expect(first.facets.toolTimeline).toHaveLength(2);
    expect(first.facets.toolTimeline).toBe(second.facets.toolTimeline);
    owner.stop();
    messages[0].toolTimeline[0].success = true;
    messages[0].toolTimeline[0].resultEvent = { eventId: "result", sequence: 2 };
    expect(
      second.facets.toolTimeline.find((entry) => entry.toolCallId === "first").resultEvent.eventId,
    ).toBe("result");
    messages.push(message("session", "turn", "third"));
    expect(selected.value.members.value).toHaveLength(3);
    expect(selected.value.facets.toolTimeline).toHaveLength(3);
  });

  it("isolates sessions and preserves completed projections when another turn grows", () => {
    const messages = reactive([
      message("session", "turn", "first"),
      message("other-session", "turn", "other-session"),
      message("session", "other-turn", "other-turn"),
    ]);
    const round = selectThinkingRoundTimeline(messages, messages[0]);
    const members = round.members.value;
    const tools = round.facets.toolTimeline;
    messages.push(message("session", "other-turn", "new"));
    expect(selectThinkingRoundTimeline([...messages], messages[0])).toBe(round);
    expect(selectThinkingRoundTimeline(messages, messages[0])).toBe(round);
    expect(round.members.value).toBe(members);
    expect(round.facets.toolTimeline).toBe(tools);
    messages[2].toolTimeline.push(message("session", "other-turn", "later").toolTimeline[0]);
    expect(round.facets.toolTimeline).toBe(tools);
    expect(tools.map((entry) => entry.toolCallId)).toEqual(["first"]);
  });
});
