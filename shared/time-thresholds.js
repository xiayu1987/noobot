/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { deepFreeze } from "./deep-freeze.js";
import interactionLimits from "./interaction-time-limits.json" with { type: "json" };
import { bindRuntimeThresholds } from "./runtime-threshold-state.js";

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const TIME_TIERS = deepFreeze({
  uiThrottleMs: 150,
  shortDelayMs: 300,
  fastProbeMs: 500,
  oneSecondMs: SECOND_MS,
  flushMs: 2000,
  hookMs: 3000,
  fiveSecondsMs: 5000,
  quickInspectMs: 6000,
  standardCommandMs: 30000,
  browserLoadMs: 45000,
  startupMs: MINUTE_MS,
  threeMinutesMs: 3 * MINUTE_MS,
  fiveMinutesMs: 5 * MINUTE_MS,
  oneHourMs: HOUR_MS,
  threeHoursMs: 3 * HOUR_MS,
  thirtyHoursMs: 30 * HOUR_MS,
  oneDayMs: DAY_MS,
  micDurationSeconds: 60,
});

export const ADB_EXECUTION_TIME = deepFreeze({
  reviewMs: 10 * MINUTE_MS,
  commandMs: 30 * SECOND_MS,
});

export const ANDROID_ACCESSIBILITY_SCRIPT_TIME = deepFreeze({
  executionLeaseMs: interactionLimits.accessibilityExecutionLeaseMs,
  durationMs: 2 * MINUTE_MS,
  cpuMs: 5 * SECOND_MS,
  monitorMs: 250,
});

export const ANDROID_VERIFICATION_TIME = deepFreeze({
  pollMs: 250,
  retryMs: 500,
  callbackMs: 1000,
  cancelMs: 1200,
  reapMs: 1800,
  heartbeatMs: 2000,
  probeMs: 3000,
  bridgeMs: 5000,
  transportMs: 15000,
  commandMs: 20000,
  readyMs: 45000,
  batterySampleMs: 60000,
  backgroundMs: 300000,
  halfHourMs: 1800000,
  twoHoursMs: 7200000,
  overnightMs: 28800000,
  startupMs: 90000,
  agentMs: 240000,
  networkMs: 100000,
  resultMs: 600000,
});

export const DEFAULT_TIME_THRESHOLDS = deepFreeze({
  androidExecution: {
    probeMs: 3000,
    bridgeMs: 5000,
    inspectMs: 100,
    monitorMs: 250,
    cancelMs: 500,
    killMs: 1000,
    shutdownMs: 1500,
    transportMs: 15000,
  },
  installers: {
    versionCheckTimeoutMs: 15000,
  },
  modelProxy: {
    logRetentionMs: 60 * 60 * 1000,
    logFlushTimeoutMs: TIME_TIERS.standardCommandMs,
  },
  model: {
    emptyResponseRetryBaseDelayMs: 500,
    transportRetryBaseDelayMs: 250,
    maxRetryDelayMs: MINUTE_MS,
    generationTimeoutMs: 15 * MINUTE_MS,
    generationPollIntervalMs: TIME_TIERS.fiveSecondsMs,
  },
  hooks: {
    defaultTimeoutMs: 3000,
  },
  fileMutation: {
    lockPollIntervalMs: 10,
    lockStaleMs: 60000,
    lockTimeoutMs: 30000,
  },
  runtimeEvents: {
    retentionDays: 7,
    cleanupIntervalMs: 60 * 1000,
  },
  connectorInstances: {
    postgresIdleTimeoutMs: 30000,
    sshCommandTimeoutMs: 30000,
    mysqlTimeoutMs: 30000,
    postgresTimeoutMs: 30000,
    sqliteTimeoutMs: 30000,
  },
  userTemplate: {
    remoteInstanceCacheTtlMs: 60 * 60 * 1000,
  },
  mcp: {
    requestTimeoutMs: 30000,
  },
  desktop: {
    connectorStatusPollIntervalMs: 5000,
    captureTimeoutMs: 10000,
    rdpConnectTimeoutMs: 15000,
    vncBannerWaitMs: 750,
    vncFirstFrameTimeoutMs: 15000,
    vncIdleTimeoutMs: 30 * 60 * 1000,
    rdpQualificationTimeoutMs: 5000,
    rdpCertificateTimeoutMs: 8000,
    sftpTrustTimeoutMs: 8000,
    sftpTransferTimeoutMs: 30000,
    sftpCleanupTimeoutMs: 2000,
    sftpHostKeyValidityMs: 300000,
    agentProxyStartupTimeoutMs: 60000,
    startupPollIntervalMs: 1000,
    crashRestartInitialDelayMs: 1000,
    crashRestartSecondDelayMs: 3000,
    crashRestartFinalDelayMs: 10000,
    dependencyDetectIntervalMs: 3000,
    dependencyDetectTimeoutMs: 90000,
    dependencyProcessTimeoutMs: 120000,
    dependencyProxyProbeTimeoutMs: 15000,
    crashRestartWindowMs: 10 * 60 * 1000,
    installerProgressIntervalMs: 30000,
    startupProgressReplayDelayMs: 3000,
    windowRecoveryDelayMs: 5000,
    healthProbeTimeoutMs: 1500,
  },
  agent: {
    runTimeoutMs: TIME_TIERS.thirtyHoursMs,
    minRunTimeoutMs: 10000,
    maxRunTimeoutMs: TIME_TIERS.thirtyHoursMs,
    hookTimeoutMs: TIME_TIERS.hookMs,
    executionLogBatchWaitMs: TIME_TIERS.uiThrottleMs,
    executionLogQueueWaitMs: TIME_TIERS.flushMs,
    authorityOutboxDeliveredRetentionMs: TIME_TIERS.fiveMinutesMs,
    authorityOutboxCompactIntervalMs: TIME_TIERS.standardCommandMs,
    terminalResolutionRetryDelayMs: 250,
  },

  sessionPageSnapshots: {
    idleMs: MINUTE_MS,
    maxAgeMs: TIME_TIERS.fiveMinutesMs,
  },
  memory: {
    summaryTimeoutMs: TIME_TIERS.fiveMinutesMs,
  },

  tools: {
    nativeBrowserMaxWaitMs: 30000,
    nativeCapabilityGraceMs: 5000,
    nativeFeatureProbeTimeoutMs: TIME_TIERS.standardCommandMs,
    nativeFeatureCacheTtlMs: TIME_TIERS.fiveMinutesMs,
    dockerExecuteTimeoutMs: 10000,
    nativeScriptForceKillGraceMs: 2000,
    inlineExecutionDeadlineMs: TIME_TIERS.fiveMinutesMs,
    foregroundWaitMs: TIME_TIERS.fiveMinutesMs,
    taskStopMs: 5000,
    taskForceMs: 10000,
    taskReconcileMs: 30000,
    taskActivityFlushMs: 500,
    taskRecoveryMs: 60000,
    backgroundOverdueMs: 30 * MINUTE_MS,
    managedExecutionDeadlineMs: TIME_TIERS.threeHoursMs,
    browserDevtoolsPortPollIntervalMs: 250,
    processForceKillGraceMs: TIME_TIERS.flushMs,
    processSettleGraceMs: TIME_TIERS.hookMs,
    processExitPollMs: 30,
    processControlTimeoutMs: TIME_TIERS.standardCommandMs,
    nativeTaskCleanupRetryDelayMs: 100,
    dockerLockWaitTimeoutMs: TIME_TIERS.oneHourMs,
  },

  agentProxy: {
    fixedWindowMs: 60000,
    upstreamCloseGraceMs: 2000,
    channelRetentionMs: 10 * 60 * 1000,
    apiKeyRetentionMs: 24 * 60 * 60 * 1000,
    cleanupIntervalMs: 15000,
    requestIdTtlMs: 11 * 60 * 1000,
    httpUpstreamTimeoutMs: 60000,
    httpRateLimitWindowMs: 60000,
    wsRateLimitWindowMs: 60000,
    ideWsRateLimitWindowMs: 60000,
    ideHttpRateLimitWindowMs: 60000,
    webSocketHeartbeatIntervalMs: TIME_TIERS.standardCommandMs,
    webSocketHeartbeatTimeoutMs: TIME_TIERS.startupMs,
    dataPlaneMetricsIntervalMs: 10000,
    reconnectSnapshotTimeoutMs: TIME_TIERS.quickInspectMs,
    turnLifecycleReceiptTimeoutMs: TIME_TIERS.flushMs,
    invalidUpstreamFrameWindowMs: 10000,
  },

  capability: {
    harnessHookMinTimeoutMs: TIME_TIERS.fiveMinutesMs,
  },

  openvscode: {
    startTimeoutMs: TIME_TIERS.startupMs,
    idleTimeoutMs: TIME_TIERS.threeHoursMs,
    cleanupIntervalMs: TIME_TIERS.startupMs,
    shutdownGraceMs: TIME_TIERS.fiveSecondsMs,
    touchPersistIntervalMs: TIME_TIERS.standardCommandMs,
    portProbeTimeoutMs: TIME_TIERS.fastProbeMs,
    waitProbeTimeoutMs: 350,
  },

  client: {
    androidDownloadFrameTimeoutMs: TIME_TIERS.standardCommandMs,
    systemConfigActivationPollIntervalMs: TIME_TIERS.flushMs,
    sessionLongPressDelayMs: TIME_TIERS.fastProbeMs,
    micDurationRefreshIntervalMs: 1000,
    taskElapsedRefreshIntervalMs: TIME_TIERS.oneSecondMs,
    thinkingElapsedRefreshIntervalMs: 1000,
    notePrebufferMaxMs: 180,
    notePlaybackHorizonMs: 360,
    chatMessageNavigatorScrollLockMs: 1400,
    wsReconnectTimeoutMs: 15000,
    sessionEventResumeDebounceMs: 100,
    sessionEventRetryBaseMs: TIME_TIERS.oneSecondMs,
    sessionEventRetryMaxMs: TIME_TIERS.standardCommandMs,
    sessionLogReconnectBaseDelayMs: TIME_TIERS.oneSecondMs,
    sessionLogReconnectMaxDelayMs: TIME_TIERS.startupMs,
    sessionLogDebugTtlMs: TIME_TIERS.fiveSecondsMs,
    monotonicActionStopTimeoutMs: TIME_TIERS.hookMs,
    monotonicActionStopPollIntervalMs: 50,
    micMaxDurationSeconds: TIME_TIERS.micDurationSeconds,
    terminalTurnRetentionMs: TIME_TIERS.oneDayMs,
    admissionRetryMinDelayMs: 250,
    admissionRetryMaxDelayMs: MINUTE_MS,
  },

  service: {
    httpAdmissionWindowMs: 60000,
    apiKeyTtlMs: TIME_TIERS.oneDayMs,
    resourceAccessTtlMs: TIME_TIERS.oneHourMs,
    orphanedTurnRecoveryGraceMs: TIME_TIERS.standardCommandMs,
    userInteractionTimeoutMs: interactionLimits.userInteractionTimeoutMs,
    sessionLogMinIntervalMs: TIME_TIERS.startupMs,
    startupProgressIntervalMs: TIME_TIERS.oneSecondMs,
    startupHeartbeatIntervalMs: 10 * SECOND_MS,
    startupUnresponsiveTimeoutMs: 2 * MINUTE_MS,
    startupStallTimeoutMs: TIME_TIERS.fiveMinutesMs,
  },
  cli: {
    healthProbeMs: TIME_TIERS.fastProbeMs,
  },
});

export const TIME_THRESHOLDS = bindRuntimeThresholds("time", DEFAULT_TIME_THRESHOLDS);
