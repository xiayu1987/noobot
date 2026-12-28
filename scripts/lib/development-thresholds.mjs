/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

export const DEVELOPMENT_THRESHOLDS = Object.freeze({
  testing: Object.freeze({
    httpServerBindAttempts: 16,
    httpUpgradeTimeoutMs: 5000,
    maxPluginTestWorkers: 4,
    pluginTestWorkerBudgetBytes: 512 * 1024 * 1024,
  }),
  performance: Object.freeze({
    growthWindowRounds: 2,
    relativeTolerance: 0.3,
    absoluteToleranceMs: 100,
    coldTurnMaxMs: 600000,
    warmTurnMaxMs: 600000,
    testTimeoutMs: 4200000,
    singleRoundMaxMs: 60000,
    roundGrowthTolerance: 0.3,
  }),
  time: Object.freeze({
    animationCaptureStepTimeoutMs: 30000,
    animationCaptureRunTimeoutMs: 180000,
    animationGenerationTimeoutMs: 180000,
    animationCaptureSettleMs: 500,
    animationCapturePollIntervalMs: 1000,
    animationCaptureFrameIntervalMs: 67,
    animationDemoReadyTimeoutMs: 30000,
    animationDemoFrameIntervalMs: 100,
    releasePollIntervalMs: 5 * 1000,
    releaseTimeoutMs: 30 * 60 * 1000,
    isolatedTmpMinAgeMs: 60 * 60 * 1000,
    isolatedTmpLockTimeoutMs: 30000,
    isolatedTmpLockPollMs: 10,
    modelAccessTimeoutMs: 2 * 60 * 1000,
    nativeE2eCommandTimeoutMs: 60000,
    nativeE2eDatabaseReadyTimeoutMs: 120000,
    nativeE2eDatabaseProbeTimeoutMs: 5000,
    nativeE2eDatabasePollIntervalMs: 1000,
  }),
  quantity: Object.freeze({
    topFileLimit: 10,
    reportedSampleLimit: 80,
    nestingLimit: 2,
    complexityLimit: 20,
    maxEffectiveLines: 800,
  }),
  length: Object.freeze({
    performanceHistoryMinimumContentBytes: 128 * 1024 * 1024,
    deadCodeOutputBytes: 16 * 1024 * 1024,
    sourceInventoryOutputBytes: 64 * 1024 * 1024,
    releaseOutputBytes: 1024 * 1024,
    modelAccessBodyMaxBytes: 4 * 1024 * 1024,
  }),
});
