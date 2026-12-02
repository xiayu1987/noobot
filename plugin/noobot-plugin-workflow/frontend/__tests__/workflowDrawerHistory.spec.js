/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { describe, expect, it } from "vitest";
import { useWorkflowDrawerHistory } from "../services/workflowDrawerHistory.js";

const route = { dialogProcessId: "dialog-target", rootSessionId: "root-target" };

function historyFor(nodes) {
  return useWorkflowDrawerHistory({ flowNodes: { value: nodes } });
}

describe("workflow drawer target lookup", () => {
  it("matches both identities and preserves node, state and step declaration order", () => {
    const wrongRoot = { ...route, rootSessionId: "other-root" };
    const first = { ...route };
    const later = { ...route };
    const nodes = [
      {
        ...wrongRoot,
        actionNodeStates: [
          { steps: [wrongRoot, { dialogProcessId: "other-dialog" }] },
          { steps: [first, later] },
        ],
      },
      later,
    ];
    expect(historyFor(nodes).findWorkflowSessionTarget(route)).toBe(first);
    expect(
      historyFor([{ ...route, actionNodeStates: [{ steps: [later] }] }]).findWorkflowSessionTarget(
        route,
      ),
    ).toMatchObject(route);
    nodes[0] = { ...route, actionNodeStates: [{ steps: [first] }] };
    expect(historyFor(nodes).findWorkflowSessionTarget(route)).toBe(nodes[0]);
  });

  it("stops reading the hierarchy as soon as the target is found", () => {
    const target = {
      ...route,
      get actionNodeStates() {
        throw new Error("matched node children must not be read");
      },
    };
    expect(historyFor([target]).findWorkflowSessionTarget(route)).toBe(target);
    const laterState = {
      get steps() {
        throw new Error("states after a matched step must not be read");
      },
    };
    const nodes = [{ actionNodeStates: [{ steps: [route] }, laterState] }];
    expect(historyFor(nodes).findWorkflowSessionTarget(route)).toBe(route);
  });

  it("returns null for incomplete routes, missing targets and absent child collections", () => {
    const lookup = historyFor([null, {}, { actionNodeStates: [null, {}, { steps: [null] }] }]);
    expect(lookup.findWorkflowSessionTarget()).toBeNull();
    expect(lookup.findWorkflowSessionTarget({ dialogProcessId: route.dialogProcessId })).toBeNull();
    expect(lookup.findWorkflowSessionTarget(route)).toBeNull();
    expect(historyFor(undefined).findWorkflowSessionTarget(route)).toBeNull();
  });
});
