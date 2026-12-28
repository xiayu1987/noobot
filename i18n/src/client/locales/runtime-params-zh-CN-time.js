/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export default {
  androidExecution: {
    probeMs: { name: "进程探测超时", description: "Android 执行环境的进程探测超时（毫秒）。" },
    bridgeMs: { name: "桥接消息有效期", description: "Android 执行环境的桥接消息有效期（毫秒）。" },
    inspectMs: { name: "能力检测间隔", description: "Android 执行环境的能力检测间隔（毫秒）。" },
    monitorMs: { name: "进程监测间隔", description: "Android 执行环境的进程监测间隔（毫秒）。" },
    cancelMs: {
      name: "取消请求轮询间隔",
      description: "Android 执行环境的取消请求轮询间隔（毫秒）。",
    },
    killMs: {
      name: "进程强制退出等待时间",
      description: "Android 执行环境的进程强制退出等待时间（毫秒）。",
    },
    shutdownMs: {
      name: "Ubuntu 关闭等待时间",
      description: "Android 执行环境的Ubuntu 关闭等待时间（毫秒）。",
    },
    transportMs: { name: "传输超时余量", description: "Android 执行环境的传输超时余量（毫秒）。" },
  },
  sessionPageSnapshots: {
    idleMs: {
      name: "会话分页快照空闲超时",
      description: "会话分页快照在两次页面读取之间可空闲的最长时间。",
    },
    maxAgeMs: {
      name: "会话分页快照最长寿命",
      description: "会话分页快照自创建起的最长有效时间，持续读取不会延长此时限。",
    },
  },
  installers: {
    versionCheckTimeoutMs: {
      name: "OpenVSCode 版本检查超时",
      description: "安装器读取已安装 OpenVSCode Server 版本时的最长等待时间。",
    },
  },
  modelProxy: {
    logRetentionMs: {
      name: "模型代理日志保留时长",
      description: "超过此时长的模型代理日志可被清理。",
    },
    logFlushTimeoutMs: {
      name: "模型代理日志写入确认超时",
      description: "审计等待模型代理写完请求日志的最长时间。",
    },
  },
  model: {
    maxRetryDelayMs: {
      name: "模型重试最大等待时长",
      description: "限制重试退避时长；上游要求的最小等待超过此预算时结束请求。",
    },
    emptyResponseRetryBaseDelayMs: {
      name: "模型空响应重试基础延迟",
      description: "模型空响应重试基础延迟使用的等待时长。",
    },
    transportRetryBaseDelayMs: {
      name: "模型传输重试基础延迟",
      description: "模型传输重试基础延迟使用的等待时长。",
    },
    generationTimeoutMs: {
      name: "模型媒体生成超时",
      description: "模型图片或视频生成请求的最长等待时间。",
    },
    generationPollIntervalMs: {
      name: "模型媒体生成轮询间隔",
      description: "异步图片或视频生成任务的状态查询间隔。",
    },
  },
  hooks: {
    defaultTimeoutMs: {
      name: "钩子默认超时",
      description: "钩子默认超时的最长等待时间。",
    },
  },
  fileMutation: {
    lockPollIntervalMs: {
      name: "文件修改锁轮询间隔",
      description: "文件修改锁轮询间隔使用的执行间隔。",
    },
    lockStaleMs: {
      name: "文件修改锁过期时长",
      description: "文件修改锁超过此时长后进入过期检查。",
    },
    lockTimeoutMs: {
      name: "文件修改锁超时",
      description: "文件修改锁超时的最长等待时间。",
    },
  },
  runtimeEvents: {
    retentionDays: {
      name: "运行事件保留天数",
      description: "运行事件文件的保留期限；设为 0 关闭按时间清理。",
    },
    cleanupIntervalMs: {
      name: "运行时事件清理间隔",
      description: "运行时事件清理间隔使用的执行间隔。",
    },
  },
  connectorInstances: {
    postgresIdleTimeoutMs: {
      name: "连接器实例PostgreSQL空闲超时",
      description: "连接器实例PostgreSQL空闲超时的最长等待时间。",
    },
    sshCommandTimeoutMs: {
      name: "连接器实例SSH命令超时",
      description: "连接器实例SSH命令超时的最长等待时间。",
    },
    mysqlTimeoutMs: {
      name: "连接器实例MySQL超时",
      description: "连接器实例MySQL超时的最长等待时间。",
    },
    postgresTimeoutMs: {
      name: "连接器实例PostgreSQL超时",
      description: "连接器实例PostgreSQL超时的最长等待时间。",
    },
    sqliteTimeoutMs: {
      name: "连接器实例SQLite超时",
      description: "连接器实例SQLite超时的最长等待时间。",
    },
  },
  userTemplate: {
    remoteInstanceCacheTtlMs: {
      name: "用户模板远程实例缓存有效期",
      description: "用户模板远程实例缓存有效期使用的保留期限。",
    },
  },
  mcp: {
    requestTimeoutMs: {
      name: "MCP请求超时",
      description: "MCP请求超时的最长等待时间。",
    },
  },
  desktop: {
    agentProxyStartupTimeoutMs: {
      name: "桌面端智能体代理启动超时",
      description: "桌面端智能体代理启动超时的最长等待时间。",
    },
    startupPollIntervalMs: {
      name: "桌面端启动轮询间隔",
      description: "桌面端启动轮询间隔使用的执行间隔。",
    },
    crashRestartInitialDelayMs: {
      name: "桌面端崩溃重启初始延迟",
      description: "桌面端崩溃重启初始延迟使用的等待时长。",
    },
    crashRestartSecondDelayMs: {
      name: "桌面端崩溃重启第二次延迟",
      description: "桌面端崩溃重启第二次延迟使用的等待时长。",
    },
    crashRestartFinalDelayMs: {
      name: "桌面端崩溃重启最后一次延迟",
      description: "桌面端崩溃重启最后一次延迟使用的等待时长。",
    },
    dependencyDetectIntervalMs: {
      name: "桌面端依赖检测间隔",
      description: "桌面端依赖检测间隔使用的执行间隔。",
    },
    dependencyDetectTimeoutMs: {
      name: "桌面端依赖检测超时",
      description: "桌面端依赖检测超时的最长等待时间。",
    },
    dependencyProcessTimeoutMs: {
      name: "桌面端依赖进程超时",
      description: "桌面端依赖进程超时的最长等待时间。",
    },
    dependencyProxyProbeTimeoutMs: {
      name: "桌面端依赖代理探测超时",
      description: "桌面端依赖代理探测超时的最长等待时间。",
    },
    crashRestartWindowMs: {
      name: "桌面端崩溃重启窗口",
      description: "桌面端崩溃重启窗口使用的统计或状态跟踪窗口时长。",
    },
    installerProgressIntervalMs: {
      name: "桌面端安装器进度间隔",
      description: "桌面端安装器进度间隔使用的执行间隔。",
    },
    startupProgressReplayDelayMs: {
      name: "桌面端启动进度重放延迟",
      description: "桌面端启动进度重放延迟使用的等待时长。",
    },
    windowRecoveryDelayMs: {
      name: "桌面端窗口恢复延迟",
      description: "桌面端窗口恢复延迟使用的统计或状态跟踪窗口时长。",
    },
    healthProbeTimeoutMs: {
      name: "桌面端健康检查探测超时",
      description: "桌面端健康检查探测超时的最长等待时间。",
    },
    connectorStatusPollIntervalMs: {
      name: "连接器状态轮询间隔",
      description: "定期查询连接器运行状态的时间间隔。",
    },
    captureTimeoutMs: { name: "桌面截图超时", description: "等待桌面截图的默认最长时间。" },
    rdpConnectTimeoutMs: { name: "RDP 连接超时", description: "建立 RDP 桌面连接的最长等待时间。" },
    vncBannerWaitMs: {
      name: "VNC 版本报文等待时间",
      description: "自动模式下等待 RFB 版本报文的时长。超时后发起直连 TLS 握手。",
    },
    vncFirstFrameTimeoutMs: {
      name: "VNC 首帧超时",
      description: "连接或调整桌面尺寸时等待完整画面的最长时间。",
    },
    vncIdleTimeoutMs: {
      name: "VNC 空闲超时",
      description: "VNC 桌面会话持续无活动时自动断开连接的等待时间。",
    },
    rdpQualificationTimeoutMs: {
      name: "RDP 认证探测超时",
      description: "执行 RDP 认证资格探测的最长等待时间。",
    },
    rdpCertificateTimeoutMs: {
      name: "RDP 证书检查超时",
      description: "检查 RDP 服务器证书的最长等待时间。",
    },
    sftpTrustTimeoutMs: {
      name: "SFTP 信任检查超时",
      description: "检查 SFTP 服务器主机密钥的最长等待时间。",
    },
    sftpTransferTimeoutMs: {
      name: "SFTP 文件传输超时",
      description: "完成单次 SFTP 文件传输的最长时间。",
    },
    sftpCleanupTimeoutMs: {
      name: "SFTP 资源清理超时",
      description: "关闭 SFTP 远程文件句柄的最长等待时间。",
    },
    sftpHostKeyValidityMs: {
      name: "SFTP 主机密钥信任有效期",
      description: "已验证的 SFTP 主机密钥信任记录保持有效的时长。",
    },
  },
  agent: {
    runTimeoutMs: {
      name: "智能体运行超时",
      description: "单次智能体运行使用的默认超时，必须位于允许的最小值和最大值之间。",
    },
    minRunTimeoutMs: {
      name: "智能体运行超时下限",
      description: "调用方指定运行超时时允许的最小值。",
    },
    maxRunTimeoutMs: {
      name: "智能体运行超时上限",
      description: "调用方指定运行超时时允许的最大值。",
    },
    hookTimeoutMs: {
      name: "智能体钩子超时",
      description: "智能体钩子超时的最长等待时间。",
    },
    executionLogBatchWaitMs: {
      name: "执行日志批次等待时间",
      description:
        "从最早排队记录开始计算的最长聚合等待时间，须小于队列等待预算。批次已满或调用 flush 时立即开始写入。",
    },
    executionLogQueueWaitMs: {
      name: "执行日志队列等待预算",
      description:
        "日志排队超过此时间后，等待事件完成的调用方会等待队列排空，成功写入后继续执行。写入或发送失败由 flush 报告。在途写入继续完成，记录数和字节上限仍限制队列大小。",
    },
    authorityOutboxDeliveredRetentionMs: {
      name: "智能体权威状态发件箱已送达保留",
      description: "智能体权威状态发件箱已送达保留使用的保留期限。",
    },
    authorityOutboxCompactIntervalMs: {
      name: "智能体权威状态发件箱压缩间隔",
      description: "智能体权威状态发件箱压缩间隔使用的执行间隔。",
    },
    terminalResolutionRetryDelayMs: {
      name: "轮次终态裁定重试间隔",
      description: "轮次终态裁定重试前等待的时长。",
    },
  },
  memory: {
    summaryTimeoutMs: {
      name: "记忆摘要超时",
      description: "记忆摘要超时的最长等待时间。",
    },
  },
  tools: {
    nativeBrowserMaxWaitMs: {
      name: "工具原生浏览器最大等待",
      description: "工具原生浏览器最大等待的最长等待时间。",
    },
    nativeCapabilityGraceMs: {
      name: "工具原生能力宽限",
      description: "工具原生能力宽限使用的等待时长。",
    },
    nativeFeatureProbeTimeoutMs: {
      name: "工具原生能力探测超时",
      description: "每次原生能力功能探测的最长执行时间，超时后终止探测进程树。",
    },
    dockerExecuteTimeoutMs: {
      name: "工具Docker执行超时",
      description: "工具Docker执行超时的最长等待时间。",
    },
    nativeScriptForceKillGraceMs: {
      name: "工具原生脚本强制终止宽限",
      description: "工具原生脚本强制终止宽限使用的等待时长。",
    },
    inlineExecutionDeadlineMs: {
      name: "同步脚本执行截止时间",
      description: "未接入受管执行的脚本允许的最长执行时长。",
    },
    nativeFeatureCacheTtlMs: {
      name: "原生能力探测缓存有效期",
      description: "原生能力探测结果保持有效的时长。",
    },
    foregroundWaitMs: {
      name: "后台任务前台等待时间",
      description: "后台任务转入后台前，工具调用等待执行完成的时长。",
    },
    taskStopMs: { name: "正常终止等待时间", description: "后台任务管理的正常终止等待时间" },
    taskForceMs: { name: "强制终止确认时间", description: "后台任务管理的强制终止确认时间" },
    taskReconcileMs: { name: "主动核查时限", description: "后台任务管理的主动核查时限" },
    taskHeartbeatMs: { name: "执行器心跳间隔", description: "后台任务管理的执行器心跳间隔" },
    taskStaleMs: { name: "执行器心跳异常阈值", description: "后台任务管理的执行器心跳异常阈值" },
    taskRecoveryMs: { name: "异常任务恢复间隔", description: "后台任务管理的异常任务恢复间隔" },
    backgroundOverdueMs: {
      name: "后台任务逾期时长",
      description: "后台任务超过此执行时长后标记为逾期。",
    },
    managedExecutionDeadlineMs: {
      name: "托管执行截止时间",
      description: "托管脚本执行允许的最长时长。",
    },
    browserDevtoolsPortPollIntervalMs: {
      name: "工具浏览器开发工具端口轮询间隔",
      description: "工具浏览器开发工具端口轮询间隔使用的执行间隔。",
    },
    processForceKillGraceMs: {
      name: "工具进程强制终止宽限",
      description: "工具进程强制终止宽限使用的等待时长。",
    },
    processSettleGraceMs: {
      name: "工具进程收尾宽限",
      description: "强制终止后等待进程退出的最长时间。",
    },
    processExitPollMs: {
      name: "进程退出检查间隔",
      description: "检查 Windows 作业和进程树是否已退出的间隔。",
    },
    processControlTimeoutMs: {
      name: "进程控制命令超时",
      description: "每条 Windows 进程快照或终止命令的超时，独立于退出等待时间。",
    },
    nativeTaskCleanupRetryDelayMs: {
      name: "工具原生任务清理重试延迟",
      description: "工具原生任务清理重试延迟使用的等待时长。",
    },
    dockerLockWaitTimeoutMs: {
      name: "工具Docker锁等待超时",
      description: "工具Docker锁等待超时的最长等待时间。",
    },
  },
  agentProxy: {
    fixedWindowMs: {
      name: "智能体代理固定窗口",
      description: "智能体代理固定窗口使用的统计或状态跟踪窗口时长。",
    },
    upstreamCloseGraceMs: {
      name: "智能体代理上游关闭宽限",
      description: "智能体代理上游关闭宽限使用的等待时长。",
    },
    channelRetentionMs: {
      name: "智能体代理通道保留",
      description: "智能体代理通道保留使用的保留期限。",
    },
    apiKeyRetentionMs: {
      name: "智能体代理API密钥保留",
      description: "智能体代理API密钥保留使用的保留期限。",
    },
    cleanupIntervalMs: {
      name: "智能体代理清理间隔",
      description: "智能体代理清理间隔使用的执行间隔。",
    },
    requestIdTtlMs: {
      name: "智能体代理请求标识有效期",
      description: "智能体代理请求标识有效期使用的保留期限。",
    },
    httpUpstreamTimeoutMs: {
      name: "智能体代理HTTP上游超时",
      description: "智能体代理HTTP上游超时的最长等待时间。",
    },
    httpRateLimitWindowMs: {
      name: "智能体代理HTTP速率上限窗口",
      description: "智能体代理HTTP速率上限窗口使用的统计或状态跟踪窗口时长。",
    },
    wsRateLimitWindowMs: {
      name: "智能体代理WebSocket速率上限窗口",
      description: "智能体代理WebSocket速率上限窗口使用的统计或状态跟踪窗口时长。",
    },
    ideWsRateLimitWindowMs: {
      name: "智能体代理IDEWebSocket速率上限窗口",
      description: "智能体代理IDEWebSocket速率上限窗口使用的统计或状态跟踪窗口时长。",
    },
    ideHttpRateLimitWindowMs: {
      name: "智能体代理IDEHTTP速率上限窗口",
      description: "智能体代理IDEHTTP速率上限窗口使用的统计或状态跟踪窗口时长。",
    },
    webSocketHeartbeatIntervalMs: {
      name: "智能体代理WebSocket心跳间隔",
      description: "智能体代理WebSocket心跳间隔使用的执行间隔。",
    },
    webSocketHeartbeatTimeoutMs: {
      name: "智能体代理WebSocket心跳超时",
      description: "智能体代理WebSocket心跳超时的最长等待时间。",
    },
    dataPlaneMetricsIntervalMs: {
      name: "智能体代理数据平面指标间隔",
      description: "智能体代理数据平面指标间隔使用的执行间隔。",
    },
    reconnectSnapshotTimeoutMs: {
      name: "智能体代理重连快照超时",
      description: "智能体代理重连快照超时的最长等待时间。",
    },
    turnLifecycleReceiptTimeoutMs: {
      name: "智能体代理轮次生命周期回执超时",
      description: "智能体代理轮次生命周期回执超时的最长等待时间。",
    },
    invalidUpstreamFrameWindowMs: {
      name: "智能体代理无效上游帧窗口",
      description: "智能体代理无效上游帧窗口使用的统计或状态跟踪窗口时长。",
    },
  },
  capability: {
    harnessHookMinTimeoutMs: {
      name: "能力Harness钩子最小超时",
      description: "能力Harness钩子最小超时的最长等待时间。",
    },
  },
  openvscode: {
    startTimeoutMs: {
      name: "OpenVSCode启动超时",
      description: "OpenVSCode启动超时的最长等待时间。",
    },
    idleTimeoutMs: {
      name: "OpenVSCode空闲超时",
      description: "OpenVSCode空闲超时的最长等待时间。",
    },
    cleanupIntervalMs: {
      name: "OpenVSCode清理间隔",
      description: "OpenVSCode清理间隔使用的执行间隔。",
    },
    shutdownGraceMs: {
      name: "OpenVSCode关闭宽限",
      description: "OpenVSCode关闭宽限使用的等待时长。",
    },
    touchPersistIntervalMs: {
      name: "OpenVSCode访问续期持久化间隔",
      description: "OpenVSCode访问续期持久化间隔使用的执行间隔。",
    },
    portProbeTimeoutMs: {
      name: "OpenVSCode端口探测超时",
      description: "OpenVSCode端口探测超时的最长等待时间。",
    },
    waitProbeTimeoutMs: {
      name: "OpenVSCode等待探测超时",
      description: "OpenVSCode等待探测超时的最长等待时间。",
    },
  },
  client: {
    androidDownloadFrameTimeoutMs: {
      name: "Android 下载帧超时",
      description: "等待 Android 确认单个下载帧的最长时间。",
    },
    sessionLongPressDelayMs: {
      name: "会话长按延迟",
      description: "触屏设备上长按会话后显示操作菜单所需的持续时间。",
    },
    micDurationRefreshIntervalMs: {
      name: "客户端麦克风持续时间刷新间隔",
      description: "客户端麦克风持续时间刷新间隔使用的执行间隔。",
    },
    taskElapsedRefreshIntervalMs: {
      name: "任务时长刷新间隔",
      description: "运行中后台任务的用时刷新间隔。",
    },
    thinkingElapsedRefreshIntervalMs: {
      name: "客户端思考耗时刷新间隔",
      description: "客户端思考耗时刷新间隔使用的执行间隔。",
    },
    notePrebufferMaxMs: {
      name: "流式注记预缓冲等待上限",
      description: "首段文本未达到缓冲量时，开始显示前最多等待的时间。",
    },
    notePlaybackHorizonMs: {
      name: "流式注记播放时间窗口",
      description: "积压文本量相同时，时间窗口越短，显示速度越快。",
    },
    chatMessageNavigatorScrollLockMs: {
      name: "客户端聊天消息导航滚动锁",
      description: "客户端聊天消息导航滚动锁使用的持续时长。",
    },
    wsReconnectTimeoutMs: {
      name: "客户端WebSocket重连超时",
      description: "客户端WebSocket重连超时的最长等待时间。",
    },
    sessionEventResumeDebounceMs: {
      name: "会话事件恢复防抖时间",
      description: "恢复订阅前，合并应用回到前台和网络恢复通知的等待时长。",
    },
    sessionEventRetryBaseMs: {
      name: "会话事件首次重试延迟",
      description: "会话事件订阅失败后首次重试前的等待时长。",
    },
    sessionEventRetryMaxMs: {
      name: "会话事件最大重试延迟",
      description: "会话事件订阅连续重试时的等待时长上限。",
    },
    sessionLogReconnectBaseDelayMs: {
      name: "客户端会话日志重连基础延迟",
      description: "客户端会话日志重连基础延迟使用的等待时长。",
    },
    sessionLogReconnectMaxDelayMs: {
      name: "客户端会话日志重连最大延迟",
      description: "客户端会话日志重连最大延迟使用的等待时长。",
    },
    sessionLogDebugTtlMs: {
      name: "客户端会话日志调试有效期",
      description: "客户端会话日志调试有效期使用的保留期限。",
    },
    monotonicActionStopTimeoutMs: {
      name: "客户端单调动作停止超时",
      description: "客户端单调动作停止超时的最长等待时间。",
    },
    monotonicActionStopPollIntervalMs: {
      name: "客户端单调动作停止轮询间隔",
      description: "客户端单调动作停止轮询间隔使用的执行间隔。",
    },
    systemConfigActivationPollIntervalMs: {
      name: "系统参数生效状态轮询间隔",
      description: "系统参数已保存但尚未生效时，两次状态查询之间的等待时间。",
    },
    micMaxDurationSeconds: {
      name: "客户端麦克风最大持续时间秒",
      description: "客户端麦克风最大持续时间秒使用的持续时长。",
    },
    terminalTurnRetentionMs: {
      name: "客户端终态轮次保留时长",
      description: "客户端保留已结束轮次运行状态的时长。",
    },
    admissionRetryMinDelayMs: {
      name: "客户端准入重试最小延迟",
      description: "客户端准入重试最小延迟使用的等待时长。",
    },
    admissionRetryMaxDelayMs: {
      name: "客户端准入重试最大延迟",
      description: "客户端准入重试最大延迟使用的等待时长。",
    },
  },
  service: {
    httpAdmissionWindowMs: {
      name: "HTTP 准入窗口时长",
      description: "HTTP 准入窗口时长使用的统计或状态跟踪窗口时长。",
    },
    resourceAccessTtlMs: {
      name: "资源读取凭证有效期",
      description: "绑定具体资源的 GET/HEAD 读取凭证有效期。",
    },
    apiKeyTtlMs: {
      name: "服务API密钥有效期",
      description: "服务API密钥有效期使用的保留期限。",
    },
    orphanedTurnRecoveryGraceMs: {
      name: "服务孤立轮次恢复宽限",
      description: "服务孤立轮次恢复宽限使用的等待时长。",
    },
    userInteractionTimeoutMs: {
      name: "服务用户交互超时",
      description: "服务用户交互超时的最长等待时间。",
    },
    sessionLogMinIntervalMs: {
      name: "服务会话日志最小间隔",
      description: "服务会话日志最小间隔使用的执行间隔。",
    },
    startupProgressIntervalMs: {
      name: "服务启动进度间隔",
      description: "服务启动进度间隔使用的执行间隔。",
    },
    startupHeartbeatIntervalMs: {
      name: "服务启动心跳间隔",
      description: "服务启动心跳间隔使用的执行间隔。",
    },
    startupUnresponsiveTimeoutMs: {
      name: "服务启动无响应超时",
      description: "服务启动无响应超时的最长等待时间。",
    },
    startupStallTimeoutMs: {
      name: "服务启动停滞超时",
      description: "服务启动停滞超时的最长等待时间。",
    },
  },
  cli: {
    healthProbeMs: {
      name: "命令行健康检查探测",
      description: "命令行健康检查探测的最长等待时间。",
    },
  },
};
