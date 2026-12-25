/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export default {
  androidExecution: {
    fileBytes: {
      name: "Maximum bytes per file",
      description: "Maximum bytes per file for Android execution.",
    },
    totalBytes: {
      name: "Maximum bytes per transfer",
      description: "Maximum bytes per transfer for Android execution.",
    },
  },
  sessionStorage: {
    partitionEntityCacheBytes: {
      name: "Partition entity read cache",
      description:
        "Maximum retained entity bytes per open session journal, independent of query page limits.",
    },
    partitionDirectoryCacheBytes: {
      name: "Partition directory page read cache",
      description:
        "Maximum retained encoded directory page bytes per open session journal, independent of query page limits.",
    },
    executionProjectionOutputRecordBytes: {
      name: "Execution projection output record limit",
      description: "Maximum encoded bytes in an execution projection output record.",
    },
    messageReadBytes: {
      name: "Message read budget",
      description: "Maximum bytes read in a bounded session message request.",
    },
    quarantineTitleReadBytes: {
      name: "Quarantined session title read budget",
      description: "Maximum partition data bytes read to preview one quarantined session title.",
    },
    messageWriteBatchBytes: {
      name: "Message write batch budget",
      description: "Maximum encoded bytes in one session message persistence batch.",
    },
    listMessagePreviewChars: {
      name: "List message preview length",
      description: "Maximum UTF-16 code units retained in a session list message preview.",
    },
    journalControlBytes: {
      name: "Journal control record budget",
      description: "Maximum encoded bytes in a partition journal control record.",
    },
    journalDirectoryBytes: {
      name: "Journal directory entry budget",
      description: "Maximum encoded bytes in a partition journal directory entry.",
    },
  },
  modelMeasurement: {
    prefixCompareBlockBytes: {
      name: "Request prefix comparison block",
      description: "Bytes compared per block before locating the first differing byte.",
    },
  },
  runtimeEvents: {
    maxFileBytes: {
      name: "Runtime event file size limit",
      description:
        "File size that triggers runtime event rotation; zero disables size-based rotation.",
    },
  },
  modelProxy: {
    logFileBytes: {
      name: "Model proxy log file",
      description: "Length or capacity threshold used by model proxy log file.",
    },
  },
  diagnostics: {
    responseBytes: {
      name: "Diagnostics response",
      description: "Length or capacity threshold used by diagnostics response.",
    },
  },
  userTemplate: {
    limitedContentChars: {
      name: "User template limited content",
      description: "Length or capacity threshold used by user template limited content.",
    },
  },
  connectorSecrets: {
    keyBytes: {
      name: "Connector encryption key length",
      description: "Key length required by the encryption algorithm; a fixed constraint.",
    },
    initializationVectorBytes: {
      name: "Connector initialization vector length",
      description:
        "Initialization vector length required by the encryption algorithm; a fixed constraint.",
    },
    saltBytes: {
      name: "Connector encryption salt length",
      description: "Salt length required for key derivation; a fixed constraint.",
    },
  },
  context: {
    phaseSummaryMessageChars: {
      name: "Context phase summary message",
      description: "Length or capacity threshold used by context phase summary message.",
    },
  },
  semanticTransfer: {
    directChars: {
      name: "Direct semantic transfer text limit",
      description: "Text length threshold for direct transfer rather than file-backed transfer.",
    },
    toolResultInlineChars: {
      name: "Inline tool result limit",
      description: "Text length threshold for passing a tool result inline.",
    },
    toolInputOverflowChars: {
      name: "Tool input overflow threshold",
      description: "Text length threshold that routes tool input through overflow handling.",
    },
    previewChars: {
      name: "Semantic transfer preview",
      description: "Length or capacity threshold used by semantic transfer preview.",
    },
  },
  memory: {
    longPromptPayloadChars: {
      name: "Memory long prompt payload",
      description: "Length or capacity threshold used by memory long prompt payload.",
    },
    parserCandidatePreviewChars: {
      name: "Memory parser candidate preview",
      description: "Length or capacity threshold used by memory parser candidate preview.",
    },
    parserRawPreviewChars: {
      name: "Memory parser raw preview",
      description: "Length or capacity threshold used by memory parser raw preview.",
    },
  },
  attachments: {
    maxFileSizeBytes: {
      name: "Individual attachment size limit",
      description: "Maximum size of one attachment; must not exceed the total attachment limit.",
    },
    maxTotalSizeBytes: {
      name: "Total attachment size limit",
      description: "Maximum combined size of an attachment batch.",
    },
  },
  clientPreview: {
    resourceMaxBytes: {
      name: "Preview resource size",
      description: "Maximum bytes read for one authorized preview resource.",
    },
    resourceTotalBytes: {
      name: "Preview resource budget",
      description: "Maximum combined bytes of authorized files loaded for one document preview.",
    },
    nonImageMaxBytes: {
      name: "Client preview non image max",
      description: "Length or capacity threshold used by client preview non image max.",
    },
    chatMessageNavChars: {
      name: "Client preview chat message nav",
      description: "Length or capacity threshold used by client preview chat message nav.",
    },
  },
  desktopLogging: {
    maxFileBytes: {
      name: "Desktop logging max file",
      description: "Length or capacity threshold used by desktop logging max file.",
    },
  },
  serviceHttp: {
    jsonBodyBytes: {
      name: "Service HTTP JSON body",
      description: "Length or capacity threshold used by service http json body.",
    },
    workspaceFileBytes: {
      name: "Service HTTP workspace file",
      description: "Length or capacity threshold used by service http workspace file.",
    },
    workspaceAssetFileBytes: {
      name: "Service HTTP workspace asset file",
      description: "Length or capacity threshold used by service http workspace asset file.",
    },
  },
  installers: {
    versionOutputBytes: {
      name: "OpenVSCode version output limit",
      description: "Maximum bytes accepted from the OpenVSCode Server version command.",
    },
    openVscodeArchiveBytes: {
      name: "OpenVSCode archive size limit",
      description: "Maximum bytes the installer downloads for the OpenVSCode Server archive.",
    },
  },
  toolIO: {
    cleanedTextChars: {
      name: "Tool IO cleaned text",
      description: "Length or capacity threshold used by tool io cleaned text.",
    },
    runtimeCleanAnyChars: {
      name: "Tool IO runtime clean any",
      description: "Length or capacity threshold used by tool io runtime clean any.",
    },
    webMinTagTextChars: {
      name: "Tool IO web min tag text",
      description: "Length or capacity threshold used by tool io web min tag text.",
    },
  },
  nativeScript: {
    resultBytes: {
      name: "Native script result",
      description: "Length or capacity threshold used by native script result.",
    },
    sourceBytes: {
      name: "Native script source size limit",
      description: "Maximum source size allowed in a native script execution request.",
    },
    textReadBytes: {
      name: "Native script text read",
      description: "Length or capacity threshold used by native script text read.",
    },
    binaryReadBytes: {
      name: "Native script binary read",
      description: "Length or capacity threshold used by native script binary read.",
    },
    processOutputBytes: {
      name: "Native script process output",
      description: "Length or capacity threshold used by native script process output.",
    },
    inputTotalBytes: {
      name: "Native script input total",
      description: "Length or capacity threshold used by native script input total.",
    },
    artifactTotalBytes: {
      name: "Native script artifact total",
      description: "Length or capacity threshold used by native script artifact total.",
    },
  },
  dataProcessing: {
    responsesFileInputBytes: {
      name: "Data processing responses file input",
      description: "Length or capacity threshold used by data processing responses file input.",
    },
  },
  pluginMessage: {
    payloadBytes: {
      name: "Plugin message payload",
      description: "Length or capacity threshold used by plugin message payload.",
    },
  },
  partitionStorage: {
    partitionContentChunkBytes: {
      name: "Partition content chunk byte limit",
      description:
        "Protocol limit on canonical JSON body bytes in one independently verified message chunk.",
    },
    entityPageKeyBytes: {
      name: "Entity page key byte limit",
      description: "Protocol limit on escaped JSON bytes of an entity directory key.",
    },
    migrationAuthorityRecordBytes: {
      name: "Migration authority record limit",
      description: "Maximum encoded bytes in a partition migration authority record.",
    },
  },
  sessionLog: {
    maxDebugQueueBytes: {
      name: "Session log max debug queue",
      description: "Length or capacity threshold used by session log max debug queue.",
    },
    messageChars: {
      name: "Session log message",
      description: "Length or capacity threshold used by session log message.",
    },
    identityChars: {
      name: "Session log identity",
      description: "Fixed constraint for session log identity; not editable at runtime.",
    },
    levelChars: {
      name: "Session log level",
      description: "Fixed constraint for session log level; not editable at runtime.",
    },
    sourceChars: {
      name: "Session log source",
      description: "Length or capacity threshold used by session log source.",
    },
    maxPayloadBytes: {
      name: "Session log max payload",
      description: "Length or capacity threshold used by session log max payload.",
    },
  },
  agentProxy: {
    maxBodyBytes: {
      name: "Agent proxy request body size limit",
      description: "Maximum HTTP request body size accepted by the agent proxy.",
    },
    webSocketMaxPayloadBytes: {
      name: "Agent proxy WebSocket max payload",
      description: "Length or capacity threshold used by agent proxy websocket max payload.",
    },
    webSocketMaxBufferedBytes: {
      name: "Agent proxy WebSocket max buffered",
      description: "Length or capacity threshold used by agent proxy websocket max buffered.",
    },
  },
  artifact: {
    executionEventSegmentBytes: {
      name: "Artifact execution event segment",
      description: "Length or capacity threshold used by artifact execution event segment.",
    },
    executionLogBatchBytes: {
      name: "Execution log batch byte budget",
      description:
        "Maximum encoded UTF-8 JSONL bytes per listener batch. A single record exceeding this budget is rejected before admission.",
    },
    executionLogPendingBytes: {
      name: "Execution log pending byte budget",
      description:
        "Maximum accepted UTF-8 JSONL bytes including active writes. Must cover a complete batch; producers must drain persistence before retrying rejected admission.",
    },
  },
  display: {
    toolOperationSubjectChars: {
      name: "Display tool operation subject",
      description: "Length or capacity threshold used by display tool operation subject.",
    },
    modelContextContentChars: {
      name: "Display model context content",
      description: "Length or capacity threshold used by display model context content.",
    },
    hookProgressTextChars: {
      name: "Display hook progress text",
      description: "Length or capacity threshold used by display hook progress text.",
    },
    attachmentExtensionChars: {
      name: "Display attachment extension",
      description: "Length or capacity threshold used by display attachment extension.",
    },
    toolResultTraceChars: {
      name: "Display tool result trace",
      description: "Length or capacity threshold used by display tool result trace.",
    },
    mcpTaskResultPreviewChars: {
      name: "Display MCP task result preview",
      description: "Length or capacity threshold used by display mcp task result preview.",
    },
    sessionSummaryArrayItemChars: {
      name: "Display session summary array item",
      description: "Length or capacity threshold used by display session summary array item.",
    },
  },
  desktop: {
    maxTextChars: {
      name: "text input character limit",
      description: "Maximum characters accepted for desktop text input.",
    },
    proxyHealthMaxBytes: {
      name: "Desktop proxy health response byte limit",
      description: "Maximum response body size in bytes for the desktop proxy health check.",
    },
  },
  rdp: {
    maxCredentialBytes: {
      name: "RDP credential byte limit",
      description: "Maximum UTF-8 encoded bytes allowed for RDP credentials.",
    },
    maxSftpFileBytes: {
      name: "SFTP file size limit",
      description: "Maximum bytes in one SFTP file downloaded through the RDP connector.",
    },
    maxSftpNameChars: {
      name: "SFTP file name character limit",
      description: "Maximum characters allowed in a remote SFTP file name.",
    },
  },
};
