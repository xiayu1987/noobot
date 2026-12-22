/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { deepFreeze } from "./deep-freeze.js";
import { bindRuntimeThresholds } from "./runtime-threshold-state.js";

const QUANTITY_TIERS = deepFreeze({
  localContext: 2,
  shallowDepth: 3,
  smallFiles: 8,
  smallDisplay: 10,
  standardBatch: 50,
  webTextLines: 4000,
});

export const CHARACTER_ANIMATION_QUANTITIES = Object.freeze({ colliderSampleBlockSize: 32 });

export const DEFAULT_QUANTITY_THRESHOLDS = deepFreeze({
  androidExecution: { maxFiles: 4096 },
  service: {
    httpConnectionLimit: 360,
    httpMutationLimit: 360,
    httpReadLimit: 1800,
  },
  runtimeEvents: {
    maxArchives: 20,
    maxCachedFiles: 512,
    batchMaxRecords: 100,
  },
  connectorInstances: {
    mysqlPoolLimit: 4,
    postgresPoolMax: 5,
  },
  rdp: {
    maxBitmapPixels: 16 * 1024 * 1024,
  },
  eventProtocol: {
    thinkingToolEventLimit: QUANTITY_TIERS.smallDisplay,
    authorityOutboxPageSize: 256,
    authorityOutboxPendingBatchSize: 100,
  },
  backgroundTasks: {
    eventBatchSize: 128,
  },
  longMemory: {
    workAssistantCollaborationMaxItems: 5,
    workQualityStandardsMaxItems: 5,
    workWorkStyleMaxItems: 5,
    workToolsMethodsMaxItems: 8,
    workLongTermProjectsMaxItems: 3,
    historyPreferencesCommonTopicsMaxItems: 8,
    socialImportantRelationshipsMaxItems: 5,
    personalityEmotionalTendenciesMaxItems: 3,
    personalityTraitsMaxItems: 5,
    interestsPreferredActivitiesMaxItems: 3,
    interestsFavoriteMusicMaxItems: 3,
    interestsFavoriteMoviesMaxItems: 5,
    interestsFavoriteBooksMaxItems: 5,
    interestsHobbiesMaxItems: 5,
  },
  sessionPageSnapshots: {
    readers: 32,
  },
  contextProtocol: {
    turnSummaryCheckpointReceiptLimit: 50,
  },
  memory: {
    maxItems: 30,
  },

  attachments: {
    maxFileCount: QUANTITY_TIERS.smallFiles,
  },
  clientPreview: {
    maxResourceFiles: 64,
    resourceConcurrency: 4,
    maxTableRows: 2000,
    maxTableColumns: 100,
    maxTableCells: 10000,
  },

  toolIO: {
    readMaxLines: 1000,

    readMaxLinesLimit: 5000,

    searchMaxResults: QUANTITY_TIERS.standardBatch,

    searchMaxResultsLimit: 500,

    searchContextLines: QUANTITY_TIERS.localContext,

    searchContextLinesLimit: 20,

    patchFailureContextRadius: QUANTITY_TIERS.shallowDepth,
  },

  diagnostics: {
    modelContextPreviewLimit: 40,
    executionReportSlowestToolCalls: 5,
  },

  web: {
    maxRedirects: 8,

    textMaxLines: QUANTITY_TIERS.webTextLines,
  },

  desktop: { maxFramebufferPixels: 16 * 1024 * 1024, logRetainCount: 5 },

  client: {
    resendDebugLimit: 12,
    toolLogDebugLimit: 20,
    consumedEventIdsLimit: 1000,

    messageAnchorScrollOffsetPx: 16,

    messageAnchorCurrentThresholdPx: 24,

    messageListEstimatedRowHeightPx: 180,

    messageListInitialViewportHeightPx: 900,

    messageListVirtualOverscan: QUANTITY_TIERS.localContext,

    attachmentListEstimatedRowHeightPx: 48,

    attachmentListViewportHeightPx: 320,

    attachmentListVirtualOverscan: QUANTITY_TIERS.localContext,

    thinkingDetailEstimatedRowHeightPx: 32,

    thinkingDetailInitialViewportHeightPx: 600,

    thinkingDetailVirtualOverscan: QUANTITY_TIERS.smallFiles,

    frameHealthTopScriptLimit: 3,

    sessionListRecentDayGroupCount: 7,
  },

  sessionStorage: {
    messagePageSize: 256,
    messageReadPageSize: 64,
    resourceSnapshotPageSize: 1,
  },
  partitionStorage: {
    entityDirectoryMaxEntries: 32,
    journalJsonMaxDepth: 64,
    entityPageWriteVectorLimit: 64,
    recordReadConcurrency: 4,
    retainedReadFiles: 8,
  },

  sessionLog: {
    maxBatchSize: 100,

    maxQueueSize: 500,

    maxDebugQueueSize: 100,
  },

  agentProxy: {
    fixedWindowMaxRequests: 300,
    maxChannelEvents: 2000,
    maxConnections: 1000,
    httpRateLimitMaxRequests: 540,
    wsRateLimitMaxUpgrades: 240,
    ideWsRateLimitMaxUpgrades: 180,
    ideHttpRateLimitMaxRequests: 6000,
    invalidUpstreamFrameLimit: 5,
    commandRemovalHistoryLimit: 256,
  },
});

export const QUANTITY_THRESHOLDS = bindRuntimeThresholds("quantity", DEFAULT_QUANTITY_THRESHOLDS);
