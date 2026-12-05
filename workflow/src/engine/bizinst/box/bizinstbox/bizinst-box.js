/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import Bizinst from "../../bizinst.js";
import Process from "../../state/process.js";
import ProcessChain from "../../state/process-chain.js";
import State from "../../state/state.js";
import SourceInfo from "../../state/currentstate/source-info.js";
import ECurrentStateSourceType from "../../state/currentstate/enums/current-state-source-type.js";
import EModelStateType from "../../state/modelstate/enums/model-state-type.js";
import EActionNodeStateProcessHandleWay from "../../state/proc/fschange/enums/action-node-state-process-handle-way.js";
import ECompositeNodeStateProcessHandleWay from "../../state/proc/fschange/enums/composite-node-state-process-handle-way.js";
import EStateNodeStateProcessHandleWay from "../../state/proc/fschange/enums/state-node-state-process-handle-way.js";
import { isFunction } from "@noobot/shared/value";

const CLEAR_PARTICIPANTS_BY_STATE_TRANSITION = new Map([
  [EStateNodeStateProcessHandleWay.start, false],
  [EStateNodeStateProcessHandleWay.end, false],
  [EStateNodeStateProcessHandleWay.forwardStateChange, false],
  [EStateNodeStateProcessHandleWay.open, true],
  [EStateNodeStateProcessHandleWay.close, true],
  [EStateNodeStateProcessHandleWay.backwardStateChange, true],
]);

class BizinstBox {
  constructor() {
    this.bizinst = null;
    this.realTimeProcess = null;
    this.resetRealTimeProcess();
  }

  setBizinst(bizinst) {
    this.bizinst = bizinst;
  }

  getBizinst() {
    return this.bizinst;
  }

  getRealTimeProcess() {
    return this.realTimeProcess;
  }

  resetRealTimeProcess() {
    this.realTimeProcess = new Process();
  }

  static createBizinst(business, model) {
    const bizinst = new Bizinst();

    business.setBizinst(bizinst);
    bizinst.setModel(model);
    bizinst.setBusiness(business);

    const processChain = new ProcessChain();
    processChain.setBizinst(bizinst);
    bizinst.setProcessChain(processChain);

    const state = new State();
    state.setBizinst(bizinst);
    bizinst.setState(state);

    return bizinst;
  }

  saveState(stateProcess) {
    if (!stateProcess) return;

    if (
      isFunction(stateProcess.getStepState) &&
      isFunction(stateProcess.getActionNodeStateProcessHandleWay)
    ) {
      this._saveActionNodeState(stateProcess);
      return;
    }
    if (isFunction(stateProcess.getCompositeNodeStateProcessHandleWay)) {
      this._saveCompositeNodeState(stateProcess);
      return;
    }
    if (isFunction(stateProcess.getStateNodeStateProcessHandleWay)) {
      this._saveStateNodeState(stateProcess);
      return;
    }
    if (isFunction(stateProcess.getModelStateType) && isFunction(stateProcess.getModelState)) {
      this._saveDiscoverModelState(stateProcess);
      return;
    }
    if (typeof stateProcess.getPathState === "function") {
      this.bizinst.getState().getBizinstModel().getPathStates().push(stateProcess.getPathState());
      return;
    }
    if (
      isFunction(stateProcess.getActionNodeState) &&
      isFunction(stateProcess.getHandleStepState)
    ) {
      this._saveAddStepState(stateProcess);
    }
  }

  _saveActionNodeState(process) {
    const stepState = process.getStepState();
    const handleWay = process.getActionNodeStateProcessHandleWay();

    if (handleWay === EActionNodeStateProcessHandleWay.Arrive) {
      this.bizinst.getState().getCurrentState().getCurrentStepStates().push(stepState);
    }
    if (handleWay === EActionNodeStateProcessHandleWay.Handle) {
      const arr = this.bizinst.getState().getCurrentState().getCurrentStepStates();
      const idx = arr.indexOf(stepState);
      if (idx >= 0) arr.splice(idx, 1);
    }
    if (handleWay === EActionNodeStateProcessHandleWay.Stop) {
      this.bizinst
        .getState()
        .getCurrentState()
        .setCurrentStateSourceType(ECurrentStateSourceType.currentBizinst);

      const sourceInfo = new SourceInfo();
      sourceInfo.setModelState(stepState);
      sourceInfo.setSourceHandleWay(handleWay);
      sourceInfo.setModelStateType(EModelStateType.ActionNodeState);
      this.bizinst.getState().getCurrentState().setSourceInfo(sourceInfo);
    }
  }

  _saveCompositeNodeState(process) {
    const handleWay = process.getCompositeNodeStateProcessHandleWay();
    if (handleWay === ECompositeNodeStateProcessHandleWay.startChildBizinst) {
      const childBizinst = process.getChildBizinst();
      this.bizinst.getChildBizinsts().push(childBizinst);
      childBizinst.setParentBizinst(this.bizinst);
    }
  }

  _saveStateNodeState(process) {
    const handleWay = process.getStateNodeStateProcessHandleWay();
    const stateNodeState = process.getNodeState();
    const currentState = this.bizinst.getState().getCurrentState();

    if (handleWay === EStateNodeStateProcessHandleWay.takePartIn) {
      currentState.getStateNodeStates().push(stateNodeState);
      return;
    }

    const clearsParticipants = CLEAR_PARTICIPANTS_BY_STATE_TRANSITION.get(handleWay);
    if (clearsParticipants === undefined)
      throw new TypeError(`Unknown state-node transition: ${handleWay}`);

    currentState.setCurrentStateSourceType(ECurrentStateSourceType.currentBizinst);
    const sourceInfo = new SourceInfo();
    sourceInfo.setModelState(stateNodeState);
    sourceInfo.setSourceHandleWay(handleWay);
    sourceInfo.setModelStateType(EModelStateType.StateNodeState);
    currentState.setSourceInfo(sourceInfo);
    if (clearsParticipants) currentState.setStateNodeStates([]);
  }

  _saveDiscoverModelState(process) {
    const modelStateType = process.getModelStateType();
    const modelState = process.getModelState();
    const bizinstModel = this.bizinst.getState().getBizinstModel();

    if (modelStateType === EModelStateType.ActionNodeState)
      bizinstModel.getActionNodeStates().push(modelState);
    if (modelStateType === EModelStateType.CompositeNodeState)
      bizinstModel.getCompositeNodeStates().push(modelState);
    if (modelStateType === EModelStateType.StateNodeState)
      bizinstModel.getStateNodeStates().push(modelState);
    if (modelStateType === EModelStateType.FlowtoState)
      bizinstModel.getFlowtoStates().push(modelState);
  }

  _saveAddStepState(process) {
    const actionNodeState = process.getActionNodeState();
    const handleStepState = process.getHandleStepState();
    const state = this.bizinst.getState();
    const stepStates = actionNodeState.getStepStates();
    const insertionIndex = process.getIndex();
    if (
      !state.getBizinstModel().getActionNodeStates().includes(actionNodeState) ||
      stepStates[insertionIndex - 1] !== handleStepState
    ) {
      throw new Error("new workflow step must follow the handled step in its action node");
    }
    const currentSteps = state.getCurrentState().getCurrentStepStates();
    const handledIndex = currentSteps.indexOf(handleStepState);
    if (handledIndex < 0) throw new Error("handled workflow step is not current");

    const stepState = process.getStepState();
    stepStates.splice(insertionIndex, 0, stepState);
    currentSteps.splice(handledIndex, 1);
    currentSteps.push(stepState);
  }

  saveProcess() {
    this.realTimeProcess.setProcessChain(this.bizinst.getProcessChain());
    this.bizinst.getProcessChain().getProcesses().push(this.realTimeProcess);
    this.resetRealTimeProcess();
  }
}

export default BizinstBox;
