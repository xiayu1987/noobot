/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import ActionRecord from "../../action-record.js";
import ProcessRecord from "../../process-record.js";
import BizinstBox from "./bizinst-box.js";

class BizinstTreeBox {
  constructor() {
    this.bizinstTreeRecord = null;
    this.box = new BizinstBox();
    this.hasProcess = false;
  }

  setBizinstTreeRecord(bizinstTreeRecord) {
    this.bizinstTreeRecord = bizinstTreeRecord;
  }

  getBizinstTreeRecord() {
    return this.bizinstTreeRecord;
  }

  setBizinst(bizinst) {
    this.box.setBizinst(bizinst);
  }

  getBizinst() {
    return this.box.getBizinst();
  }

  getRealTimeProcess() {
    return this.box.getRealTimeProcess();
  }

  saveState(stateProcess) {
    this.box.saveState(stateProcess);
    this.hasProcess = true;
  }

  saveProcess(action) {
    const actionRecord = new ActionRecord();
    actionRecord.setAction(action);
    actionRecord.setSort((this.bizinstTreeRecord.getActionRecords() || []).length);

    const processRecords = [];
    actionRecord.setProcessRecords(processRecords);
    this.bizinstTreeRecord.getActionRecords().push(actionRecord);

    if (!this.hasProcess) return;

    const processRecord = new ProcessRecord();
    processRecord.setBizinst(this.getBizinst());
    processRecord.setProcess(this.getRealTimeProcess());
    processRecords.push(processRecord);
    this.box.saveProcess();
    this.hasProcess = false;
  }
}

export default BizinstTreeBox;
