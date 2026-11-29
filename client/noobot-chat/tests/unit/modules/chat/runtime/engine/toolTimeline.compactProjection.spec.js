/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import {
  selectCompletedToolArtifacts,
  selectThinkingToolEvents,
  selectToolTimelineLogs,
} from "../../../../../../src/modules/chat/runtime/engine/toolTimeline.js";

const compactServerTimelineEntry = {
  key: "call:tc-1",
  toolCallId: "tc-1",
  tool: "read_file",
  status: "completed",
  success: true,
  call: { eventId: "e-1", sequence: 1, summary: "read_file · a.txt" },
  resultEvent: { eventId: "e-2", sequence: 2, summary: "read_file · a.txt" },
};

describe("toolTimeline compact projection", () => {
  it("hydrates each return by event identity when a call has multiple returns", () => {
    const toolEvents = ["first", "second"].map((name, index) => ({
      eventId: `result-${name}`,
      eventType: "tool_call_end",
      toolCallId: "same-call",
      tool: "execute_script",
      success: true,
      sequence: index + 1,
      result: { ok: true, stdout: name },
    }));
    const message = {
      toolEvents: toolEvents.map(({ result: _result, ...event }) => ({
        ...event,
        summary: "execute_script",
      })),
    };
    const detail = {
      toolEvents,
      get toolTimeline() {
        throw new Error("event detail must not use call aggregation");
      },
    };
    expect(selectThinkingToolEvents(message, detail).map((event) => event.detailValue)).toEqual([
      { ok: true, stdout: "first" },
      { ok: true, stdout: "second" },
    ]);
  });

  it("shows committed tool events while retaining file references from artifact projections", () => {
    const mutationRefs = [{ mutationId: "mutation-1" }];
    const artifactResult = { timestamp: "2026-11-30T00:00:00.000Z", mutationRefs };
    const message = {
      toolEvents: [
        {
          ...compactServerTimelineEntry.call,
          toolCallId: "tc-1",
          tool: "write_file",
          eventType: "tool_call_start",
        },
      ],
      toolTimeline: [
        { ...compactServerTimelineEntry, tool: "write_file", resultEvent: artifactResult },
        {
          ...compactServerTimelineEntry,
          key: "call:artifact-only",
          toolCallId: "artifact-only",
          tool: "write_file",
          call: undefined,
          resultEvent: artifactResult,
        },
      ],
    };
    expect(selectThinkingToolEvents(message).map(({ eventId }) => eventId)).toEqual(["e-1"]);
    expect(selectCompletedToolArtifacts(message).writeMutations).toEqual(mutationRefs);
  });

  it("selects artifact references without accessing tool result bodies", () => {
    const entry = {
      ...compactServerTimelineEntry,
      get result() {
        throw new Error("artifact projection must not read tool detail");
      },
    };
    expect(selectCompletedToolArtifacts({ toolTimeline: [entry] })).toEqual({
      resultCount: 1,
      mutations: [],
      writeMutations: [],
      patchMutations: [],
    });
  });

  it("projects tool detail text only for consumers that request it", () => {
    const entry = {
      ...compactServerTimelineEntry,
      args: { filePath: "latest.txt" },
      result: { ok: true, path: { view: "workspace", path: "latest.txt" } },
    };
    const message = { toolTimeline: [entry] };
    expect(selectToolTimelineLogs(message)[1].detailText).toContain("latest.txt");
    expect(selectToolTimelineLogs(message, { includeDetail: false })[0]).not.toHaveProperty(
      "detailText",
    );
  });

  it("uses server summaries for compact entries without args/result", () => {
    const message = { toolTimeline: [compactServerTimelineEntry] };
    expect(() => selectCompletedToolArtifacts(message)).not.toThrow();
    const logs = selectToolTimelineLogs(message);
    expect(logs.map((log) => log.text)).toEqual(["read_file · a.txt", "read_file · a.txt"]);
  });

  it("keeps strict result validation for full entries", () => {
    const message = {
      toolTimeline: [{ ...compactServerTimelineEntry, args: { filePath: "a.txt" }, result: 1 }],
    };
    expect(() => selectToolTimelineLogs(message)).toThrow("tool_result_not_object");
  });
});
