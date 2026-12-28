/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { DEVELOPMENT_THRESHOLDS } from "./development-thresholds.mjs";

export function pluginTestWorkers(parallelism, availableBytes) {
  const { maxPluginTestWorkers, pluginTestWorkerBudgetBytes } = DEVELOPMENT_THRESHOLDS.testing;
  const memorySlots = Math.floor(availableBytes / pluginTestWorkerBudgetBytes);
  return Math.max(1, Math.min(maxPluginTestWorkers, parallelism, memorySlots));
}
