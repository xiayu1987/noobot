/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  advanceWorkflowInstanceById,
  compileWorkflowSemantic,
  releaseWorkflowInstance,
  resolveWorkflowUpstreamActionSteps,
  startWorkflowInstance,
  startWorkflowInstanceById,
} from "../src/index.js";
import EStateType from "../src/design/model/node/enums/state-type.js";
import StepState from "../src/engine/bizinst/state/modelstate/step-state.js";
import {
  ModelBoxFactory,
  WorkFlowContext,
  registerModelBoxFactory,
} from "../src/extension/index.js";

const chainSemantic = {
  nodes: [
    { id: "start", type: "state", stateType: EStateType.Start, name: "Start" },
    { id: "a", type: "action", name: "A" },
    { id: "b", type: "action", name: "B" },
    { id: "c", type: "action", name: "C" },
    { id: "end", type: "state", stateType: EStateType.End, name: "End" },
  ],
  flowtos: [
    { from: "start", to: "a" },
    { from: "a", to: "b" },
    { from: "b", to: "c" },
    { from: "c", to: "end" },
  ],
};

test("upstream relations follow the current state after back and resubmit", () => {
  const instanceId = "upstream_back_resubmit";
  let snapshot = startWorkflowInstanceById({ instanceId, semantic: chainSemantic });
  try {
    const [firstStep] = snapshot.pendingSteps;
    assert.deepEqual(
      resolveWorkflowUpstreamActionSteps({ instanceId, stepId: firstStep.stepId }),
      [],
    );
    snapshot = advanceWorkflowInstanceById({
      instanceId,
      action: { type: "submit", stepId: firstStep.stepId },
    });
    const [oldBStep] = snapshot.pendingSteps;
    assert.deepEqual(
      resolveWorkflowUpstreamActionSteps({ instanceId, stepId: oldBStep.stepId }),
      [firstStep].map(({ index, ...step }) => step),
    );
    snapshot = advanceWorkflowInstanceById({
      instanceId,
      action: { type: "back", stepId: oldBStep.stepId },
    });
    snapshot = advanceWorkflowInstanceById({
      instanceId,
      action: { type: "submit", stepId: snapshot.pendingSteps[0].stepId },
    });
    const [newBStep] = snapshot.pendingSteps;
    assert.notEqual(newBStep.actionNodeStateId, oldBStep.actionNodeStateId);
    assert.throws(
      () => resolveWorkflowUpstreamActionSteps({ instanceId, stepId: oldBStep.stepId }),
      /workflow pending step not found/,
    );
    snapshot = advanceWorkflowInstanceById({
      instanceId,
      action: { type: "submit", stepId: newBStep.stepId },
    });
    const query = { instanceId, stepId: snapshot.pendingSteps[0].stepId };
    const upstream = resolveWorkflowUpstreamActionSteps(query);
    assert.deepEqual(
      upstream.map((step) => step.nodeId),
      ["b"],
    );
    assert.equal(upstream[0].actionNodeStateId, newBStep.actionNodeStateId);
    assert.deepEqual(resolveWorkflowUpstreamActionSteps(query), upstream);
  } finally {
    releaseWorkflowInstance({ instanceId });
  }
});

test("upstream relations deduplicate an action reached through two state paths", () => {
  const instanceId = "upstream_reconvergent_paths";
  const semantic = {
    nodes: [
      { id: "start", type: "state", stateType: EStateType.Start, name: "Start" },
      { id: "a", type: "action", name: "A" },
      { id: "fork", type: "state", stateType: EStateType.Branch, name: "Fork" },
      { id: "left", type: "state", stateType: EStateType.Branch, name: "Left" },
      { id: "right", type: "state", stateType: EStateType.Branch, name: "Right" },
      { id: "join", type: "state", stateType: EStateType.Merge, name: "Join" },
      { id: "b", type: "action", name: "B" },
      { id: "end", type: "state", stateType: EStateType.End, name: "End" },
    ],
    flowtos: [
      { from: "start", to: "a" },
      { from: "a", to: "fork" },
      { from: "fork", to: "left" },
      { from: "fork", to: "right" },
      { from: "left", to: "join" },
      { from: "right", to: "join" },
      { from: "join", to: "b" },
      { from: "b", to: "end" },
    ],
  };
  const started = startWorkflowInstanceById({ instanceId, semantic });
  try {
    const [aStep] = started.pendingSteps;
    const snapshot = advanceWorkflowInstanceById({
      instanceId,
      action: { type: "submit", stepId: aStep.stepId },
    });
    assert.deepEqual(
      snapshot.pendingSteps.map((step) => step.nodeId),
      ["b"],
    );
    const upstream = resolveWorkflowUpstreamActionSteps({
      instanceId,
      stepId: snapshot.pendingSteps[0].stepId,
    });
    assert.equal(upstream.length, 1);
    assert.equal(upstream[0].actionNodeStateId, aStep.actionNodeStateId);
  } finally {
    releaseWorkflowInstance({ instanceId });
  }
});

test("upstream step indexes follow node step order after a multi-step action", () => {
  const context = WorkFlowContext.getInstance();
  const previousFactory = context.getContextBean(WorkFlowContext.MODELBOXFACTORYNAME);
  let actionState;
  class ExtensionFactory extends ModelBoxFactory {
    getActionNodeBox(node) {
      const box = super.getActionNodeBox(node);
      if (node.workflowNodeId !== "a") return box;
      return {
        createNodeState(model) {
          actionState = box.createNodeState(model);
          const second = new StepState();
          second.setActionNodeState(actionState);
          actionState.getStepStates().push(second);
          return actionState;
        },
      };
    }
  }
  registerModelBoxFactory(new ExtensionFactory());
  const instanceId = "upstream_multi_step_indexes";
  try {
    let snapshot = startWorkflowInstanceById({ instanceId, semantic: chainSemantic });
    try {
      const steps = [];
      for (let index = 0; index < 2; index += 1) {
        const { index: pendingIndex, ...step } = snapshot.pendingSteps[0];
        assert.equal(pendingIndex, 0);
        assert.equal(step.stepIndex, index);
        steps.push(step);
        snapshot = advanceWorkflowInstanceById({
          instanceId,
          action: { type: "submit", stepId: step.stepId },
        });
      }
      assert.equal(snapshot.pendingSteps[0].nodeId, "b");
      assert.ok(actionState.getStepStates().every((step) => step.getIndex() === null));
      assert.deepEqual(
        resolveWorkflowUpstreamActionSteps({
          instanceId,
          stepId: snapshot.pendingSteps[0].stepId,
        }),
        steps,
      );
    } finally {
      releaseWorkflowInstance({ instanceId });
    }
  } finally {
    registerModelBoxFactory(previousFactory);
  }
});

test("workflow dispatch rejects an invalid declared type even if action methods exist", () => {
  const model = compileWorkflowSemantic(chainSemantic);
  const action = model.getNodes().find((node) => node.workflowNodeId === "a");
  action.setNodeType("invalid");
  action.getStepCount = () => 1;
  assert.throws(() => startWorkflowInstance({ model }), /Invalid workflow node type: invalid/);
});

test("workflow dispatch keeps node construction on the registered extension factory", () => {
  const context = WorkFlowContext.getInstance();
  const previousFactory = context.getContextBean(WorkFlowContext.MODELBOXFACTORYNAME);
  const constructedNodes = [];
  class ExtensionFactory extends ModelBoxFactory {
    getActionNodeBox(node) {
      constructedNodes.push(node.workflowNodeId);
      return super.getActionNodeBox(node);
    }
  }
  assert.equal(registerModelBoxFactory(new ExtensionFactory()), true);
  const instanceId = "upstream_extension_factory";
  try {
    const snapshot = startWorkflowInstanceById({ instanceId, semantic: chainSemantic });
    try {
      advanceWorkflowInstanceById({
        instanceId,
        action: { type: "submit", stepId: snapshot.pendingSteps[0].stepId },
      });
      assert.deepEqual(constructedNodes, ["a", "b"]);
    } finally {
      releaseWorkflowInstance({ instanceId });
    }
  } finally {
    registerModelBoxFactory(previousFactory);
  }
});

test("workflow start selection follows node type when an action exposes a state method", () => {
  const model = compileWorkflowSemantic(chainSemantic);
  const action = model.getNodes().find((node) => node.workflowNodeId === "a");
  action.getStateType = () => EStateType.Start;
  model.setNodes([action, ...model.getNodes().filter((node) => node !== action)]);
  const { bizinst } = startWorkflowInstance({ model });
  const [step] = bizinst.getState().getCurrentState().getCurrentStepStates();
  assert.equal(step.getActionNodeState().getNode(), action);
});
