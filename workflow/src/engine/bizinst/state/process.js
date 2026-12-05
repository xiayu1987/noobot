/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import CanPersistenceBase from "../../../can-persistence-base.js";
import FlowProcess from "./proc/fschange/flow-process.js";

class Process extends CanPersistenceBase {
  constructor() {
    super();
    this.processChain = null;
    this.flowProcess = null;
    this.flowProcess = new FlowProcess();
  }
  setProcessChain(processChain) {
    this.processChain = processChain;
  }
  getProcessChain() {
    return this.processChain;
  }
  setFlowProcess(flowProcess) {
    this.flowProcess = flowProcess;
  }
  getFlowProcess() {
    return this.flowProcess;
  }
}

export default Process;
