/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import WorkFlowContext from "../work-flow-context.js";
import BizinstBox from "../bizinst/box/bizinstbox/bizinst-box.js";
import ModelBoxFactory from "../bizinst/box/modelbox/model-box-factory.js";
import ModelStateBoxFactory from "../bizinst/box/modelstatebox/model-state-box-factory.js";
import ENodeType from "../../design/model/node/enums/node-type.js";
import EStateType from "../../design/model/node/enums/state-type.js";
import CantFlowException from "../exception/cant-flow-exception.js";
import FlowPolicyException from "../exception/flow-policy-exception.js";

class BizinstFlowEngine {
  static instance = new BizinstFlowEngine();

  static getInstance() {
    return BizinstFlowEngine.instance;
  }

  createBizinst(business, model) {
    return BizinstBox.createBizinst(business, model);
  }

  startBizinst(bizinst, flowListener) {
    if (!bizinst || !flowListener) return;
    const stateNodeBox = this.getStartNodeBox(bizinst.getModel());
    if (!stateNodeBox) return;
    const stateNodeState = stateNodeBox.createNodeState(bizinst.getState().getBizinstModel());
    this._startBizinstWithState(bizinst, stateNodeState, flowListener);
  }

  openBizinst(bizinst, flowListener) {
    if (!bizinst || !flowListener) return;
    const stateNodeStates = bizinst.getState().getCurrentState().getStateNodeStates() || [];
    for (const stateNodeState of stateNodeStates) {
      this._goPreFromNodeState(bizinst, stateNodeState, flowListener);
    }
    const source = bizinst.getState().getCurrentState().getSourceInfo?.()?.getModelState?.();
    if (source) flowListener.open(bizinst, source);
  }

  stopBizinst(bizinst, currentStepState, flowListener) {
    if (!bizinst || !currentStepState || !flowListener) return;
    flowListener.stop(bizinst, currentStepState);
  }

  goNext(bizinst, currentStepState, flowListener) {
    if (!bizinst || !currentStepState || !flowListener) return;
    const stepStateBox = this.getModelStateBoxFactory().getStepStateBox(currentStepState);
    const currentActionNodeState = currentStepState.getActionNodeState();
    const nextStepState = stepStateBox.getNextStepState();
    if (nextStepState) {
      flowListener.arriveStepState(bizinst, nextStepState);
    } else {
      this._goNextFromNodeState(bizinst, currentActionNodeState, flowListener);
    }
    flowListener.handleStepState(bizinst, currentStepState);
  }

  goPre(bizinst, currentStepState, flowListener) {
    if (!bizinst || !currentStepState || !flowListener) return;
    const stepStateBox = this.getModelStateBoxFactory().getStepStateBox(currentStepState);
    const currentActionNodeState = currentStepState.getActionNodeState();
    const currentActionNodeStateBox =
      this.getModelStateBoxFactory().getActionNodeStateBox(currentActionNodeState);
    const preStepState = stepStateBox.getPreStepState();

    if (!preStepState) {
      const toThisPathState = currentActionNodeStateBox.getToThisPathState?.();
      if (toThisPathState) this._goPreFromPathState(bizinst, toThisPathState, flowListener);
    } else {
      flowListener.arriveStepState(bizinst, preStepState);
    }
    flowListener.handleStepState(bizinst, currentStepState);
  }

  _startBizinstWithState(bizinst, stateNodeState, flowListener) {
    if (!bizinst || !stateNodeState || !flowListener) return;
    flowListener.discoverModelState(bizinst, stateNodeState);
    this._goNextFromNodeState(bizinst, stateNodeState, flowListener);
    flowListener.start(bizinst, stateNodeState);
  }

  _goNextFromNodeState(bizinst, currentNodeState, flowListener) {
    if (!bizinst || !currentNodeState || !flowListener) return;
    const currentNodeStateBox = this.getNodeStateBox(currentNodeState);
    const flowtos = currentNodeStateBox.getNodeStartFlowtos();

    let canFlowtoCount = 0;
    for (const flowto of flowtos) {
      const flowtoBox = this.getModelBoxFactory().getFlowtoBox(flowto);
      if (!flowtoBox.canFlow(bizinst)) continue;
      canFlowtoCount++;

      const currentNode = currentNodeState.getNode();
      const currentNodeType = currentNode.getNodeType();
      const currentNodeAllowsParallelOutgoing =
        currentNodeType === ENodeType.ActionNode ||
        (currentNodeType === ENodeType.StateNode &&
          currentNode.getStateType() === EStateType.Branch);
      if (!currentNodeAllowsParallelOutgoing && canFlowtoCount > 1) {
        throw new FlowPolicyException("Multiple flowtos match the conditions.");
      }

      const flowtoState = flowtoBox.createFlowtoState(bizinst.getState().getBizinstModel());
      flowListener.discoverModelState(bizinst, flowtoState);

      this._arriveFromFlowto(bizinst, currentNodeState, flowtoState, flowListener);
    }
    if (canFlowtoCount === 0) {
      throw new CantFlowException("No flowto matches the conditions.");
    }
  }

  _getNodeBox(node) {
    const factory = this.getModelBoxFactory();
    switch (node.getNodeType()) {
      case ENodeType.ActionNode:
        return factory.getActionNodeBox(node);
      case ENodeType.CompositeNode:
        return factory.getCompositeNodeBox(node);
      case ENodeType.StateNode:
        return factory.getStateNodeBox(node);
      default:
        throw new TypeError(`Invalid workflow node type: ${node.getNodeType()}`);
    }
  }

  _arriveFromFlowto(bizinst, currentNodeState, flowtoState, flowListener) {
    const flowtoStateBox = this.getModelStateBoxFactory().getFlowtoStateBox(flowtoState);
    const endNode = flowtoStateBox.getFlowtoState().getFlowto().getEndNode();
    const bizinstModel = bizinst.getState().getBizinstModel();
    const nextNodeState = this._getNodeBox(endNode).createNodeState(bizinstModel);
    const pathState = flowtoStateBox.createPathState(bizinstModel, currentNodeState, nextNodeState);
    flowListener.discoverModelState(bizinst, nextNodeState);
    flowListener.goThrough(bizinst, pathState, 1);

    if (endNode.getNodeType() === ENodeType.ActionNode) {
      const nextNodeStateBox = this.getNodeStateBox(nextNodeState);
      flowListener.arriveStepState(bizinst, nextNodeStateBox.getFirstStepState());
      return;
    }
    if (endNode.getNodeType() === ENodeType.CompositeNode) {
      flowListener.startChildBizinst(bizinst, nextNodeState);
      this.startBizinst(nextNodeState.getBizinst(), flowListener);
      return;
    }
    this._forwardStateNodeState(bizinst, nextNodeState, flowListener);
  }

  _forwardStateNodeState(bizinst, nodeState, flowListener) {
    const nodeStateBox = this.getNodeStateBox(nodeState);
    flowListener.takePartInStateChange(bizinst, nodeState);
    if (!nodeStateBox.canForwardChange(bizinst)) return;
    const node = nodeState.getNode();
    const stateType = node.getStateType();
    const hasOutgoingFlowto =
      this.getModelBoxFactory().getStateNodeBox(node).getNodeStartFlowtos().length > 0;
    if (stateType === EStateType.End || (stateType === EStateType.Merge && !hasOutgoingFlowto)) {
      flowListener.end(bizinst, nodeState);
      return;
    }
    this._goNextFromNodeState(bizinst, nodeState, flowListener);
    flowListener.forwardStateNodeStateChange(bizinst, nodeState);
  }

  _goPreFromNodeState(bizinst, currentNodeState, flowListener) {
    const currentNodeStateBox = this.getNodeStateBox(currentNodeState);
    const toThisPathState = currentNodeStateBox?.getToThisPathState?.();
    if (toThisPathState) this._goPreFromPathState(bizinst, toThisPathState, flowListener);
  }

  _goPreFromPathState(bizinst, pathState, flowListener) {
    const preNodeState = pathState.getStartNodeState();
    flowListener.goThrough(bizinst, pathState, 0);

    if (preNodeState.getNode().getNodeType() === ENodeType.ActionNode) {
      const preActionNodeStateBox =
        this.getModelStateBoxFactory().getActionNodeStateBox(preNodeState);
      flowListener.arriveStepState(bizinst, preActionNodeStateBox.getLastStepState());
      return;
    }
    if (preNodeState.getNode().getNodeType() === ENodeType.CompositeNode) {
      flowListener.openChildBizinst(bizinst, preNodeState);
      this.openBizinst(preNodeState.getBizinst(), flowListener);
      return;
    }
    const preStateNodeStateBox = this.getModelStateBoxFactory().getStateNodeStateBox(preNodeState);
    if (preStateNodeStateBox.canBackwardChange(bizinst)) {
      const stateType = preNodeState.getNode().getStateType();
      if (stateType === EStateType.Start || stateType === EStateType.Branch) {
        flowListener.close(bizinst, preNodeState);
      } else {
        flowListener.backwardStateNodeStateChange(bizinst, preNodeState);
      }
    }
  }

  getNodeStateBox(nodeState) {
    const factory = this.getModelStateBoxFactory();
    switch (nodeState.getNode().getNodeType()) {
      case ENodeType.ActionNode:
        return factory.getActionNodeStateBox(nodeState);
      case ENodeType.CompositeNode:
        return factory.getCompositeNodeStateBox(nodeState);
      case ENodeType.StateNode:
        return factory.getStateNodeStateBox(nodeState);
      default:
        throw new TypeError(`Invalid workflow node type: ${nodeState.getNode().getNodeType()}`);
    }
  }

  getStartNodeBox(model) {
    const modelBox = this.getModelBoxFactory().getModelBox(model);
    const stateNode = modelBox.getStartNode();
    return this.getModelBoxFactory().getStateNodeBox(stateNode);
  }

  getEndNodeBox(model) {
    const modelBox = this.getModelBoxFactory().getModelBox(model);
    const stateNode = modelBox.getEndNode();
    return this.getModelBoxFactory().getStateNodeBox(stateNode);
  }

  getModelStateBoxFactory() {
    return (
      WorkFlowContext.getInstance().getContextBean(WorkFlowContext.MODELSTATEBOXFACTORYNAME) ||
      ModelStateBoxFactory.getInstance()
    );
  }

  getModelBoxFactory() {
    return (
      WorkFlowContext.getInstance().getContextBean(WorkFlowContext.MODELBOXFACTORYNAME) ||
      ModelBoxFactory.getInstance()
    );
  }
}

export default BizinstFlowEngine;
