/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import test from "node:test";
import assert from "node:assert/strict";

import BizinstBox from "../src/engine/bizinst/box/bizinstbox/bizinst-box.js";
import Business from "../src/engine/bizinst/business.js";
import BackAction from "../src/engine/bizinst/action/back-action.js";
import StopAction from "../src/engine/bizinst/action/stop-action.js";
import SubmitAction from "../src/engine/bizinst/action/submit-action.js";
import NextAddStepAction from "../src/engine/bizinst/action/next-add-step-action.js";
import BizinstTreeControlCenter from "../src/engine/bizinstcontrolcenter/bizinst-tree-control-center.js";
import CantFlowException from "../src/engine/exception/cant-flow-exception.js";
import ECurrentStateSourceType from "../src/engine/bizinst/state/currentstate/enums/current-state-source-type.js";
import EModelStateType from "../src/engine/bizinst/state/modelstate/enums/model-state-type.js";
import ENodeType from "../src/design/model/node/enums/node-type.js";
import EFlowDirection from "../src/engine/bizinst/enums/flow-direction.js";
import EActionNodeStateProcessHandleWay from "../src/engine/bizinst/state/proc/fschange/enums/action-node-state-process-handle-way.js";
import ECompositeNodeStateProcessHandleWay from "../src/engine/bizinst/state/proc/fschange/enums/composite-node-state-process-handle-way.js";
import EStateNodeStateProcessHandleWay from "../src/engine/bizinst/state/proc/fschange/enums/state-node-state-process-handle-way.js";
import StateNodeStateProcess from "../src/engine/bizinst/state/proc/fschange/state-node-state-process.js";
import EStopReason from "../src/engine/bizinstcontrolcenter/enums/stop-reason.js";
import {
  advanceWorkflowInstanceById,
  releaseWorkflowInstance,
  resolveWorkflowUpstreamActionSteps,
  getWorkflowInstanceSnapshot,
  startWorkflowInstanceById,
} from "../src/lib/runtime.js";
import { compileWorkflowSemantic } from "../src/lib/compiler.js";
import EStateType from "../src/design/model/node/enums/state-type.js";
import {
  buildSimpleModel,
  buildActionModel,
  buildBranchingActionModel,
  buildTwoActionModel,
  buildThreeActionModel,
  buildParallelActionModel,
  buildParentChildCompositeModel,
} from "./helpers/model-builders.js";

function stepIdOf(snapshot, nodeId) {
  const matches = snapshot.pendingSteps.filter((step) => step.nodeId === nodeId);
  assert.equal(matches.length, 1);
  return matches[0].stepId;
}

test("startBizinst: simple model can start successfully", () => {
  const business = new Business();
  const model = buildSimpleModel();
  const controlCenter = new BizinstTreeControlCenter();

  const result = controlCenter.startBizinst(business, model);

  assert.ok(result);
  assert.ok(result.getBizinst());
  assert.ok(result.getActionRecord());
  assert.ok(result.getBizinstTreeRecord());
});

test("state-node transitions record their source and clear participants only on open, close or backward", () => {
  const handleWays = EStateNodeStateProcessHandleWay;
  for (const [handleWay, clearsParticipants] of [
    [handleWays.start, false],
    [handleWays.end, false],
    [handleWays.forwardStateChange, false],
    [handleWays.open, true],
    [handleWays.close, true],
    [handleWays.backwardStateChange, true],
  ]) {
    const box = new BizinstBox();
    const bizinst = BizinstBox.createBizinst(new Business(), buildSimpleModel());
    box.setBizinst(bizinst);
    const currentState = bizinst.getState().getCurrentState();
    const participant = { id: "participant" };
    const transitionNode = { id: "transition" };
    const participate = new StateNodeStateProcess();
    participate.setNodeState(participant);
    participate.setStateNodeStateProcessHandleWay(handleWays.takePartIn);
    box.saveState(participate);
    assert.equal(currentState.getSourceInfo(), null);
    assert.deepEqual(currentState.getStateNodeStates(), [participant]);

    const transition = new StateNodeStateProcess();
    transition.setNodeState(transitionNode);
    transition.setStateNodeStateProcessHandleWay(handleWay);
    box.saveState(transition);
    const sourceInfo = currentState.getSourceInfo();
    assert.equal(currentState.getCurrentStateSourceType(), ECurrentStateSourceType.currentBizinst);
    assert.equal(sourceInfo.getModelStateType(), EModelStateType.StateNodeState);
    assert.equal(sourceInfo.getSourceHandleWay(), handleWay);
    assert.equal(sourceInfo.getModelState(), transitionNode);
    assert.deepEqual(currentState.getStateNodeStates(), clearsParticipants ? [] : [participant]);
  }
});

test("state-node processes reject a missing transition without mutating current state", () => {
  const box = new BizinstBox();
  const bizinst = BizinstBox.createBizinst(new Business(), buildSimpleModel());
  box.setBizinst(bizinst);
  const process = new StateNodeStateProcess();
  const state = bizinst.getState().getCurrentState();

  assert.throws(() => box.saveState(process), {
    name: "TypeError",
    message: "Unknown state-node transition: null",
  });
  assert.equal(state.getCurrentStateSourceType(), null);
  assert.equal(state.getSourceInfo(), null);
  assert.deepEqual(state.getStateNodeStates(), []);
});

test("action flow: submit moves from action step to end state", () => {
  const business = new Business();
  const model = buildActionModel();
  const controlCenter = new BizinstTreeControlCenter();

  const startResult = controlCenter.startBizinst(business, model);
  const bizinst = startResult.getBizinst();
  const treeRecord = startResult.getBizinstTreeRecord();

  const currentSteps = bizinst.getState().getCurrentState().getCurrentStepStates();
  assert.equal(currentSteps.length, 1);

  const submitAction = new SubmitAction();
  const actionRecord = controlCenter.execAction(submitAction, bizinst, currentSteps[0], treeRecord);
  assert.ok(actionRecord);

  const afterSteps = bizinst.getState().getCurrentState().getCurrentStepStates();
  assert.equal(afterSteps.length, 0);
  assert.equal(treeRecord.getActionRecords().length, 2);
});

test("startBizinst: model without flow throws CantFlowException", () => {
  const business = new Business();
  const model = buildSimpleModel();
  model.setFlowtos([]);
  model.setNodeLineRLATs([]);
  const controlCenter = new BizinstTreeControlCenter();

  assert.throws(
    () => {
      controlCenter.startBizinst(business, model);
    },
    (err) => err instanceof CantFlowException,
  );
});

test("action flow: back action returns to pre path and clears current step", () => {
  const business = new Business();
  const model = buildActionModel();
  const controlCenter = new BizinstTreeControlCenter();

  const startResult = controlCenter.startBizinst(business, model);
  const bizinst = startResult.getBizinst();
  const treeRecord = startResult.getBizinstTreeRecord();
  const currentSteps = bizinst.getState().getCurrentState().getCurrentStepStates();
  assert.equal(currentSteps.length, 1);

  const backAction = new BackAction();
  const actionRecord = controlCenter.execAction(backAction, bizinst, currentSteps[0], treeRecord);
  assert.ok(actionRecord);

  const afterSteps = bizinst.getState().getCurrentState().getCurrentStepStates();
  assert.equal(afterSteps.length, 0);
});

test("action flow: stop action updates current-state source info", () => {
  const business = new Business();
  const model = buildActionModel();
  const controlCenter = new BizinstTreeControlCenter();

  const startResult = controlCenter.startBizinst(business, model);
  const bizinst = startResult.getBizinst();
  const treeRecord = startResult.getBizinstTreeRecord();
  const currentStep = bizinst.getState().getCurrentState().getCurrentStepStates()[0];
  assert.ok(currentStep);

  const stopAction = new StopAction();
  const actionRecord = controlCenter.execAction(stopAction, bizinst, currentStep, treeRecord);
  assert.ok(actionRecord);

  const currentState = bizinst.getState().getCurrentState();
  const sourceInfo = currentState.getSourceInfo();
  assert.equal(currentState.getCurrentStateSourceType(), ECurrentStateSourceType.currentBizinst);
  assert.equal(sourceInfo.getModelStateType(), EModelStateType.ActionNodeState);
  assert.equal(sourceInfo.getModelState(), currentStep);
});

test("model-change action: next-add-step appends a new step and replaces current step", () => {
  const business = new Business();
  const model = buildActionModel();
  const controlCenter = new BizinstTreeControlCenter();

  const startResult = controlCenter.startBizinst(business, model);
  const bizinst = startResult.getBizinst();
  const treeRecord = startResult.getBizinstTreeRecord();
  const oldCurrentStep = bizinst.getState().getCurrentState().getCurrentStepStates()[0];
  const actionNodeState = oldCurrentStep.getActionNodeState();
  const beforeStepCount = actionNodeState.getStepStates().length;

  const nextAddStepAction = new NextAddStepAction();
  const actionRecord = controlCenter.execAction(
    nextAddStepAction,
    bizinst,
    oldCurrentStep,
    treeRecord,
  );
  assert.ok(actionRecord);

  const afterStepCount = actionNodeState.getStepStates().length;
  assert.equal(afterStepCount, beforeStepCount + 1);

  const currentSteps = bizinst.getState().getCurrentState().getCurrentStepStates();
  assert.equal(currentSteps.length, 1);
  assert.notEqual(currentSteps[0], oldCurrentStep);
});

test("branching action model: submit fans out to multiple outgoing action steps", () => {
  const business = new Business();
  const model = buildBranchingActionModel();
  const controlCenter = new BizinstTreeControlCenter();

  const startResult = controlCenter.startBizinst(business, model);
  const bizinst = startResult.getBizinst();
  const treeRecord = startResult.getBizinstTreeRecord();
  const currentStep = bizinst.getState().getCurrentState().getCurrentStepStates()[0];
  assert.ok(currentStep);

  const submitAction = new SubmitAction();
  controlCenter.execAction(submitAction, bizinst, currentStep, treeRecord);
  const currentSteps = bizinst.getState().getCurrentState().getCurrentStepStates();
  assert.equal(currentSteps.length, 0);
});

test("complex flow: two-action chain supports submit/back/submit and reaches end", () => {
  const business = new Business();
  const model = buildTwoActionModel();
  const controlCenter = new BizinstTreeControlCenter();

  const startResult = controlCenter.startBizinst(business, model);
  const bizinst = startResult.getBizinst();
  const treeRecord = startResult.getBizinstTreeRecord();

  let currentStep = bizinst.getState().getCurrentState().getCurrentStepStates()[0];
  assert.equal(currentStep.getActionNodeState().getNode().getName(), "审核A");

  controlCenter.execAction(new SubmitAction(), bizinst, currentStep, treeRecord);
  currentStep = bizinst.getState().getCurrentState().getCurrentStepStates()[0];
  assert.equal(currentStep.getActionNodeState().getNode().getName(), "审核B");

  controlCenter.execAction(new BackAction(), bizinst, currentStep, treeRecord);
  currentStep = bizinst.getState().getCurrentState().getCurrentStepStates()[0];
  assert.equal(currentStep.getActionNodeState().getNode().getName(), "审核A");

  controlCenter.execAction(new SubmitAction(), bizinst, currentStep, treeRecord);
  currentStep = bizinst.getState().getCurrentState().getCurrentStepStates()[0];
  assert.equal(currentStep.getActionNodeState().getNode().getName(), "审核B");

  controlCenter.execAction(new SubmitAction(), bizinst, currentStep, treeRecord);
  const finalSteps = bizinst.getState().getCurrentState().getCurrentStepStates();
  assert.equal(finalSteps.length, 0);
  assert.ok(treeRecord.getActionRecords().length >= 5);
});

test("complex flow: add-step in first action then submit to second action and stop", () => {
  const business = new Business();
  const model = buildTwoActionModel();
  const controlCenter = new BizinstTreeControlCenter();

  const startResult = controlCenter.startBizinst(business, model);
  const bizinst = startResult.getBizinst();
  const treeRecord = startResult.getBizinstTreeRecord();

  const stepA1 = bizinst.getState().getCurrentState().getCurrentStepStates()[0];
  assert.equal(stepA1.getActionNodeState().getNode().getName(), "审核A");

  controlCenter.execAction(new NextAddStepAction(), bizinst, stepA1, treeRecord);
  const currentAfterAdd = bizinst.getState().getCurrentState().getCurrentStepStates();
  assert.equal(currentAfterAdd.length, 1);
  assert.notEqual(currentAfterAdd[0], stepA1);
  assert.equal(currentAfterAdd[0].getActionNodeState().getStepStates().length, 2);

  controlCenter.execAction(new SubmitAction(), bizinst, currentAfterAdd[0], treeRecord);
  const stepB = bizinst.getState().getCurrentState().getCurrentStepStates()[0];
  assert.equal(stepB.getActionNodeState().getNode().getName(), "审核B");

  controlCenter.execAction(new StopAction(), bizinst, stepB, treeRecord);
  const currentState = bizinst.getState().getCurrentState();
  const sourceInfo = currentState.getSourceInfo();
  assert.equal(currentState.getCurrentStateSourceType(), ECurrentStateSourceType.currentBizinst);
  assert.equal(sourceInfo.getModelStateType(), EModelStateType.ActionNodeState);
  assert.equal(sourceInfo.getModelState(), stepB);
  assert.ok(treeRecord.getActionRecords().length >= 4);
});

test("next-add-step inserts after the current step when later steps already exist", () => {
  const controlCenter = new BizinstTreeControlCenter();
  const startResult = controlCenter.startBizinst(new Business(), buildActionModel());
  const bizinst = startResult.getBizinst();
  const treeRecord = startResult.getBizinstTreeRecord();
  const currentSteps = () => bizinst.getState().getCurrentState().getCurrentStepStates();
  const [first] = currentSteps();

  controlCenter.execAction(new NextAddStepAction(), bizinst, first, treeRecord);
  const [last] = currentSteps();
  controlCenter.execAction(new BackAction(), bizinst, last, treeRecord);
  assert.equal(currentSteps()[0], first);

  controlCenter.execAction(new NextAddStepAction(), bizinst, first, treeRecord);
  const [inserted] = currentSteps();
  const steps = first.getActionNodeState().getStepStates();
  assert.equal(steps.length, 3);
  assert.equal(steps[0], first);
  assert.equal(steps[1], inserted);
  assert.equal(steps[2], last);

  controlCenter.execAction(new SubmitAction(), bizinst, inserted, treeRecord);
  assert.equal(currentSteps()[0], last);
});

test("very complex flow: three-action chain with add-step and back cycles reaches end", () => {
  const business = new Business();
  const model = buildThreeActionModel();
  const controlCenter = new BizinstTreeControlCenter();

  const startResult = controlCenter.startBizinst(business, model);
  const bizinst = startResult.getBizinst();
  const treeRecord = startResult.getBizinstTreeRecord();

  const getOnlyStep = () => {
    const steps = bizinst.getState().getCurrentState().getCurrentStepStates();
    assert.equal(steps.length, 1);
    return steps[0];
  };

  const stepA0 = getOnlyStep();
  assert.equal(stepA0.getActionNodeState().getNode().getName(), "审核A");

  controlCenter.execAction(new NextAddStepAction(), bizinst, stepA0, treeRecord);
  const stepA1 = getOnlyStep();
  assert.equal(stepA1.getActionNodeState().getNode().getName(), "审核A");
  assert.notEqual(stepA1, stepA0);

  controlCenter.execAction(new BackAction(), bizinst, stepA1, treeRecord);
  const stepA0Again = getOnlyStep();
  assert.equal(stepA0Again, stepA0);

  controlCenter.execAction(new SubmitAction(), bizinst, stepA0Again, treeRecord);
  const stepA1Again = getOnlyStep();
  assert.equal(stepA1Again, stepA1);

  controlCenter.execAction(new SubmitAction(), bizinst, stepA1Again, treeRecord);
  const stepB0 = getOnlyStep();
  assert.equal(stepB0.getActionNodeState().getNode().getName(), "审核B");

  controlCenter.execAction(new NextAddStepAction(), bizinst, stepB0, treeRecord);
  const stepB1 = getOnlyStep();
  assert.equal(stepB1.getActionNodeState().getNode().getName(), "审核B");
  assert.notEqual(stepB1, stepB0);

  controlCenter.execAction(new BackAction(), bizinst, stepB1, treeRecord);
  const stepB0Again = getOnlyStep();
  assert.equal(stepB0Again, stepB0);
  controlCenter.execAction(new SubmitAction(), bizinst, stepB0Again, treeRecord);
  const stepB1Again = getOnlyStep();
  assert.equal(stepB1Again, stepB1);

  controlCenter.execAction(new SubmitAction(), bizinst, stepB1Again, treeRecord);
  const stepC0 = getOnlyStep();
  assert.equal(stepC0.getActionNodeState().getNode().getName(), "审核C");

  controlCenter.execAction(new BackAction(), bizinst, stepC0, treeRecord);
  const stepB1FromC = getOnlyStep();
  assert.equal(stepB1FromC, stepB1);

  controlCenter.execAction(new SubmitAction(), bizinst, stepB1FromC, treeRecord);
  const stepC0Again = getOnlyStep();
  assert.equal(stepC0Again.getActionNodeState().getNode().getName(), "审核C");
  controlCenter.execAction(new SubmitAction(), bizinst, stepC0Again, treeRecord);

  const finalSteps = bizinst.getState().getCurrentState().getCurrentStepStates();
  assert.equal(finalSteps.length, 0);
  assert.ok(treeRecord.getActionRecords().length >= 12);
});

test("parallel flow: split into two current steps and end after both submitted", () => {
  const business = new Business();
  const model = buildParallelActionModel();
  const controlCenter = new BizinstTreeControlCenter();

  const startResult = controlCenter.startBizinst(business, model);
  const bizinst = startResult.getBizinst();
  const treeRecord = startResult.getBizinstTreeRecord();

  const startedSteps = bizinst.getState().getCurrentState().getCurrentStepStates();
  assert.equal(startedSteps.length, 2);
  const startedNames = startedSteps.map((s) => s.getActionNodeState().getNode().getName()).sort();
  assert.deepEqual(startedNames, ["并发审核A", "并发审核B"]);

  controlCenter.execAction(new SubmitAction(), bizinst, startedSteps[0], treeRecord);
  const afterFirstSubmit = bizinst.getState().getCurrentState().getCurrentStepStates();
  assert.equal(afterFirstSubmit.length, 1);

  controlCenter.execAction(new SubmitAction(), bizinst, afterFirstSubmit[0], treeRecord);
  const finalSteps = bizinst.getState().getCurrentState().getCurrentStepStates();
  assert.equal(finalSteps.length, 0);

  const sourceInfo = bizinst.getState().getCurrentState().getSourceInfo();
  assert.equal(sourceInfo.getModelStateType(), EModelStateType.StateNodeState);
  assert.equal(sourceInfo.getModelState().getNode().getName(), "并发结束节点");
});

test("composite flow: parent starts child bizinst and child sub-flow reaches its end state", () => {
  const business = new Business();
  const model = buildParentChildCompositeModel();
  const controlCenter = new BizinstTreeControlCenter();

  const startResult = controlCenter.startBizinst(business, model);
  const bizinst = startResult.getBizinst();
  const treeRecord = startResult.getBizinstTreeRecord();

  assert.equal(bizinst.getChildBizinsts().length, 1);
  const childBizinst = bizinst.getChildBizinsts()[0];
  assert.equal(childBizinst.getParentBizinst(), bizinst);

  const childCurrentSteps = childBizinst.getState().getCurrentState().getCurrentStepStates();
  assert.equal(childCurrentSteps.length, 0);

  const childSourceInfo = childBizinst.getState().getCurrentState().getSourceInfo();
  assert.ok(childSourceInfo);
  assert.equal(childSourceInfo.getModelStateType(), EModelStateType.StateNodeState);
  assert.equal(childSourceInfo.getModelState().getNode().getName(), "子流程开始");

  const childStateNames = childBizinst
    .getState()
    .getBizinstModel()
    .getStateNodeStates()
    .map((s) => s.getNode().getName());
  assert.ok(childStateNames.includes("子流程开始"));
  assert.ok(childStateNames.includes("子流程结束"));

  const actionRecords = treeRecord.getActionRecords();
  assert.equal(actionRecords.length, 1);
  assert.equal(actionRecords[0].getProcessRecords().length, 2);
});

test("runtime relation API resolves upstream action steps from actual runtime merge state", () => {
  const semantic = {
    nodes: [
      { id: "start", type: "state", stateType: EStateType.Start, name: "开始" },
      { id: "a", type: "action", name: "节点A" },
      { id: "branch", type: "state", stateType: EStateType.Branch, name: "并发分叉" },
      { id: "b", type: "action", name: "节点B" },
      { id: "c", type: "action", name: "节点C" },
      { id: "merge", type: "state", stateType: EStateType.Merge, name: "汇聚" },
      { id: "branch2", type: "state", stateType: EStateType.Branch, name: "汇聚后并发分叉" },
      { id: "d", type: "action", name: "节点D" },
      { id: "e", type: "action", name: "节点E" },
      { id: "end", type: "state", stateType: EStateType.End, name: "结束" },
    ],
    flowtos: [
      { from: "start", to: "a" },
      { from: "a", to: "branch" },
      { from: "branch", to: "b" },
      { from: "branch", to: "c" },
      { from: "b", to: "merge" },
      { from: "c", to: "merge" },
      { from: "merge", to: "branch2" },
      { from: "branch2", to: "d" },
      { from: "branch2", to: "e" },
      { from: "d", to: "end" },
      { from: "e", to: "end" },
    ],
  };
  const instanceId = `test_runtime_steps_${Date.now()}`;
  try {
    let snapshot = startWorkflowInstanceById({ instanceId, semantic });
    assert.deepEqual(
      snapshot.pendingSteps.map((step) => step.nodeId),
      ["a"],
    );

    snapshot = advanceWorkflowInstanceById({
      instanceId,
      action: { type: "submit", stepId: stepIdOf(snapshot, "a") },
    });
    assert.deepEqual(snapshot.pendingSteps.map((step) => step.nodeId).sort(), ["b", "c"]);

    snapshot = advanceWorkflowInstanceById({
      instanceId,
      action: { type: "submit", stepId: stepIdOf(snapshot, "c") },
    });
    assert.deepEqual(
      snapshot.pendingSteps.map((step) => step.nodeId),
      ["b"],
    );

    snapshot = advanceWorkflowInstanceById({
      instanceId,
      action: { type: "submit", stepId: stepIdOf(snapshot, "b") },
    });
    assert.deepEqual(snapshot.pendingSteps.map((step) => step.nodeId).sort(), ["d", "e"]);

    const dStep = snapshot.pendingSteps.find((step) => step.nodeId === "d");
    const upstreamSteps = resolveWorkflowUpstreamActionSteps({
      instanceId,
      stepId: dStep.stepId,
    });
    assert.deepEqual(upstreamSteps.map((step) => step.nodeId).sort(), ["b", "c"]);
    assert.equal(
      upstreamSteps.every((step) => String(step.stepId || "").trim()),
      true,
    );
  } finally {
    releaseWorkflowInstance({ instanceId });
  }
});

test("node type: provides readable name and description", () => {
  assert.equal(ENodeType.getName(ENodeType.StateNode), "StateNode");
  assert.equal(ENodeType.getName(ENodeType.CompositeNode), "CompositeNode");
  assert.equal(ENodeType.getName(ENodeType.ActionNode), "ActionNode");

  assert.ok(ENodeType.getDescription(ENodeType.StateNode)?.includes("State node"));
  assert.ok(ENodeType.getDescription(ENodeType.CompositeNode)?.includes("Composite node"));
  assert.ok(ENodeType.getDescription(ENodeType.ActionNode)?.includes("Action node"));
});

test("other enums: provide readable name and description", () => {
  assert.equal(EFlowDirection.getName(EFlowDirection.Forward), "Forward");
  assert.ok(EFlowDirection.getDescription(EFlowDirection.Backward)?.includes("Backward"));

  assert.equal(
    ECurrentStateSourceType.getName(ECurrentStateSourceType.currentBizinst),
    "currentBizinst",
  );
  assert.ok(
    ECurrentStateSourceType.getDescription(ECurrentStateSourceType.childBizinst)?.includes(
      "child instance",
    ),
  );

  assert.equal(EModelStateType.getName(EModelStateType.StepState), "StepState");
  assert.ok(EModelStateType.getDescription(EModelStateType.FlowtoState)?.includes("Flowto"));

  assert.equal(
    EActionNodeStateProcessHandleWay.getName(EActionNodeStateProcessHandleWay.Arrive),
    "Arrive",
  );
  assert.ok(
    EActionNodeStateProcessHandleWay.getDescription(
      EActionNodeStateProcessHandleWay.Stop,
    )?.includes("Stop"),
  );

  assert.equal(
    ECompositeNodeStateProcessHandleWay.getName(
      ECompositeNodeStateProcessHandleWay.noticeParentBizinst,
    ),
    "noticeParentBizinst",
  );
  assert.ok(
    ECompositeNodeStateProcessHandleWay.getDescription(
      ECompositeNodeStateProcessHandleWay.startChildBizinst,
    )?.includes("Start child instance"),
  );

  assert.equal(
    EStateNodeStateProcessHandleWay.getName(EStateNodeStateProcessHandleWay.forwardStateChange),
    "forwardStateChange",
  );
  assert.ok(
    EStateNodeStateProcessHandleWay.getDescription(
      EStateNodeStateProcessHandleWay.backwardStateChange,
    )?.includes("Backward"),
  );

  assert.equal(EStopReason.getName(EStopReason.actionStop), "actionStop");
  assert.ok(EStopReason.getDescription(EStopReason.childStop)?.includes("child process"));
});

test("runtime advance by stepId keeps step failure fields out of snapshots", () => {
  const semantic = {
    nodes: [
      { id: "start", type: "state", stateType: EStateType.Start, name: "开始" },
      { id: "a", type: "action", name: "节点A" },
      { id: "b", type: "action", name: "节点B" },
      { id: "end", type: "state", stateType: EStateType.End, name: "结束" },
    ],
    flowtos: [
      { from: "start", to: "a" },
      { from: "a", to: "b" },
      { from: "b", to: "end" },
    ],
  };
  const instanceId = `test_runtime_step_failure_${Date.now()}`;
  try {
    let snapshot = startWorkflowInstanceById({ instanceId, semantic });
    snapshot = advanceWorkflowInstanceById({
      instanceId,
      action: { type: "submit", stepId: stepIdOf(snapshot, "a") },
    });
    const bStep = snapshot.pendingSteps.find((step) => step.nodeId === "b");
    assert.ok(bStep);
    assert.equal(Object.hasOwn(bStep, "stepFailure"), false);
    assert.equal(Object.hasOwn(bStep, "stepStatus"), false);
    const [aStep] = resolveWorkflowUpstreamActionSteps({ instanceId, stepId: bStep.stepId });
    assert.equal(aStep?.nodeId, "a");
    assert.equal(Object.hasOwn(aStep, "stepFailure"), false);
    assert.equal(Object.hasOwn(aStep, "stepStatus"), false);
    assert.throws(
      () =>
        advanceWorkflowInstanceById({
          instanceId,
          action: { type: "submit", stepId: "wf_step_missing" },
        }),
      /workflow pending step not found/,
    );
    assert.throws(
      () =>
        advanceWorkflowInstanceById({
          instanceId,
          action: { type: "Submit", stepId: bStep.stepId },
        }),
      /workflow action type invalid: Submit/,
    );
  } finally {
    releaseWorkflowInstance({ instanceId });
  }
});

test("runtime instance lifecycle is strict: id required, duplicates and unknown ids rejected", () => {
  const semantic = {
    nodes: [
      { id: "start", type: "state", stateType: EStateType.Start, name: "开始" },
      { id: "a", type: "action", name: "节点A" },
      { id: "end", type: "state", stateType: EStateType.End, name: "结束" },
    ],
    flowtos: [
      { from: "start", to: "a" },
      { from: "a", to: "end" },
    ],
  };
  assert.throws(
    () => startWorkflowInstanceById({ instanceId: "", semantic }),
    /instanceId is required/,
  );
  const instanceId = `test_runtime_lifecycle_${Date.now()}`;
  startWorkflowInstanceById({ instanceId, semantic });
  try {
    assert.throws(
      () => startWorkflowInstanceById({ instanceId, semantic: {} }),
      /workflow instance already exists/,
    );
  } finally {
    releaseWorkflowInstance({ instanceId });
  }
  assert.throws(() => getWorkflowInstanceSnapshot({ instanceId }), /workflow instance not found/);
  assert.throws(() => releaseWorkflowInstance({ instanceId }), /workflow instance not found/);
});

test("compiler rejects invalid stateType and dangling flowtos instead of guessing", () => {
  const nodesWith = (stateType) => [
    { id: "start", type: "state", stateType, name: "开始" },
    { id: "end", type: "state", stateType: EStateType.End, name: "结束" },
  ];
  const flowtos = [{ from: "start", to: "end" }];
  for (const invalid of ["start", 5, -1, 1.5, undefined, null]) {
    assert.throws(
      () => compileWorkflowSemantic({ nodes: nodesWith(invalid), flowtos }),
      /has invalid stateType/,
    );
  }
  assert.throws(
    () =>
      compileWorkflowSemantic({
        nodes: nodesWith(EStateType.Start),
        flowtos: [{ from: "start", to: "missing" }],
      }),
    /references undefined node: missing/,
  );
});

test("state type enum: provides readable name and strict validity", () => {
  assert.equal(EStateType.getName(EStateType.Merge), "Merge");
  assert.equal(EStateType.isValid(EStateType.Branch), true);
  assert.equal(EStateType.isValid("2"), false);
});
