/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export default {
  sessionPageSnapshots: {
    readers: {
      name: "会话分页快照读取器上限",
      description: "会话分页快照可同时保留的读取器数量上限。",
    },
  },
  sessionStorage: {
    messagePageSize: { name: "消息分页上限", description: "单次存储分页最多读取的消息数。" },
    messageReadPageSize: {
      name: "消息默认分页大小",
      description: "单次存储分页默认读取的消息数。",
    },
  },
  partitionStorage: {
    entityDirectoryMaxEntries: {
      name: "实体目录分页条目上限",
      description: "分区实体目录单页条目数量的协议上限。",
    },
    journalJsonMaxDepth: {
      name: "日志 JSON 嵌套上限",
      description: "分区日志 JSON 值嵌套深度的协议上限。",
    },
    entityPageWriteVectorLimit: {
      name: "实体分页写入向量上限",
      description: "持久化分区实体分页时单次向量写入的缓冲区数量上限。",
    },
    recordReadConcurrency: {
      name: "分区记录读取并发数",
      description: "分区集合批次中同时读取记录的数量上限。",
    },
    retainedReadFiles: {
      name: "分区读取文件句柄上限",
      description: "单个读取作用域内正文、偏移索引和实体目录共享的文件句柄数量上限。",
    },
  },
  artifact: {
    checkpointVerificationConcurrency: {
      name: "检查点校验并发数",
      description: "同时读取检查点的最大数量；结果和错误保持清单顺序。",
    },
  },
  clientPreview: {
    resourceConcurrency: {
      name: "资源读取并发数",
      description: "授权预览资源同时读取的最大数量。",
    },
    maxTableRows: { name: "表格预览行数上限", description: "表格预览允许解析和渲染的最大行数。" },
    maxTableColumns: {
      name: "表格预览列数上限",
      description: "表格预览每行允许解析和渲染的最大列数。",
    },
    maxTableCells: {
      name: "表格预览单元格上限",
      description: "表格预览允许解析和渲染的单元格总数。",
    },

    maxResourceFiles: {
      name: "文件预览资源文件数量",
      description: "单个 文件预览加载的不同外部资源文件数量上限。",
    },
  },
  runtimeEvents: {
    maxArchives: {
      name: "运行事件归档保留数量",
      description: "按数量保留的运行事件归档上限；设为 0 关闭按数量清理。",
    },
    maxCachedFiles: {
      name: "运行时事件最大缓存文件",
      description: "运行时事件最大缓存文件使用的数量阈值。",
    },
    batchMaxRecords: {
      name: "运行时事件批次最大记录",
      description: "运行时事件批次最大记录使用的数量阈值。",
    },
  },
  connectorInstances: {
    mysqlPoolLimit: {
      name: "连接器实例MySQL连接池上限",
      description: "连接器实例MySQL连接池上限使用的数量阈值。",
    },
    postgresPoolMax: {
      name: "连接器实例PostgreSQL连接池最大",
      description: "连接器实例PostgreSQL连接池最大使用的数量阈值。",
    },
  },
  eventProtocol: {
    authorityOutboxPageSize: {
      name: "权威事件发件箱分页上限",
      description: "单次发件箱分页读取或确认事件数量的协议上限。",
    },
    authorityOutboxPendingBatchSize: {
      name: "事件协议权威状态发件箱待处理批次大小",
      description: "事件协议权威状态发件箱待处理批次大小使用的数量阈值。",
    },
    authorityOutboxProjectionCacheSessions: {
      name: "事件协议权威状态发件箱投影缓存会话数",
      description: "内存中保留权威状态发件箱投影的会话数量上限。",
    },
  },
  longMemory: {
    workAssistantCollaborationMaxItems: {
      name: "长期记忆工作助手协作最大条目",
      description: "长期记忆工作助手协作最大条目使用的数量阈值。",
    },
    workQualityStandardsMaxItems: {
      name: "长期记忆工作质量标准最大条目",
      description: "长期记忆工作质量标准最大条目使用的数量阈值。",
    },
    workWorkStyleMaxItems: {
      name: "长期记忆工作风格最大条目",
      description: "长期记忆工作风格最大条目使用的数量阈值。",
    },
    workToolsMethodsMaxItems: {
      name: "长期记忆工作工具方法最大条目",
      description: "长期记忆工作工具方法最大条目使用的数量阈值。",
    },
    workLongTermProjectsMaxItems: {
      name: "长期记忆工作长期项目最大条目",
      description: "长期记忆工作长期项目最大条目使用的数量阈值。",
    },
    historyPreferencesCommonTopicsMaxItems: {
      name: "长期记忆历史偏好常见话题最大条目",
      description: "长期记忆历史偏好常见话题最大条目使用的数量阈值。",
    },
    socialImportantRelationshipsMaxItems: {
      name: "长期记忆社交重要关系最大条目",
      description: "长期记忆社交重要关系最大条目使用的数量阈值。",
    },
    personalityEmotionalTendenciesMaxItems: {
      name: "长期记忆个性情绪倾向最大条目",
      description: "长期记忆个性情绪倾向最大条目使用的数量阈值。",
    },
    personalityTraitsMaxItems: {
      name: "长期记忆个性特征最大条目",
      description: "长期记忆个性特征最大条目使用的数量阈值。",
    },
    interestsPreferredActivitiesMaxItems: {
      name: "长期记忆兴趣偏好活动最大条目",
      description: "长期记忆兴趣偏好活动最大条目使用的数量阈值。",
    },
    interestsFavoriteMusicMaxItems: {
      name: "长期记忆兴趣喜爱音乐最大条目",
      description: "长期记忆兴趣喜爱音乐最大条目使用的数量阈值。",
    },
    interestsFavoriteMoviesMaxItems: {
      name: "长期记忆兴趣喜爱电影最大条目",
      description: "长期记忆兴趣喜爱电影最大条目使用的数量阈值。",
    },
    interestsFavoriteBooksMaxItems: {
      name: "长期记忆兴趣喜爱书籍最大条目",
      description: "长期记忆兴趣喜爱书籍最大条目使用的数量阈值。",
    },
    interestsHobbiesMaxItems: {
      name: "长期记忆兴趣爱好最大条目",
      description: "长期记忆兴趣爱好最大条目使用的数量阈值。",
    },
  },
  contextProtocol: {
    turnSummaryCheckpointReceiptLimit: {
      name: "上下文协议轮次摘要检查点回执上限",
      description: "上下文协议轮次摘要检查点回执上限使用的数量阈值。",
    },
  },
  memory: {
    maxItems: {
      name: "记忆条目上限",
      description: "记忆处理时允许保留的条目数量上限。",
    },
  },
  attachments: {
    maxFileCount: {
      name: "附件最大文件数量",
      description: "附件最大文件数量使用的数量阈值。",
    },
  },
  toolIO: {
    readMaxLines: {
      name: "文件读取默认行数上限",
      description: "未指定读取行数时使用的默认上限，不得超过读取行数硬上限。",
    },
    readMaxLinesLimit: {
      name: "文件读取行数硬上限",
      description: "文件读取请求允许指定的最大行数。",
    },
    searchMaxResults: {
      name: "搜索默认结果上限",
      description: "未指定搜索结果数量时使用的默认上限。",
    },
    searchMaxResultsLimit: {
      name: "搜索结果数量硬上限",
      description: "搜索请求允许指定的最大结果数量。",
    },
    searchContextLines: {
      name: "搜索默认上下文行数",
      description: "每处搜索命中默认显示的前后文行数；0 表示不显示上下文。",
    },
    searchContextLinesLimit: {
      name: "搜索上下文行数硬上限",
      description: "搜索请求允许指定的最大前后文行数。",
    },
    patchFailureContextRadius: {
      name: "工具IO补丁失败上下文半径",
      description: "工具IO补丁失败上下文半径使用的数量阈值。",
    },
  },
  diagnostics: {
    modelContextPreviewLimit: {
      name: "诊断模型上下文预览上限",
      description: "诊断模型上下文预览上限使用的数量阈值。",
    },
    executionReportSlowestToolCalls: {
      name: "诊断执行报告最慢工具调用",
      description: "诊断执行报告最慢工具调用使用的数量阈值。",
    },
  },
  web: {
    maxRedirects: {
      name: "网页最大重定向",
      description: "网页最大重定向使用的数量阈值。",
    },
    readableExtractMaxLines: {
      name: "网页可读提取最大行数",
      description: "网页可读提取最大行数使用的数量阈值。",
    },
    textMaxLines: {
      name: "网页文本最大行数",
      description: "网页文本最大行数使用的数量阈值。",
    },
  },
  desktop: {
    logRetainCount: {
      name: "桌面端日志保留数量",
      description: "桌面端日志保留数量使用的数量阈值。",
    },
  },
  harness: {
    jsonlFlushMaxSize: {
      name: "HarnessJSONL刷盘最大大小",
      description: "HarnessJSONL刷盘最大大小使用的数量阈值。",
    },
    jsonlMaxBufferEntries: {
      name: "HarnessJSONL最大缓冲区条目",
      description: "HarnessJSONL最大缓冲区条目使用的数量阈值。",
    },
    jsonlMaxFiles: {
      name: "HarnessJSONL最大文件",
      description: "HarnessJSONL最大文件使用的数量阈值。",
    },
    maxRuns: {
      name: "Harness最大运行",
      description: "Harness最大运行使用的数量阈值。",
    },
    completedDialogIds: {
      name: "Harness已完成对话标识",
      description: "Harness已完成对话标识使用的数量阈值。",
    },
    incrementalMessageCacheEntries: {
      name: "Harness增量消息缓存条目",
      description: "Harness增量消息缓存条目使用的数量阈值。",
    },
  },
  client: {
    resendDebugLimit: {
      name: "客户端重发调试上限",
      description: "客户端重发调试上限使用的数量阈值。",
    },
    toolLogDebugLimit: {
      name: "客户端工具日志调试上限",
      description: "客户端工具日志调试上限使用的数量阈值。",
    },
    consumedEventIdsLimit: {
      name: "客户端已消费事件标识上限",
      description: "客户端已消费事件标识上限使用的数量阈值。",
    },
    executionLogDisplayLimit: {
      name: "客户端执行日志展示上限",
      description: "客户端执行日志展示上限使用的数量阈值。",
    },
    messageAnchorScrollOffsetPx: {
      name: "客户端消息锚点滚动偏移",
      description: "客户端消息锚点滚动偏移的固定约束，不支持运行时修改。",
    },
    messageAnchorCurrentThresholdPx: {
      name: "客户端消息锚点当前阈值",
      description: "客户端消息锚点当前阈值的固定约束，不支持运行时修改。",
    },
    messageListEstimatedRowHeightPx: {
      name: "客户端消息列表估计行高度",
      description: "客户端消息列表估计行高度的固定约束，不支持运行时修改。",
    },
    messageListInitialViewportHeightPx: {
      name: "客户端消息列表初始视口高度",
      description: "客户端消息列表初始视口高度的固定约束，不支持运行时修改。",
    },
    messageListVirtualOverscan: {
      name: "客户端消息列表虚拟预渲染",
      description: "客户端消息列表虚拟预渲染使用的数量阈值。",
    },
    attachmentListEstimatedRowHeightPx: {
      name: "客户端附件列表估计行高度",
      description: "附件列表动态测量前的估计行高度，不支持运行时修改。",
    },
    attachmentListViewportHeightPx: {
      name: "客户端附件列表视口高度",
      description: "附件列表滚动视口的最大高度，不支持运行时修改。",
    },
    attachmentListVirtualOverscan: {
      name: "客户端附件列表虚拟预渲染",
      description: "附件列表视口外预渲染的卡片数量。",
    },
    thinkingDetailEstimatedRowHeightPx: {
      name: "客户端思考详情估计行高度",
      description: "客户端思考详情估计行高度的固定约束，不支持运行时修改。",
    },
    thinkingDetailInitialViewportHeightPx: {
      name: "客户端思考详情初始视口高度",
      description: "客户端思考详情初始视口高度的固定约束，不支持运行时修改。",
    },
    thinkingDetailVirtualOverscan: {
      name: "客户端思考详情虚拟预渲染",
      description: "客户端思考详情虚拟预渲染使用的数量阈值。",
    },
    frameHealthTopScriptLimit: {
      name: "客户端帧健康检查排行脚本上限",
      description: "客户端帧健康检查排行脚本上限使用的数量阈值。",
    },
    sessionListRecentDayGroupCount: {
      name: "客户端会话列表最近日分组数量",
      description: "客户端会话列表最近日分组数量使用的数量阈值。",
    },
  },
  sessionLog: {
    maxBatchSize: {
      name: "会话日志最大批次大小",
      description: "会话日志最大批次大小使用的数量阈值。",
    },
    maxQueueSize: {
      name: "会话日志最大队列大小",
      description: "会话日志最大队列大小使用的数量阈值。",
    },
    maxDebugQueueSize: {
      name: "会话日志最大调试队列大小",
      description: "会话日志最大调试队列大小使用的数量阈值。",
    },
  },
  agentProxy: {
    fixedWindowMaxRequests: {
      name: "智能体代理固定窗口最大请求",
      description: "智能体代理固定窗口最大请求使用的数量阈值。",
    },
    maxChannelEvents: {
      name: "通道事件缓存条数上限",
      description: "每个代理通道允许保留的事件数量上限。",
    },
    maxConnections: {
      name: "智能体代理连接数上限",
      description: "智能体代理允许同时保留的连接数量上限。",
    },
    httpRateLimitMaxRequests: {
      name: "智能体代理HTTP速率上限最大请求",
      description: "智能体代理HTTP速率上限最大请求使用的数量阈值。",
    },
    wsRateLimitMaxUpgrades: {
      name: "智能体代理WebSocket速率上限最大升级",
      description: "智能体代理WebSocket速率上限最大升级使用的数量阈值。",
    },
    ideWsRateLimitMaxUpgrades: {
      name: "智能体代理IDEWebSocket速率上限最大升级",
      description: "智能体代理IDEWebSocket速率上限最大升级使用的数量阈值。",
    },
    ideHttpRateLimitMaxRequests: {
      name: "智能体代理IDEHTTP速率上限最大请求",
      description: "智能体代理IDEHTTP速率上限最大请求使用的数量阈值。",
    },
    maxReplayEvents: {
      name: "事件重放数量上限",
      description: "代理重放流程允许处理的事件数量上限。",
    },
    invalidUpstreamFrameLimit: {
      name: "智能体代理无效上游帧上限",
      description: "智能体代理无效上游帧上限使用的数量阈值。",
    },
    commandRemovalHistoryLimit: {
      name: "智能体代理命令移除历史上限",
      description: "智能体代理命令移除历史上限使用的数量阈值。",
    },
  },
  service: {
    httpConnectionLimit: {
      name: "连接请求窗口上限",
      description: "连接请求窗口上限使用的数量阈值。",
    },
    httpMutationLimit: {
      name: "修改请求窗口上限",
      description: "修改请求窗口上限使用的数量阈值。",
    },
    httpReadLimit: {
      name: "读取请求窗口上限",
      description: "读取请求窗口上限使用的数量阈值。",
    },
  },
};
