/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it, vi } from "vitest";
import {
  selectCompletedToolArtifacts,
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

  it("selects the event window before projecting summaries or serializing detail", () => {
    const serialize = vi.fn(() => ({ ok: true }));
    const hidden = {
      ...compactServerTimelineEntry,
      args: { filePath: "old.txt", toJSON: serialize },
      result: { ok: true, path: { view: "workspace", path: "old.txt" }, toJSON: serialize },
    };
    const latest = {
      ...compactServerTimelineEntry,
      key: "call:tc-2",
      toolCallId: "tc-2",
      args: { filePath: "latest.txt" },
      result: { ok: true, path: { view: "workspace", path: "latest.txt" } },
      call: { eventId: "e-3", sequence: 3 },
      resultEvent: { eventId: "e-4", sequence: 4 },
    };
    const message = { toolTimeline: [latest, hidden] };
    for (const entry of message.toolTimeline) {
      for (const facet of [entry.call, entry.resultEvent]) {
        facet.sequenceDomain = "session";
        facet.sequenceScopeId = "session-a";
      }
    }
    const selected = selectToolTimelineLogs(message, { limit: 2 });
    expect(selected.map((log) => log.eventId)).toEqual(["e-3", "e-4"]);
    expect(selected[1].detailText).toContain("latest.txt");
    expect(serialize).not.toHaveBeenCalled();
    expect(selectToolTimelineLogs(message, { completedOnly: true, limit: 1 })).toEqual([
      selected[1],
    ]);
    expect(
      selectToolTimelineLogs(message, { limit: 2, includeDetail: false })[0],
    ).not.toHaveProperty("detailText");
  });

  it.each([0, -1, 1.5, NaN, Infinity])("rejects invalid event limit %s", (limit) => {
    expect(() => selectToolTimelineLogs({}, { limit })).toThrow("positive safe integer");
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
