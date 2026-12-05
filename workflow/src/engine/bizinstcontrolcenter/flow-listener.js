/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import EModelStateType from "../bizinst/state/modelstate/enums/model-state-type.js";
import ActionNodeStateProcess from "../bizinst/state/proc/fschange/action-node-state-process.js";
import DiscoverModelStateProcess from "../bizinst/state/proc/fschange/discover-model-state-process.js";
import EActionNodeStateProcessHandleWay from "../bizinst/state/proc/fschange/enums/action-node-state-process-handle-way.js";
import EStateNodeStateProcessHandleWay from "../bizinst/state/proc/fschange/enums/state-node-state-process-handle-way.js";
import PathStateProcess from "../bizinst/state/proc/fschange/path-state-process.js";
import StateNodeStateProcess from "../bizinst/state/proc/fschange/state-node-state-process.js";
import { text, isFunction } from "@noobot/shared/value";

function isWorkflowVerboseLogEnabled() {
  const raw = text(process?.env?.NOOBOT_WORKFLOW_VERBOSE_LOG).toLowerCase();
  return raw === "1" || raw === "true" || raw === "on" || raw === "yes";
}

class FlowListener {
  constructor() {
    this.bizinstTreeBox = null;
    this.verboseLogEnabled = isWorkflowVerboseLogEnabled();
  }

  logVerbose(message = "") {
    if (!this.verboseLogEnabled) return;
    console.log(String(message || ""));
  }

  getBizinstTreeBox() {
    return this.bizinstTreeBox;
  }

  setBizinstTreeBox(bizinstTreeBox) {
    this.bizinstTreeBox = bizinstTreeBox;
  }

  getRealTimeProcess() {
    return this.bizinstTreeBox.getRealTimeProcess();
  }

  discoverModelState(modelState) {
    let modelStateType = EModelStateType.ActionNodeState;

    if (modelState && typeof modelState.getFlowto === "function") {
      this.logVerbose("Discovered flowto state: " + modelState.getFlowto().getName());
      modelStateType = EModelStateType.FlowtoState;
    } else if (modelState && isFunction(modelState.getStepStates)) {
      this.logVerbose("Discovered action node state: " + modelState.getNode().getName());
      modelStateType = EModelStateType.ActionNodeState;
    } else {
      this.logVerbose("Discovered state node state: " + modelState.getNode().getName());
      modelStateType = EModelStateType.StateNodeState;
    }

    const process = new DiscoverModelStateProcess();
    process.setModelState(modelState);
    process.setModelStateType(modelStateType);

    this.getRealTimeProcess().getFlowProcess().getDiscoverModelStateProcesses().push(process);
    this.bizinstTreeBox.saveState(process);
  }

  goThrough(pathState, direction) {
    this.logVerbose(
      "Passed " +
        (direction === 1 ? "(forward)" : "(backward)") +
        " path: " +
        pathState.getStartNodeState().getNode().getName() +
        "----" +
        pathState.getFlowtoState().getFlowto().getName() +
        "---->" +
        pathState.getEndNodeState().getNode().getName(),
    );

    const process = new PathStateProcess();
    process.setPathState(pathState);
    process.setDirection(direction);
    this.getRealTimeProcess().getFlowProcess().getPathStateProcesses().push(process);
    this.bizinstTreeBox.saveState(process);
  }

  arriveStepState(stepState) {
    this.logVerbose(
      "Arrived at step: " +
        stepState.getActionNodeState().getNode().getName() +
        " step #" +
        stepState.getActionNodeState().getStepStates().indexOf(stepState),
    );

    const process = new ActionNodeStateProcess();
    process.setNodeState(stepState.getActionNodeState());
    process.setStepState(stepState);
    process.setActionNodeStateProcessHandleWay(EActionNodeStateProcessHandleWay.Arrive);
    this.getRealTimeProcess().getFlowProcess().getActionNodeStateProcesses().push(process);
    this.bizinstTreeBox.saveState(process);
  }

  handleStepState(stepState) {
    this.logVerbose(
      "Handled step: " +
        stepState.getActionNodeState().getNode().getName() +
        " step #" +
        stepState.getActionNodeState().getStepStates().indexOf(stepState),
    );

    const process = new ActionNodeStateProcess();
    process.setNodeState(stepState.getActionNodeState());
    process.setStepState(stepState);
    process.setActionNodeStateProcessHandleWay(EActionNodeStateProcessHandleWay.Handle);
    this.getRealTimeProcess().getFlowProcess().getActionNodeStateProcesses().push(process);
    this.bizinstTreeBox.saveState(process);
  }

  stop(stepState) {
    this.logVerbose("Instance stopped");
    const process = new ActionNodeStateProcess();
    process.setNodeState(stepState.getActionNodeState());
    process.setStepState(stepState);
    process.setActionNodeStateProcessHandleWay(EActionNodeStateProcessHandleWay.Stop);
    this.getRealTimeProcess().getFlowProcess().getActionNodeStateProcesses().push(process);
    this.bizinstTreeBox.saveState(process);
  }

  start(stateNodeState) {
    const process = new StateNodeStateProcess();
    process.setNodeState(stateNodeState);
    process.setStateNodeStateProcessHandleWay(EStateNodeStateProcessHandleWay.start);
    this.getRealTimeProcess().getFlowProcess().getStateNodeStateProcesses().push(process);
    this.bizinstTreeBox.saveState(process);
  }

  end(stateNodeState) {
    const process = new StateNodeStateProcess();
    process.setNodeState(stateNodeState);
    process.setStateNodeStateProcessHandleWay(EStateNodeStateProcessHandleWay.end);
    this.getRealTimeProcess().getFlowProcess().getStateNodeStateProcesses().push(process);
    this.bizinstTreeBox.saveState(process);
  }

  close(stateNodeState) {
    const process = new StateNodeStateProcess();
    process.setNodeState(stateNodeState);
    process.setStateNodeStateProcessHandleWay(EStateNodeStateProcessHandleWay.close);
    this.getRealTimeProcess().getFlowProcess().getStateNodeStateProcesses().push(process);
    this.bizinstTreeBox.saveState(process);
  }

  forwardStateNodeStateChange(stateNodeState) {
    const process = new StateNodeStateProcess();
    process.setNodeState(stateNodeState);
    process.setStateNodeStateProcessHandleWay(EStateNodeStateProcessHandleWay.forwardStateChange);
    this.getRealTimeProcess().getFlowProcess().getStateNodeStateProcesses().push(process);
    this.bizinstTreeBox.saveState(process);
  }

  backwardStateNodeStateChange(stateNodeState) {
    const process = new StateNodeStateProcess();
    process.setNodeState(stateNodeState);
    process.setStateNodeStateProcessHandleWay(EStateNodeStateProcessHandleWay.backwardStateChange);
    this.getRealTimeProcess().getFlowProcess().getStateNodeStateProcesses().push(process);
    this.bizinstTreeBox.saveState(process);
  }

  takePartInStateChange(stateNodeState) {
    const process = new StateNodeStateProcess();
    process.setNodeState(stateNodeState);
    process.setStateNodeStateProcessHandleWay(EStateNodeStateProcessHandleWay.takePartIn);
    this.getRealTimeProcess().getFlowProcess().getStateNodeStateProcesses().push(process);
    this.bizinstTreeBox.saveState(process);
  }
}

export default FlowListener;
