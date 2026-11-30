/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import { buildTopologyRows } from "../utils/workflowTopology.js";

function rowsFor(nodeIds, edges) {
  const nodes = nodeIds.map((nodeId) => ({ nodeId }));
  const flowtos = edges.map(([from, to]) => ({ from, to }));
  const rows = buildTopologyRows(nodes, flowtos);
  return rows.map(({ key, nodes: row }) => [key, row.map(({ nodeId }) => nodeId)]);
}

describe("workflow topology rows", () => {
  it("ranks joins by the longest path and orders parallel nodes by incoming edge order", () => {
    expect(
      rowsFor(
        ["join", "short", "long", "middle", "start", "isolated"],
        [
          ["start", "long"],
          ["start", "short"],
          ["short", "join"],
          ["long", "middle"],
          ["middle", "join"],
        ],
      ),
    ).toEqual([
      ["rank_0", ["start", "isolated"]],
      ["rank_1", ["long", "short"]],
      ["rank_2", ["middle"]],
      ["rank_3", ["join"]],
    ]);
  });

  it("counts duplicate edges and ignores undeclared endpoints and duplicate node ids", () => {
    expect(
      rowsFor(
        ["end", "start", "end"],
        [
          ["missing", "end"],
          ["start", "end"],
          ["start", "end"],
          ["end", "missing"],
        ],
      ),
    ).toEqual([
      ["rank_0", ["start"]],
      ["rank_1", ["end"]],
    ]);
  });

  it("places cyclic nodes and their blocked descendants after traversable ranks", () => {
    expect(
      rowsFor(
        ["start", "cycle", "other", "end"],
        [
          ["start", "cycle"],
          ["cycle", "other"],
          ["other", "cycle"],
          ["other", "end"],
        ],
      ),
    ).toEqual([
      ["rank_0", ["start"]],
      ["rank_2", ["cycle"]],
      ["rank_3", ["other"]],
      ["rank_4", ["end"]],
    ]);
  });

  it("keeps the first declared node object without mutating inputs", () => {
    const first = Object.freeze({ nodeId: "work", nodeName: "First" });
    const nodes = Object.freeze([first, Object.freeze({ nodeId: "work", nodeName: "Second" })]);
    const flowtos = Object.freeze([Object.freeze({ from: "work", to: "work" })]);
    expect(buildTopologyRows(nodes, flowtos)).toEqual([{ key: "rank_1", nodes: [first] }]);
    expect(buildTopologyRows(nodes, flowtos)[0].nodes[0]).toBe(first);
  });

  it("keeps empty graphs hidden and declared isolated nodes visible when edges exist", () => {
    expect(rowsFor(["start"], [])).toEqual([]);
    expect(rowsFor(["start"], [["", "start"]])).toEqual([]);
    expect(rowsFor(["start"], [["unknown", "missing"]])).toEqual([["rank_0", ["start"]]]);
    expect(buildTopologyRows(null, [])).toEqual([]);
  });
});
