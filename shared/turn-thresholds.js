/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { deepFreeze } from "./deep-freeze.js";
import { bindRuntimeThresholds } from "./runtime-threshold-state.js";

export const DEFAULT_TURN_THRESHOLDS = deepFreeze({
  model: {
    maxTotalAttempts: 8,
    transportMaxAttempts: 3,
    generationMaxAttempts: 1,
    reasoningOnlyMaxAttempts: 1,
    emptyResponseMaxAttempts: 3,
    toolCallMismatchMaxAttempts: 1,
    diagnosticMaxAttempts: 1,
  },
  modelRuntime: {
    anthropicPauseTurnMaxContinuations: 3,
  },
  agent: {
    maxToolLoopTurns: 10000,

    toolLoopLimitBufferTurns: 5,

    phaseSummaryLoopTurns: 30,
    phaseSummaryTextLoopTurns: 20,
    phaseSummaryProgrammingLoopTurns: 50,

    taskCheckLoopTurns: 10,

    helpPromptLoopTurns: 50,

    toolFailureHelpCount: 3,
  },

  session: {
    mainModelHistoryRoundLimit: 5,
  },

  subTasks: {
    callMcpTaskMaxToolLoopTurns: 6,

    mcpTaskMaxTurns: 12,
  },

  capability: {
    miniRunnerMaxToolTurns: 5,
  },

  tools: {
    nativeTaskCleanupMaxRetries: 10,
    browserDevtoolsPortReadAttempts: 60,
  },

  transport: {
    turnLifecycleDeliveryMaxAttempts: 3,
  },

  client: {
    admissionMaxRetries: 3,
  },
});

export const TURN_THRESHOLDS = bindRuntimeThresholds("turn", DEFAULT_TURN_THRESHOLDS);
