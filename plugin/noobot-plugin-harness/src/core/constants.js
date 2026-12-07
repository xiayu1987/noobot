/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { HOOK_PHASE_STATUS } from "@noobot/hook-protocol/phase-status";
import { HARNESS_PLUGIN_DATA_RELATIVE_PATH } from "@noobot/workspace-protocol";

export const HARNESS_PLANNING_GUIDANCE_MODE = Object.freeze({
  SEPARATE_MODEL: "separate_model",
  INJECT: "inject",
});

export function resolveHarnessRunsRelativePath() {
  return `${HARNESS_PLUGIN_DATA_RELATIVE_PATH}/runs`;
}

export const HARNESS_RUN_STATUS = Object.freeze({
  RUNNING: HOOK_PHASE_STATUS.RUNNING,
  SUCCESS: HOOK_PHASE_STATUS.SUCCESS,
  ERROR: HOOK_PHASE_STATUS.ERROR,
  ABORT: HOOK_PHASE_STATUS.ABORT,
  REVIEWED: "reviewed",
});

export const HARNESS_TERMINAL_RUN_STATUSES = new Set([
  HARNESS_RUN_STATUS.SUCCESS,
  HARNESS_RUN_STATUS.ERROR,
  HARNESS_RUN_STATUS.ABORT,
]);

export const HARNESS_FLUSH_REASONS = Object.freeze({
  NONE: "",
  TERMINAL: "terminal",
  ERROR: "error",
});

export const HARNESS_FILES = Object.freeze({
  RUN_MANIFEST: "harness-run.json",
});
