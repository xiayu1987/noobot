/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export default {
  androidExecution: {
    probeMs: {
      name: "Process probe timeout",
      description: "Process probe timeout for Android execution in milliseconds.",
    },
    bridgeMs: {
      name: "Bridge message lifetime",
      description: "Bridge message lifetime for Android execution in milliseconds.",
    },
    inspectMs: {
      name: "Capability check interval",
      description: "Capability check interval for Android execution in milliseconds.",
    },
    monitorMs: {
      name: "Process monitor interval",
      description: "Process monitor interval for Android execution in milliseconds.",
    },
    cancelMs: {
      name: "Cancellation polling interval",
      description: "Cancellation polling interval for Android execution in milliseconds.",
    },
    killMs: {
      name: "Process termination grace period",
      description: "Process termination grace period for Android execution in milliseconds.",
    },
    shutdownMs: {
      name: "Ubuntu shutdown grace period",
      description: "Ubuntu shutdown grace period for Android execution in milliseconds.",
    },
    transportMs: {
      name: "Transfer timeout allowance",
      description: "Transfer timeout allowance for Android execution in milliseconds.",
    },
  },
  sessionPageSnapshots: {
    idleMs: {
      name: "Session page snapshot idle timeout",
      description: "How long a session page snapshot can wait unused between page reads.",
    },
    maxAgeMs: {
      name: "Session page snapshot lifetime",
      description: "Maximum age of a session page snapshot, even when it is used regularly.",
    },
  },
  installers: {
    versionCheckTimeoutMs: {
      name: "OpenVSCode version check timeout",
      description: "Maximum wait when the installer reads the installed OpenVSCode Server version.",
    },
  },
  modelProxy: {
    logRetentionMs: {
      name: "Model proxy log retention",
      description: "Age after which model proxy log files are eligible for cleanup.",
    },
    logFlushTimeoutMs: {
      name: "Model proxy log flush timeout",
      description: "Maximum wait for the model proxy to write request logs before audit.",
    },
  },
  model: {
    maxRetryDelayMs: {
      name: "Maximum model retry delay",
      description: "Caps retry backoff; provider-required waits above this budget end the request.",
    },
    emptyResponseRetryBaseDelayMs: {
      name: "Model empty response retry base delay",
      description: "Waiting period used by model empty response retry base delay.",
    },
    transportRetryBaseDelayMs: {
      name: "Model transport retry base delay",
      description: "Waiting period used by model transport retry base delay.",
    },
    generationTimeoutMs: {
      name: "Model media generation timeout",
      description: "Maximum wait for a model image or video generation request.",
    },
    generationPollIntervalMs: {
      name: "Model media generation poll interval",
      description: "Interval between status checks for asynchronous image or video generation.",
    },
  },
  hooks: {
    defaultTimeoutMs: {
      name: "Hooks default timeout",
      description: "Maximum wait for hooks default timeout.",
    },
  },
  fileMutation: {
    lockPollIntervalMs: {
      name: "File mutation lock poll interval",
      description: "Execution interval for file mutation lock poll interval.",
    },
    lockStaleMs: {
      name: "File mutation lock stale age",
      description: "Age at which a file mutation lock is checked for expiry.",
    },
    lockTimeoutMs: {
      name: "File mutation lock timeout",
      description: "Maximum wait for file mutation lock timeout.",
    },
  },
  runtimeEvents: {
    retentionDays: {
      name: "Runtime event retention",
      description: "Retention period for runtime event files; zero disables age-based cleanup.",
    },
    cleanupIntervalMs: {
      name: "Runtime events cleanup interval",
      description: "Execution interval for runtime events cleanup interval.",
    },
  },
  connectorInstances: {
    postgresIdleTimeoutMs: {
      name: "Connector instances PostgreSQL idle timeout",
      description: "Maximum wait for connector instances postgresql idle timeout.",
    },
    sshCommandTimeoutMs: {
      name: "Connector instances SSH command timeout",
      description: "Maximum wait for connector instances ssh command timeout.",
    },
    mysqlTimeoutMs: {
      name: "Connector instances MySQL timeout",
      description: "Maximum wait for connector instances mysql timeout.",
    },
    postgresTimeoutMs: {
      name: "Connector instances PostgreSQL timeout",
      description: "Maximum wait for connector instances postgresql timeout.",
    },
    sqliteTimeoutMs: {
      name: "Connector instances SQLite timeout",
      description: "Maximum wait for connector instances sqlite timeout.",
    },
  },
  userTemplate: {
    remoteInstanceCacheTtlMs: {
      name: "User template remote instance cache TTL",
      description: "Retention period for user template remote instance cache ttl.",
    },
  },
  mcp: {
    requestTimeoutMs: {
      name: "MCP request timeout",
      description: "Maximum wait for mcp request timeout.",
    },
  },
  desktop: {
    agentProxyStartupTimeoutMs: {
      name: "Desktop agent proxy startup timeout",
      description: "Maximum wait for desktop agent proxy startup timeout.",
    },
    startupPollIntervalMs: {
      name: "Desktop startup poll interval",
      description: "Execution interval for desktop startup poll interval.",
    },
    crashRestartInitialDelayMs: {
      name: "Desktop crash restart initial delay",
      description: "Waiting period used by desktop crash restart initial delay.",
    },
    crashRestartSecondDelayMs: {
      name: "Desktop crash restart second delay",
      description: "Waiting period used by desktop crash restart second delay.",
    },
    crashRestartFinalDelayMs: {
      name: "Desktop crash restart final delay",
      description: "Waiting period used by desktop crash restart final delay.",
    },
    dependencyDetectIntervalMs: {
      name: "Desktop dependency detect interval",
      description: "Execution interval for desktop dependency detect interval.",
    },
    dependencyDetectTimeoutMs: {
      name: "Desktop dependency detect timeout",
      description: "Maximum wait for desktop dependency detect timeout.",
    },
    dependencyProcessTimeoutMs: {
      name: "Desktop dependency process timeout",
      description: "Maximum wait for desktop dependency process timeout.",
    },
    dependencyProxyProbeTimeoutMs: {
      name: "Desktop dependency proxy probe timeout",
      description: "Maximum wait for desktop dependency proxy probe timeout.",
    },
    crashRestartWindowMs: {
      name: "Desktop crash restart window",
      description: "Window duration used by desktop crash restart window.",
    },
    installerProgressIntervalMs: {
      name: "Desktop installer progress interval",
      description: "Execution interval for desktop installer progress interval.",
    },
    startupProgressReplayDelayMs: {
      name: "Desktop startup progress replay delay",
      description: "Waiting period used by desktop startup progress replay delay.",
    },
    windowRecoveryDelayMs: {
      name: "Desktop window recovery delay",
      description: "Window duration used by desktop window recovery delay.",
    },
    healthProbeTimeoutMs: {
      name: "Desktop health probe timeout",
      description: "Maximum wait for desktop health probe timeout.",
    },
    connectorStatusPollIntervalMs: {
      name: "Connector status polling interval",
      description: "Time between periodic checks of connector runtime status.",
    },
    captureTimeoutMs: {
      name: "Desktop capture timeout",
      description: "Default maximum wait for a desktop screenshot.",
    },
    rdpConnectTimeoutMs: {
      name: "RDP connection timeout",
      description: "Maximum time allowed to establish an RDP desktop connection.",
    },
    vncBannerWaitMs: {
      name: "VNC banner wait",
      description: "Time to wait for an RFB banner in auto mode before initiating direct TLS.",
    },
    vncFirstFrameTimeoutMs: {
      name: "VNC first frame timeout",
      description: "Maximum wait for a complete frame when connecting or resizing the desktop.",
    },
    vncIdleTimeoutMs: {
      name: "VNC idle timeout",
      description: "Time without session activity before disconnecting the VNC desktop.",
    },
    rdpQualificationTimeoutMs: {
      name: "RDP authentication probe timeout",
      description: "Maximum time allowed for an RDP authentication qualification probe.",
    },
    rdpCertificateTimeoutMs: {
      name: "RDP certificate check timeout",
      description: "Maximum time allowed to inspect the RDP server certificate.",
    },
    sftpTrustTimeoutMs: {
      name: "SFTP trust check timeout",
      description: "Maximum time allowed to inspect the SFTP server host key.",
    },
    sftpTransferTimeoutMs: {
      name: "SFTP file transfer timeout",
      description: "Maximum time allowed for one SFTP file transfer.",
    },
    sftpCleanupTimeoutMs: {
      name: "SFTP resource cleanup timeout",
      description: "Maximum time allowed to close an SFTP remote file handle.",
    },
    sftpHostKeyValidityMs: {
      name: "SFTP host key trust validity",
      description: "How long a verified SFTP host key trust record remains valid.",
    },
  },
  agent: {
    runTimeoutMs: {
      name: "Agent run timeout",
      description:
        "Default timeout for an agent run, bounded by the configured minimum and maximum.",
    },
    minRunTimeoutMs: {
      name: "Minimum agent run timeout",
      description: "Smallest run timeout a caller may request.",
    },
    maxRunTimeoutMs: {
      name: "Maximum agent run timeout",
      description: "Largest run timeout a caller may request.",
    },
    hookTimeoutMs: {
      name: "Agent hook timeout",
      description: "Maximum wait for agent hook timeout.",
    },
    executionLogBatchWaitMs: {
      name: "Execution log batch wait",
      description:
        "Maximum aggregation wait from the oldest queued record, below the queue wait budget. A full batch or flush starts writing immediately.",
    },
    executionLogQueueWaitMs: {
      name: "Execution log queue wait budget",
      description:
        "Queue age that makes awaited event producers wait for persistence to drain. Successful writes allow execution to continue. The final flush reports write or delivery failures. Active writes finish, and record and byte limits still bound the queue.",
    },
    authorityOutboxDeliveredRetentionMs: {
      name: "Agent authority outbox delivered retention",
      description: "Retention period for agent authority outbox delivered retention.",
    },
    authorityOutboxCompactIntervalMs: {
      name: "Agent authority outbox compact interval",
      description: "Execution interval for agent authority outbox compact interval.",
    },
    terminalResolutionRetryDelayMs: {
      name: "Turn terminal resolution retry delay",
      description: "Delay before retrying terminal resolution for a turn.",
    },
  },
  memory: {
    summaryTimeoutMs: {
      name: "Memory summary timeout",
      description: "Maximum wait for memory summary timeout.",
    },
  },
  tools: {
    nativeBrowserMaxWaitMs: {
      name: "Tools native browser max wait",
      description: "Maximum wait for tools native browser max wait.",
    },
    nativeCapabilityGraceMs: {
      name: "Tools native capability grace",
      description: "Waiting period used by tools native capability grace.",
    },
    nativeFeatureProbeTimeoutMs: {
      name: "Tools native feature probe timeout",
      description:
        "Maximum execution time for each native feature probe before terminating its process tree.",
    },
    dockerExecuteTimeoutMs: {
      name: "Tools Docker execute timeout",
      description: "Maximum wait for tools docker execute timeout.",
    },
    nativeScriptForceKillGraceMs: {
      name: "Tools native script force kill grace",
      description: "Waiting period used by tools native script force kill grace.",
    },
    inlineExecutionDeadlineMs: {
      name: "Inline script execution deadline",
      description: "Maximum execution duration for scripts without managed execution support.",
    },
    nativeFeatureCacheTtlMs: {
      name: "Native feature cache lifetime",
      description: "How long the native feature probe result remains valid.",
    },
    foregroundWaitMs: {
      name: "Foreground wait before background handoff",
      description:
        "How long a tool call waits for completion before the task moves to the background.",
    },
    taskStopMs: {
      name: "Graceful stop timeout",
      description: "Background tasks · Graceful stop timeout",
    },
    taskForceMs: {
      name: "Forced stop timeout",
      description: "Background tasks · Forced stop timeout",
    },
    taskReconcileMs: {
      name: "Reconciliation timeout",
      description: "Background tasks · Reconciliation timeout",
    },
    taskHeartbeatMs: {
      name: "Executor heartbeat interval",
      description: "Background tasks · Executor heartbeat interval",
    },
    taskStaleMs: {
      name: "Executor heartbeat timeout",
      description: "Background tasks · Executor heartbeat timeout",
    },
    taskRecoveryMs: {
      name: "Task recovery interval",
      description: "Background tasks · Task recovery interval",
    },
    backgroundOverdueMs: {
      name: "Background task overdue duration",
      description: "Execution duration after which a background task is marked overdue.",
    },
    managedExecutionDeadlineMs: {
      name: "Managed execution deadline",
      description: "Maximum duration allowed for managed script execution.",
    },
    browserDevtoolsPortPollIntervalMs: {
      name: "Tools browser devtools port poll interval",
      description: "Execution interval for tools browser devtools port poll interval.",
    },
    processForceKillGraceMs: {
      name: "Tools process force kill grace",
      description: "Waiting period used by tools process force kill grace.",
    },
    processSettleGraceMs: {
      name: "Tools process settle grace",
      description: "Maximum wait for process exit after forced termination.",
    },
    processExitPollMs: {
      name: "Process exit polling interval",
      description: "Interval between checks for Windows job and process tree exit.",
    },
    processControlTimeoutMs: {
      name: "Process control command timeout",
      description:
        "Timeout for each Windows process snapshot or termination command, independent of the exit wait.",
    },
    nativeTaskCleanupRetryDelayMs: {
      name: "Tools native task cleanup retry delay",
      description: "Waiting period used by tools native task cleanup retry delay.",
    },
    dockerLockWaitTimeoutMs: {
      name: "Tools Docker lock wait timeout",
      description: "Maximum wait for tools docker lock wait timeout.",
    },
  },
  agentProxy: {
    fixedWindowMs: {
      name: "Agent proxy fixed window",
      description: "Window duration used by agent proxy fixed window.",
    },
    upstreamCloseGraceMs: {
      name: "Agent proxy upstream close grace",
      description: "Waiting period used by agent proxy upstream close grace.",
    },
    channelRetentionMs: {
      name: "Agent proxy channel retention",
      description: "Retention period for agent proxy channel retention.",
    },
    apiKeyRetentionMs: {
      name: "Agent proxy API key retention",
      description: "Retention period for agent proxy api key retention.",
    },
    cleanupIntervalMs: {
      name: "Agent proxy cleanup interval",
      description: "Execution interval for agent proxy cleanup interval.",
    },
    requestIdTtlMs: {
      name: "Agent proxy request id TTL",
      description: "Retention period for agent proxy request id ttl.",
    },
    httpUpstreamTimeoutMs: {
      name: "Agent proxy HTTP upstream timeout",
      description: "Maximum wait for agent proxy http upstream timeout.",
    },
    httpRateLimitWindowMs: {
      name: "Agent proxy HTTP rate limit window",
      description: "Window duration used by agent proxy http rate limit window.",
    },
    wsRateLimitWindowMs: {
      name: "Agent proxy ws rate limit window",
      description: "Window duration used by agent proxy ws rate limit window.",
    },
    ideWsRateLimitWindowMs: {
      name: "Agent proxy IDE ws rate limit window",
      description: "Window duration used by agent proxy ide ws rate limit window.",
    },
    ideHttpRateLimitWindowMs: {
      name: "Agent proxy IDE HTTP rate limit window",
      description: "Window duration used by agent proxy ide http rate limit window.",
    },
    webSocketHeartbeatIntervalMs: {
      name: "Agent proxy WebSocket heartbeat interval",
      description: "Execution interval for agent proxy websocket heartbeat interval.",
    },
    webSocketHeartbeatTimeoutMs: {
      name: "Agent proxy WebSocket heartbeat timeout",
      description: "Maximum wait for agent proxy websocket heartbeat timeout.",
    },
    dataPlaneMetricsIntervalMs: {
      name: "Agent proxy data plane metrics interval",
      description: "Execution interval for agent proxy data plane metrics interval.",
    },
    reconnectSnapshotTimeoutMs: {
      name: "Agent proxy reconnect snapshot timeout",
      description: "Maximum wait for agent proxy reconnect snapshot timeout.",
    },
    turnLifecycleReceiptTimeoutMs: {
      name: "Agent proxy turn lifecycle receipt timeout",
      description: "Maximum wait for agent proxy turn lifecycle receipt timeout.",
    },
    invalidUpstreamFrameWindowMs: {
      name: "Agent proxy invalid upstream frame window",
      description: "Window duration used by agent proxy invalid upstream frame window.",
    },
  },
  capability: {
    harnessHookMinTimeoutMs: {
      name: "Capability Harness hook min timeout",
      description: "Maximum wait for capability harness hook min timeout.",
    },
  },
  openvscode: {
    startTimeoutMs: {
      name: "Openvscode start timeout",
      description: "Maximum wait for openvscode start timeout.",
    },
    idleTimeoutMs: {
      name: "Openvscode idle timeout",
      description: "Maximum wait for openvscode idle timeout.",
    },
    cleanupIntervalMs: {
      name: "Openvscode cleanup interval",
      description: "Execution interval for openvscode cleanup interval.",
    },
    shutdownGraceMs: {
      name: "Openvscode shutdown grace",
      description: "Waiting period used by openvscode shutdown grace.",
    },
    touchPersistIntervalMs: {
      name: "Openvscode touch persist interval",
      description: "Execution interval for openvscode touch persist interval.",
    },
    portProbeTimeoutMs: {
      name: "Openvscode port probe timeout",
      description: "Maximum wait for openvscode port probe timeout.",
    },
    waitProbeTimeoutMs: {
      name: "Openvscode wait probe timeout",
      description: "Maximum wait for openvscode wait probe timeout.",
    },
  },
  client: {
    androidDownloadFrameTimeoutMs: {
      name: "Android download frame timeout",
      description: "Maximum wait for Android to acknowledge a download frame.",
    },
    sessionLongPressDelayMs: {
      name: "Session long-press delay",
      description: "Hold duration before showing session actions on touch devices.",
    },
    micDurationRefreshIntervalMs: {
      name: "Client mic duration refresh interval",
      description: "Execution interval for client mic duration refresh interval.",
    },
    taskElapsedRefreshIntervalMs: {
      name: "Task duration refresh interval",
      description: "Refresh interval for elapsed time on running background tasks.",
    },
    thinkingElapsedRefreshIntervalMs: {
      name: "Client thinking elapsed refresh interval",
      description: "Execution interval for client thinking elapsed refresh interval.",
    },
    notePrebufferMaxMs: {
      name: "Maximum streaming note buffer wait",
      description: "Maximum wait before playback starts when the initial text buffer is short.",
    },
    notePlaybackHorizonMs: {
      name: "Streaming note playback window",
      description: "A shorter window reveals the same amount of buffered text faster.",
    },
    chatMessageNavigatorScrollLockMs: {
      name: "Client chat message navigator scroll lock",
      description: "Duration used by client chat message navigator scroll lock.",
    },
    wsReconnectTimeoutMs: {
      name: "Client ws reconnect timeout",
      description: "Maximum wait for client ws reconnect timeout.",
    },
    sessionEventResumeDebounceMs: {
      name: "Session event resume delay",
      description: "Combine resume and network notifications before restoring the subscription.",
    },
    sessionEventRetryBaseMs: {
      name: "Initial session event retry delay",
      description: "Delay before the first retry after a subscription failure.",
    },
    sessionEventRetryMaxMs: {
      name: "Maximum session event retry delay",
      description: "Upper limit on the delay between subscription retries.",
    },
    sessionLogReconnectBaseDelayMs: {
      name: "Client session log reconnect base delay",
      description: "Waiting period used by client session log reconnect base delay.",
    },
    sessionLogReconnectMaxDelayMs: {
      name: "Client session log reconnect max delay",
      description: "Waiting period used by client session log reconnect max delay.",
    },
    sessionLogDebugTtlMs: {
      name: "Client session log debug TTL",
      description: "Retention period for client session log debug ttl.",
    },
    monotonicActionStopTimeoutMs: {
      name: "Client monotonic action stop timeout",
      description: "Maximum wait for client monotonic action stop timeout.",
    },
    monotonicActionStopPollIntervalMs: {
      name: "Client monotonic action stop poll interval",
      description: "Execution interval for client monotonic action stop poll interval.",
    },
    systemConfigActivationPollIntervalMs: {
      name: "System parameter activation polling interval",
      description:
        "Time between status checks while saved system parameters are pending activation.",
    },
    micMaxDurationSeconds: {
      name: "Client mic max duration seconds",
      description: "Duration used by client mic max duration seconds.",
    },
    terminalTurnRetentionMs: {
      name: "Client terminal turn retention",
      description: "How long the client retains runtime state for completed turns.",
    },
    admissionRetryMinDelayMs: {
      name: "Client admission retry min delay",
      description: "Waiting period used by client admission retry min delay.",
    },
    admissionRetryMaxDelayMs: {
      name: "Client admission retry max delay",
      description: "Waiting period used by client admission retry max delay.",
    },
  },
  service: {
    httpAdmissionWindowMs: {
      name: "HTTP admission window duration",
      description: "Window duration used by http admission window duration.",
    },
    resourceAccessTtlMs: {
      name: "Resource access ticket TTL",
      description: "Validity period of a resource-specific GET/HEAD ticket.",
    },
    apiKeyTtlMs: {
      name: "Service API key TTL",
      description: "Retention period for service api key ttl.",
    },
    orphanedTurnRecoveryGraceMs: {
      name: "Service orphaned turn recovery grace",
      description: "Waiting period used by service orphaned turn recovery grace.",
    },
    userInteractionTimeoutMs: {
      name: "Service user interaction timeout",
      description: "Maximum wait for service user interaction timeout.",
    },
    sessionLogMinIntervalMs: {
      name: "Service session log min interval",
      description: "Execution interval for service session log min interval.",
    },
    startupProgressIntervalMs: {
      name: "Service startup progress interval",
      description: "Execution interval for service startup progress interval.",
    },
    startupHeartbeatIntervalMs: {
      name: "Service startup heartbeat interval",
      description: "Execution interval for service startup heartbeat interval.",
    },
    startupUnresponsiveTimeoutMs: {
      name: "Service startup unresponsive timeout",
      description: "Maximum wait for service startup unresponsive timeout.",
    },
    startupStallTimeoutMs: {
      name: "Service startup stall timeout",
      description: "Maximum wait for service startup stall timeout.",
    },
  },
  cli: {
    healthProbeMs: {
      name: "Cli health probe",
      description: "Maximum wait for cli health probe.",
    },
  },
};
