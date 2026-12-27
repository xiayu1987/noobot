/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { deepFreeze } from "./deep-freeze.js";
import { bindRuntimeThresholds } from "./runtime-threshold-state.js";

const KiB = 1024;
const MiB = 1024 * KiB;
const MB = 1000 * 1000;

export const ANDROID_ACCESSIBILITY_SCRIPT_LENGTH = deepFreeze({
  sourceBytes: 64 * KiB,
  argumentBytes: 64 * KiB,
  resultBytes: 256 * KiB,
  messageBytes: 512 * KiB,
  memoryBytes: 64 * MiB,
  stackBytes: 512 * KiB,
});

const LENGTH_TIERS = deepFreeze({
  chars: {
    persistedChunk: 40000,
    cleanedText: 120000,
    mainContext: 25000,
    externalToolHeavy: 350000,
  },
  displayChars: {
    extensionName: 20,
    modelContextContent: 120,
    hookProgressText: 240,
    shortTrace: 1000,
    sessionSummaryArrayItem: 500,
    memoryParserCandidatePreview: 2000,
  },
  contextPreviewChars: {
    semanticTransferFileBacked: 1200,
  },
  extractionChars: {
    minTagText: 6,
    htmlProbe: 20000,
  },
  bytes: {
    connectorCommandFile: 256 * KiB,
    nativeScriptResult: 256 * KiB,
    nativeScriptSource: 100 * KiB,
    pluginMessagePayload: 256 * KiB,
    clientNonImagePreview: 1 * MiB,
    jsonlBuffer: 5 * MiB,
    directText: 8 * MiB,
    attachmentFile: 10 * MiB,
    desktopLogFile: 10 * MiB,
    attachmentTotal: 30 * MiB,
    responsesFileInput: 50 * MB,
    nativeScriptArtifact: 200 * MiB,
    workspaceAssetFile: 200 * MiB,
    openVscodeArchive: 500 * MiB,
  },
});

export const DEFAULT_LENGTH_THRESHOLDS = deepFreeze({
  androidExecution: { fileBytes: 16 * 1024 * 1024, totalBytes: 64 * 1024 * 1024 },
  modelMeasurement: {
    prefixCompareBlockBytes: 4 * KiB,
  },
  runtimeEvents: {
    maxFileBytes: 5 * 1024 * 1024,
  },
  modelProxy: {
    logFileBytes: 10 * 1024 * 1024,
  },
  diagnostics: {
    responseBytes: 2 * 1024 * 1024,
  },
  userTemplate: {
    limitedContentChars: 2000,
  },
  connectorSecrets: {
    keyBytes: 32,
    initializationVectorBytes: 12,
    saltBytes: 16,
  },
  desktop: { maxTextChars: 64, proxyHealthMaxBytes: 4 * KiB },
  rdp: {
    maxCredentialBytes: 64 * 1024,
    maxSftpFileBytes: 1024 * 1024,
    maxSftpNameChars: 128,
  },

  context: {
    phaseSummaryMessageChars: LENGTH_TIERS.chars.externalToolHeavy,
  },

  semanticTransfer: {
    directChars: LENGTH_TIERS.chars.persistedChunk,

    toolResultInlineChars: LENGTH_TIERS.chars.persistedChunk,

    toolInputOverflowChars: LENGTH_TIERS.chars.persistedChunk,

    previewChars: LENGTH_TIERS.contextPreviewChars.semanticTransferFileBacked,
  },

  memory: {
    longPromptPayloadChars: LENGTH_TIERS.chars.mainContext,

    parserCandidatePreviewChars: LENGTH_TIERS.displayChars.memoryParserCandidatePreview,

    parserRawPreviewChars: LENGTH_TIERS.extractionChars.htmlProbe,
  },

  attachments: {
    maxFileSizeBytes: LENGTH_TIERS.bytes.attachmentFile,

    maxTotalSizeBytes: LENGTH_TIERS.bytes.attachmentTotal,
  },

  clientPreview: {
    nonImageMaxBytes: LENGTH_TIERS.bytes.clientNonImagePreview,
    resourceMaxBytes: 8 * MiB,
    resourceTotalBytes: 16 * MiB,
    chatMessageNavChars: 28,
  },

  desktopLogging: {
    maxFileBytes: LENGTH_TIERS.bytes.desktopLogFile,
  },

  serviceHttp: {
    jsonBodyBytes: 20 * MiB,
    workspaceFileBytes: LENGTH_TIERS.bytes.attachmentFile,
    workspaceAssetFileBytes: LENGTH_TIERS.bytes.workspaceAssetFile,
  },

  installers: {
    versionOutputBytes: 64 * 1024,
    openVscodeArchiveBytes: LENGTH_TIERS.bytes.openVscodeArchive,
  },

  toolIO: {
    cleanedTextChars: LENGTH_TIERS.chars.cleanedText,

    runtimeCleanAnyChars: LENGTH_TIERS.chars.externalToolHeavy,

    webMinTagTextChars: LENGTH_TIERS.extractionChars.minTagText,
  },

  nativeScript: {
    resultBytes: LENGTH_TIERS.bytes.nativeScriptResult,
    sourceBytes: LENGTH_TIERS.bytes.nativeScriptSource,
    textReadBytes: LENGTH_TIERS.bytes.directText,
    binaryReadBytes: LENGTH_TIERS.bytes.workspaceAssetFile,
    processOutputBytes: LENGTH_TIERS.bytes.directText,
    inputTotalBytes: LENGTH_TIERS.bytes.nativeScriptArtifact,
    artifactTotalBytes: LENGTH_TIERS.bytes.nativeScriptArtifact,
  },

  dataProcessing: {
    responsesFileInputBytes: LENGTH_TIERS.bytes.responsesFileInput,
  },

  pluginMessage: {
    payloadBytes: LENGTH_TIERS.bytes.pluginMessagePayload,
  },

  sessionStorage: {
    partitionEntityCacheBytes: 16 * MiB,
    partitionDirectoryCacheBytes: 4 * MiB,
    executionProjectionOutputRecordBytes: 32 * MiB,
    messageReadBytes: 16 * MiB,
    quarantineTitleReadBytes: 4 * MiB,
    messageWriteBatchBytes: 16 * MiB,
    listMessagePreviewChars: 256,
    journalControlBytes: 64 * KiB,
    journalDirectoryBytes: 512,
  },

  partitionStorage: {
    partitionContentChunkBytes: 2 * KiB,
    entityPageKeyBytes: 512,
    migrationAuthorityRecordBytes: 4 * KiB,
  },
  sessionLog: {
    maxDebugQueueBytes: 1024 * 1024,
    messageChars: 4000,
    identityChars: 160,
    levelChars: 32,
    sourceChars: 120,
    maxPayloadBytes: LENGTH_TIERS.bytes.connectorCommandFile,
  },

  agentProxy: {
    maxBodyBytes: 10 * 1024 * 1024,
    webSocketMaxPayloadBytes: LENGTH_TIERS.bytes.attachmentFile,
    webSocketMaxBufferedBytes: LENGTH_TIERS.bytes.jsonlBuffer,
  },

  artifact: {
    executionEventSegmentBytes: LENGTH_TIERS.bytes.jsonlBuffer,
    executionLogBatchBytes: 5 * MiB,
    executionLogPendingBytes: 20 * MiB,
  },

  display: {
    toolOperationSubjectChars: 96,
    modelContextContentChars: LENGTH_TIERS.displayChars.modelContextContent,

    hookProgressTextChars: LENGTH_TIERS.displayChars.hookProgressText,

    attachmentExtensionChars: LENGTH_TIERS.displayChars.extensionName,

    toolResultTraceChars: LENGTH_TIERS.displayChars.shortTrace,
    mcpTaskResultPreviewChars: LENGTH_TIERS.displayChars.shortTrace,

    sessionSummaryArrayItemChars: LENGTH_TIERS.displayChars.sessionSummaryArrayItem,
  },
});

export const LENGTH_THRESHOLDS = bindRuntimeThresholds("length", DEFAULT_LENGTH_THRESHOLDS);
