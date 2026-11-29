/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { TASK_PROTOCOL_STATE, parseTaskProtocolReceipt } from "./receipt-contract.js";

export const TASK_CHECK_PROTOCOL_VERSION = 1;
export const TASK_CHECK_TOOL_NAME = "task_check";
export const TASK_CHECK_STATE = TASK_PROTOCOL_STATE;

function receiptError(message) {
  const error = new TypeError(`invalid NOOBOT_TASK_CHECK/1 receipt: ${message}`);
  error.code = "INVALID_TASK_CHECK_PROTOCOL";
  return error;
}

export function parseTaskCheckReceipt(value) {
  return parseTaskProtocolReceipt(value, { protocolError: receiptError, subject: "receipt" });
}

export function parseSuccessfulTaskCheckResult(result) {
  if (result.ok !== true) throw receiptError("successful result requires ok=true");
  if (result.protocolVersion !== TASK_CHECK_PROTOCOL_VERSION)
    throw receiptError(`result protocolVersion must be ${TASK_CHECK_PROTOCOL_VERSION}`);
  return parseTaskCheckReceipt(result.summary);
}
