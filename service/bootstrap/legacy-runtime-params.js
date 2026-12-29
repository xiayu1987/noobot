/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { RUNTIME_PARAMS_SCHEMA_VERSION, runtimeParamsError } from "@noobot/shared/runtime-params";
import { isPlainObject } from "@noobot/shared/value";

const retiredRuntimeParams = [
  ["quantity.client.executionLogDisplayLimit", 2, 1000000],
  ["length.artifact.artifactEventJournalCacheBytes", 3, 2147483647],
  ["length.artifact.authorityOutboxJournalTailGuardBytes", 3, 2147483647],
  ["length.artifact.turnMaterializerIdentityCacheBytes", 3, 2147483647],
  ["length.artifact.turnMaterializerPayloadCacheBytes", 3, 2147483647],
  ["length.artifact.verifiedCheckpointIdentityCacheBytes", 3, 2147483647],
  ["length.artifact.verifiedSnapshotCacheBytes", 3, 2147483647],
  ["length.contextPreview.planningCompactTextChars", 3, 536870888],
  ["length.toolIO.connectorCommandFileBytes", 3, 2147483647],
  ["quantity.agentProxy.maxReplayEvents", 3, 1000000],
  ["quantity.artifact.checkpointVerificationConcurrency", 3, 1000000],
  ["quantity.eventProtocol.authorityOutboxProjectionCacheSessions", 3, 1000000],
  ["quantity.web.readableExtractMaxLines", 3, 1000000],
  ["time.agent.snapshotIdentityGuardMs", 3, 2147483647],
  ["turn.subTasks.processConnectorToolMaxToolLoopTurns", 3, 1000000],
  ["turn.subTasks.processContentTaskMaxToolLoopTurns", 3, 1000000],
  ["time.client.panelResizeThrottleMs", 5, 2147483647],
  ["time.tools.taskHeartbeatMs", 6, 2147483647],
  ["time.tools.taskStaleMs", 6, 2147483647],
];

const MOVED_PLUGIN_RUNTIME_PARAM_KEYS = Object.freeze({
  "length.harness.relayInjectionMaxChars": "plugin:harness:relayMaxChars",
  "quantity.harness.incrementalMessageCacheEntries": "plugin:harness:auxiliarySnapshotMaxEntries",
  "length.contextPreview.harnessDynamicPolicyPromptChars":
    "plugin:harness:dynamicPolicyPromptMaxChars",
  "quantity.harness.completedDialogIds": "plugin:harness:completedDialogIds",
  "turn.harness.modeThresholds.full.summaryTurns": "plugin:harness:fullSummaryTurns",
  "turn.harness.modeThresholds.full.planUpdateTriggerTurns":
    "plugin:harness:fullPlanUpdateTriggerTurns",
  "turn.harness.modeThresholds.full.phaseAcceptanceTriggerTurns":
    "plugin:harness:fullPhaseAcceptanceTriggerTurns",
  "turn.harness.modeThresholds.programming.summaryTurns": "plugin:harness:programmingSummaryTurns",
  "turn.harness.modeThresholds.programming.planUpdateTriggerTurns":
    "plugin:harness:programmingPlanUpdateTriggerTurns",
  "turn.harness.modeThresholds.programming.phaseAcceptanceTriggerTurns":
    "plugin:harness:programmingPhaseAcceptanceTriggerTurns",
  "turn.harness.modeThresholds.text.summaryTurns": "plugin:harness:textSummaryTurns",
  "turn.harness.modeThresholds.text.planUpdateTriggerTurns":
    "plugin:harness:textPlanUpdateTriggerTurns",
  "turn.harness.modeThresholds.text.phaseAcceptanceTriggerTurns":
    "plugin:harness:textPhaseAcceptanceTriggerTurns",
  "turn.harness.planning.planUpdateRevisionMaxAttempts":
    "plugin:harness:planUpdateRevisionMaxAttempts",
  "turn.harness.planning.planUpdateRefinementMaxAttempts":
    "plugin:harness:planUpdateRefinementMaxAttempts",
  "turn.harness.planning.captureMaxAttempts": "plugin:harness:planningCaptureMaxAttempts",
  "length.display.planningRawOutputPreviewChars": "plugin:harness:planningRawOutputPreviewChars",
  "length.contextPreview.planningContextGoalChars": "plugin:harness:planningContextGoalChars",
  "length.context.harnessSummaryMessageChars": "plugin:harness:summaryMessageChars",
  "turn.harness.guidance.failureConsecutive": "plugin:harness:guidanceConsecutiveToolFailures",
  "turn.harness.guidance.failureAccumulated": "plugin:harness:guidanceTotalToolFailures",
  "time.harness.manifestCacheMaxAgeMs": "plugin:harness:manifestCacheMaxAgeMs",
  "time.harness.manifestCleanupIntervalMs": "plugin:harness:manifestCleanupIntervalMs",
  "time.harness.fsmCacheMaxAgeMs": "plugin:harness:fsmCacheMaxAgeMs",
  "time.harness.fsmCacheCleanupIntervalMs": "plugin:harness:fsmCacheCleanupIntervalMs",
  "turn.harness.pendingWarnCooldownTurns": "plugin:harness:pendingWarnCooldownTurns",
  "length.display.harnessPreviewChars": "plugin:harness:maxPreviewChars",
  "turn.harness.pendingTtlHookTurns": "plugin:harness:pendingTtlHookTurns",
  "time.harness.manifestDebounceMs": "plugin:harness:manifestDebounceMs",
  "quantity.harness.maxRuns": "plugin:harness:maxRuns",
  "time.harness.maxRunAgeDays": "plugin:harness:maxRunAgeDays",
  "time.harness.cleanupGraceMs": "plugin:harness:cleanupGraceMs",
  "length.contextPreview.workflowCompactTextChars": "plugin:workflow:planningToolDescriptionChars",
  "length.contextPreview.workflowSemanticTextPreviewChars": "plugin:workflow:semanticPreviewChars",
  "time.workflow.nodeAgentTimeoutMs": "plugin:workflow:nodeAgentTimeoutMs",
  "time.workflow.timeoutMs": "plugin:workflow:timeoutMs",
  "quantity.harness.jsonlFlushMaxSize": "plugin:harness:jsonlFlushMaxSize",
  "time.harness.jsonlFlushMaxTimeMs": "plugin:harness:jsonlFlushMaxTimeMs",
  "time.harness.jsonlRetryBaseDelayMs": "plugin:harness:jsonlRetryBaseDelayMs",
  "time.harness.jsonlRetryMaxDelayMs": "plugin:harness:jsonlRetryMaxDelayMs",
  "turn.harness.jsonl.flushMaxRetry": "plugin:harness:jsonlFlushMaxRetry",
  "quantity.harness.jsonlMaxBufferEntries": "plugin:harness:jsonlMaxBufferEntries",
  "length.harness.jsonlMaxBufferBytes": "plugin:harness:jsonlMaxBufferBytes",
  "length.harness.jsonlFileBytes": "plugin:harness:jsonlFileBytes",
  "quantity.harness.jsonlMaxFiles": "plugin:harness:jsonlMaxFiles",
  "time.harness.hookTimeoutMs": "plugin:harness:timeoutMs",
  "time.harness.capabilityModelTimeoutMs": "plugin:harness:capabilityModelTimeoutMs",
  "time.harness.capabilityModelHookGraceMs": "plugin:harness:capabilityModelHookGraceMs",
  "time.harness.flushHookTimeoutMs": "plugin:harness:flushHookTimeoutMs",
});

const INEFFECTIVE_PLUGIN_RUNTIME_PARAM_KEYS = Object.freeze({
  "turn.harness.miniRunnerMaxTurns": "Harness capability model did not bind tools",
  "turn.workflow.miniRunnerMaxTurns": "Workflow capability model did not bind tools",
  "length.contextPreview.workflowResultTextChars":
    "Workflow node result truncation did not use this override",
});

function removeRetiredOverrides(overrides, sourceVersion) {
  const removed = [];
  for (const [key, retiredAt, maximum] of retiredRuntimeParams) {
    if (sourceVersion >= retiredAt || !Object.hasOwn(overrides, key)) continue;
    const value = overrides[key];
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
      throw runtimeParamsError("INVALID_RUNTIME_PARAM_VALUE", `invalid value for ${key}`);
    }
    delete overrides[key];
    removed.push({ key, value });
  }
  return removed;
}

function renamePluginOverrides(overrides) {
  const moved = [];
  for (const [key, reason] of Object.entries(INEFFECTIVE_PLUGIN_RUNTIME_PARAM_KEYS)) {
    if (Object.hasOwn(overrides, key)) throw new Error(`${key}: ${reason}; remove it explicitly`);
  }
  for (const [from, to] of Object.entries(MOVED_PLUGIN_RUNTIME_PARAM_KEYS)) {
    if (!Object.hasOwn(overrides, from)) continue;
    if (Object.hasOwn(overrides, to)) throw new Error(`both ${from} and ${to} are configured`);
    const value = overrides[from];
    overrides[to] = value;
    delete overrides[from];
    moved.push({ from, to, value });
  }
  return moved;
}

export function transformLegacyRuntimeParams(document) {
  const schemaVersion = document?.schemaVersion;
  const report = {
    sourceSchemaVersion: schemaVersion,
    targetSchemaVersion: RUNTIME_PARAMS_SCHEMA_VERSION,
    moved: [],
    removed: [],
  };
  const obsoleteAnalysisKeys = ["full", "programming", "text"].flatMap((scenario) => [
    `turn.harness.modeThresholds.${scenario}.analysisTurns`,
    `plugin:harness:${scenario}AnalysisTurns`,
  ]);
  const configured = obsoleteAnalysisKeys.filter((key) =>
    Object.hasOwn(document?.overrides ?? {}, key),
  );
  if (configured.length) {
    const details = configured.map((key) => `${key}=${document.overrides[key]}`).join(", ");
    throw new Error(
      `Analysis intensity is now a per-scenario composer quick setting. Review and remove these global overrides explicitly: ${details}`,
    );
  }
  if (![1, 2, 3, 4, 5].includes(schemaVersion)) return { document, report };
  if (!isPlainObject(document.overrides)) {
    throw runtimeParamsError("INVALID_RUNTIME_PARAMS", "overrides must be an object");
  }
  const overrides = { ...document.overrides };
  report.removed = removeRetiredOverrides(overrides, schemaVersion);
  if (schemaVersion < 4) report.moved = renamePluginOverrides(overrides);
  return {
    document: { ...document, schemaVersion: RUNTIME_PARAMS_SCHEMA_VERSION, overrides },
    report,
  };
}
