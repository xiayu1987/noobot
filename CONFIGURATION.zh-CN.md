# 配置说明

中文 | [English](./CONFIGURATION.md)

本文档基于最新示例：

- `service/config/global.config.example.json`
- `service/.env.example`

---

## 1）配置文件位置

| 范围         | 路径                                        | 说明                                 |
| ------------ | ------------------------------------------- | ------------------------------------ |
| 全局配置     | `service/config/global.config.json`         | 系统级运行配置                       |
| 全局示例     | `service/config/global.config.example.json` | 最新参考模板                         |
| 用户运行配置 | `workspace/<userId>/config.json`            | 单用户生效配置                       |
| 系统参数     | `workspace/config-params.json`              | 全局占位符参数                       |
| 用户参数     | `workspace/<userId>/config-params.json`     | 用户占位符参数                       |
| 环境变量文件 | `service/.env`                              | 后端环境变量（示例：`.env.example`） |

---

## 2）环境变量

| 键名                                                               | 类型         | 示例                  | 说明                                                                                                                                                                                            |
| ------------------------------------------------------------------ | ------------ | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PORT`                                                             | number       | `10061`               | 后端监听端口                                                                                                                                                                                    |
| `NOOBOT_WORKSPACE_ROOT`                                            | string(path) | `/abs/path/workspace` | 由启动拓扑注入的工作区绝对路径（从 `service/config/global.config.json` 的 `workspace_root` 解析）。运行时事件只写在这个根目录下，缺失即报错。                                                   |
| `NOOBOT_SETUP_WORKSPACE_ROOT`                                      | string(path) | `../workspace`        | 非交互初始化时写入 `workspace_root` 的初始值，相对 `service/`。只在首次初始化时由项目启动器读取，运行时进程不读取。                                                                             |
| `NOOBOT_RUNTIME_EVENT_STATE_LOG`                                   | boolean      | `true`                | runtime-events 是否记录状态类 session 日志。                                                                                                                                                    |
| `NOOBOT_RUNTIME_EVENT_MESSAGE_LOG`                                 | boolean      | `true`                | runtime-events 是否记录消息类 session 日志。                                                                                                                                                    |
| `NOOBOT_RUNTIME_EVENT_INTERACTION_LOG`                             | boolean      | `true`                | runtime-events 是否记录交互类 session 日志。                                                                                                                                                    |
| `NOOBOT_RUNTIME_EVENT_TRANSPORT_LOG`                               | boolean      | `true`                | runtime-events 是否记录传输类 session 日志。                                                                                                                                                    |
| `NOOBOT_RUNTIME_EVENT_AGENT_PROXY_LOG`                             | boolean      | `true`                | runtime-events 是否记录 agent-proxy 类 session 日志。                                                                                                                                           |
| `NOOBOT_RUNTIME_EVENT_SYSTEM_LOG`                                  | boolean      | `true`                | runtime-events 是否记录系统类 session 日志。                                                                                                                                                    |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_LIFECYCLE_LOG`                      | boolean      | `true`                | runtime-events 是否记录前端生命周期类 session 日志。                                                                                                                                            |
| `NOOBOT_RUNTIME_EVENT_AGENT_PROXY_HTTP_LOG`                        | boolean      | `true`                | runtime-events 是否记录 agent-proxy HTTP 类 session 日志。                                                                                                                                      |
| `NOOBOT_RUNTIME_EVENT_AGENT_PROXY_WEBSOCKET_LOG`                   | boolean      | `true`                | runtime-events 是否记录 agent-proxy WebSocket 类 session 日志。                                                                                                                                 |
| `NOOBOT_RUNTIME_EVENT_AGENT_PROXY_ROUTE_LOG`                       | boolean      | `true`                | runtime-events 是否记录 agent-proxy 路由类 session 日志。                                                                                                                                       |
| `NOOBOT_RUNTIME_EVENT_BACKEND_WEBSOCKET_LOG`                       | boolean      | `true`                | runtime-events 是否记录后端 WebSocket 类 session 日志。                                                                                                                                         |
| `NOOBOT_RUNTIME_EVENT_BACKEND_LIFECYCLE_LOG`                       | boolean      | `true`                | runtime-events 是否记录后端生命周期类 session 日志。                                                                                                                                            |
| `NOOBOT_RUNTIME_EVENT_STATE_MACHINE_DEBUG`                         | boolean      | `false`               | runtime-events 是否记录状态机专项 debug。                                                                                                                                                       |
| `NOOBOT_RUNTIME_EVENT_RESEND_DEBUG`                                | boolean      | `false`               | runtime-events 是否记录重发专项 debug。                                                                                                                                                         |
| `NOOBOT_RUNTIME_EVENT_STOP_DEBUG`                                  | boolean      | `false`               | runtime-events 是否记录停止专项 debug。                                                                                                                                                         |
| `NOOBOT_RUNTIME_EVENT_SESSION_LOG_WS_DEBUG`                        | boolean      | `false`               | runtime-events 是否记录 session 日志 WebSocket 自诊断（`session-log-ws`）。随 policy 下发给前端，统一控制后端 log-ws、agent-proxy 与前端日志通道的 console 诊断。                               |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_STOP_CONTINUE_DEBUG`                | boolean      | `false`               | runtime-events 是否记录前端停止/继续专项 debug。                                                                                                                                                |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_RECONNECT_TIMING_DEBUG`             | boolean      | `false`               | runtime-events 是否记录前端重连时序专项 debug。                                                                                                                                                 |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_THINKING_REPLAY_DEBUG`              | boolean      | `false`               | runtime-events 是否记录前端思考面板回放专项 debug。                                                                                                                                             |
| `NOOBOT_RUNTIME_EVENT_TIMELINE_PIPELINE_DEBUG`                     | boolean      | `false`               | runtime-events 是否记录时间线管线专项 debug（仅后端，不下发前端）。                                                                                                                             |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_TOOL_LOG_WINDOW_DEBUG`              | boolean      | `false`               | runtime-events 是否记录前端工具日志窗口专项 debug。                                                                                                                                             |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_TERMINAL_RESOLUTION_DEBUG`          | boolean      | `false`               | runtime-events 是否记录前端终态判定专项 debug。                                                                                                                                                 |
| `NOOBOT_RUNTIME_EVENT_AGENT_PROXY_ROUTE_DEBUG`                     | boolean      | `false`               | runtime-events 是否记录 agent-proxy 路由专项 debug。                                                                                                                                            |
| `NOOBOT_RUNTIME_EVENT_WORKFLOW_DIAGNOSTICS_DEBUG`                  | boolean      | `false`               | runtime-events 是否记录工作流诊断专项 debug。                                                                                                                                                   |
| `NOOBOT_RUNTIME_EVENT_CONTEXT_IDENTITY_DEBUG`                      | boolean      | `false`               | runtime-events 是否记录持久化消息身份、Context 组装、模型投影和停止快照诊断。                                                                                                                   |
| `NOOBOT_RUNTIME_EVENT_AGENT_CONTEXT_DEBUG`                         | boolean      | `false`               | runtime-events 是否记录 `agent.context.*` 诊断；同时控制 execution-events bundle 是否保留。                                                                                                     |
| `NOOBOT_RUNTIME_EVENT_AGENT_TRANSPORT_DEBUG`                       | boolean      | `false`               | runtime-events 是否记录服务端 agent-transport HTTP 命令诊断。                                                                                                                                   |
| `NOOBOT_RUNTIME_EVENT_AGENT_CONTEXT_PROTOCOL_DEBUG`                | boolean      | `false`               | runtime-events 是否记录 `agent.contextProtocol.*` 诊断；同时控制 execution-events bundle 是否保留。                                                                                             |
| `NOOBOT_RUNTIME_EVENT_MODEL_CONTEXT_TRACE_DEBUG`                   | boolean      | `false`               | 将 `model_context_trace` 的阶段摘要和实际模型调用审计证据写入 `events/debug-model-context-trace.jsonl`；execution-events bundle 也受此开关控制。 阶段摘要不保存逐条消息，调用审计保留逐条证据。 |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_STREAM_DELTA_DEBUG`                 | boolean      | `false`               | runtime-events 是否记录前端对仅传输流式 delta（`llm_delta`/`activity_delta`）的逐块诊断，写入 `stream-delta` debug 文件而非 `logs/transport.jsonl`；未路由的 delta 仍以 warn 记入 transport。   |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_TRANSPORT_DIAGNOSTICS_DEBUG`        | boolean      | `false`               | runtime-events 是否记录前端传输诊断（`transport-diagnostics`）：WebSocket 接收、回执、重连判定，以及消息投影成功步骤；投影失败步骤始终以 warn 记入 transport。                                  |
| `NOOBOT_RUNTIME_EVENT_FILE_ACCESS_DEBUG`                           | boolean      | `false`               | runtime-events 是否记录 service 宿主文件与 file-crud 访问追踪（`file-access`），按 `x-noobot-file-trace-id` 请求头关联。                                                                        |
| `NOOBOT_RUNTIME_EVENT_PLUGIN_RUN_CONFIG_DEBUG`                     | boolean      | `false`               | runtime-events 是否记录每次运行规范化后的插件配置快照（`plugin-run-config`），取代 `NOOBOT_PLUGIN_DEBUG`。                                                                                      |
| `NOOBOT_RUNTIME_EVENT_SEMANTIC_TRANSFER_DEBUG`                     | boolean      | `false`               | runtime-events 是否记录 agent 语义转存执行日志的会话通道副本（`semantic-transfer`）；execution-events bundle 不受此开关影响。                                                                   |
| `NOOBOT_RUNTIME_EVENT_AGENT_PROXY_HTTP_TRACE_DEBUG`                | boolean      | `false`               | runtime-events 是否记录 agent-proxy HTTP 请求追踪（`agent-proxy-http-trace`），按文件追踪 id 关联。                                                                                             |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_TURN_RUNTIME_DIAGNOSTICS_DEBUG`     | boolean      | `false`               | runtime-events 是否记录前端回合运行态诊断（`turn-runtime-diagnostics`）。                                                                                                                       |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_PLUGIN_RUNTIME_DIAGNOSTICS_DEBUG`   | boolean      | `false`               | runtime-events 是否记录前端插件运行态诊断（`plugin-runtime-diagnostics`）。                                                                                                                     |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_MESSAGE_MUTATION_DIAGNOSTICS_DEBUG` | boolean      | `false`               | runtime-events 是否记录前端消息变更诊断（`message-mutation-diagnostics`）。                                                                                                                     |
| `NOOBOT_RUNTIME_EVENT_FRONTEND_EVENT_PROCESSING_TIMING_DEBUG`      | boolean      | `false`               | runtime-events 是否记录前端逐事件处理耗时（`event-processing-timing`）：排队延迟、同步分发耗时、到下一帧耗时，均为页面内 `performance.now()` 差值。                                             |
| `NOOBOT_RUNTIME_EVENT_BACKEND_DELIVERY_TIMING_DEBUG`               | boolean      | `false`               | runtime-events 是否记录后端投递耗时（`delivery-timing`）：每轮 agent 上游投递的排队等待与执行耗时汇总，以及 service WebSocket 发送回调超过 20ms 的记录。关闭时不采集任何计时。                  |
| `NOOBOT_RUNTIME_EVENT_SESSION_TURN_FULL_DEBUG`                     | boolean      | `false`               | 执行日志是否记录完整轮次快照事件 `session_turn_full`。                                                                                                                                          |
| `NOOBOT_RUNTIME_EVENT_MESSAGE_PERSISTENCE_SUCCESS_DEBUG`           | boolean      | `false`               | 执行日志是否记录消息持久化成功事件（`assistant_message_saved`/`tool_message_saved`）。                                                                                                          |
| `NOOBOT_HOOK_RUNTIME_EVENTS_MODE`                                  | string       | `summary`             | Hook 运行时事件的记录粒度。`summary` 只记摘要；`verbose`/`trace`/`debug`/`full`/`1`/`true`/`on`/`yes` 记录完整 hook 载荷。运行时与调用选项中的配置优先于环境变量。                              |

Session 日志 WebSocket：

- 入口：后端 `/logs/ws`，前端通常通过 `/api/logs/ws` 访问，agent-proxy 通过后端 upstream 访问。
- 鉴权：复用现有 API key WebSocket 鉴权。
- 存储：后端按 `sessionId` 建目录，并按分类写 JSONL 文件（`state`、`message`、`interaction`、`transport`、`agent-proxy`、`system`）；debug 日志按记录顶层字段 `debugType` 拆分为 `debug-<debugType>.jsonl`。`debugType` 仅且必须出现在 `category=debug` 上，并须在 `RUNTIME_EVENTS_SESSION_LOG_DEBUG_TYPES` 登记；`level=debug` 只允许用于 debug 分类；不符合的记录直接拒收，不写入任何兜底文件。
- 主要字段：`source`、`category`、`event`、`sessionId`，可选 `dialogProcessId` / `turnScopeId`，以及用于状态机、消息流、前后端交互和 agent-proxy 事件的精简 `data` 载荷。
- 控制：前端和 agent-proxy 只通过日志 WebSocket 发送事件；是否记录统一由 runtime-events 按 `runtime-events-config.js` 中的具体业务小类型开关决定。
- 内部 session 日志开关按 `sessionLogControls.log.*` 与 `sessionLogControls.debug.*` 分组；扁平开关字段不属于协议。

---

## 3）全局配置（`global.config.json`）

### 3.1 核心字段

| 键名                      | 类型         | 说明                                 |
| ------------------------- | ------------ | ------------------------------------ |
| `workspace_root`          | string(path) | 工作区根目录                         |
| `workspace_template_path` | string(path) | 工作区资产包目录（services、skills） |
| `default_provider`        | string       | 默认模型别名                         |
| `memory_max_items`        | number       | 短期记忆条目上限                     |
| `max_tool_loop_turns`     | number       | 单轮工具调用循环上限                 |
| `streaming`               | boolean      | 是否启用流式输出                     |
| `run_timeout_ms`          | number       | 单次运行超时（毫秒），如 `7200000`   |

### 3.2 会话策略

模型历史上下文由 agent 运行时固定处理：保留最新 5 个 `dialogProcessId/dialogId` 轮次。会话历史窗口不提供配置项。

服务要求在全局配置中设置 `partitionSessionStorage`。`maxJournals` 限制同一会话运行时服务的所有工作区合计驻留日志数，不是磁盘配额。`journalLimits` 定义单个日志的预算。创建或迁移会话前，先用有代表性的工作区核定预算。已发布日志绑定这些限制。服务启动时会在开放 HTTP 和 WebSocket 前自动迁移旧会话。手动迁移计划须使用服务当前生效的 `journalLimits`。参见[示例配置](service/config/global.config.example.json)和[升级步骤](docs/session-storage-architecture.md#41-切换执行入口)。

### 3.3 附件策略

仅全局配置生效，用户配置不能覆盖。未配置的键使用内置默认值，非法值直接报错。

| 键名                               | 类型     | 说明                           |
| ---------------------------------- | -------- | ------------------------------ |
| `attachments.max_file_count`       | integer  | 单次请求最大附件数（>= 1）     |
| `attachments.max_file_size_bytes`  | integer  | 单文件大小上限（>= 1）         |
| `attachments.max_total_size_bytes` | integer  | 总上传大小上限（>= 1）         |
| `attachments.allowed_extensions`   | string[] | 允许后缀白名单，为空表示不限制 |

#### 多模态默认模型

| 键名                                         | 类型   | 说明                 |
| -------------------------------------------- | ------ | -------------------- |
| `multimodal.parsing.default_models.audio`    | string | 音频解析默认模型别名 |
| `multimodal.parsing.default_models.video`    | string | 视频解析默认模型别名 |
| `multimodal.parsing.default_models.image`    | string | 图片解析默认模型别名 |
| `multimodal.parsing.default_models.document` | string | 文档解析默认模型别名 |
| `multimodal.generation.default_models.image` | string | 图片生成默认模型别名 |

这里引用的 provider 必须显式声明对应能力。一次解析调用包含的多种输入若配置了不同默认模型，必须通过 `model_name` 显式指定一个同时支持全部输入类型的模型。

### 3.4 工具配置

> 所有工具统一支持：`tools.<tool_name>.enabled`

| 键名                                                        | 类型         | 说明                                                                                      |
| ----------------------------------------------------------- | ------------ | ----------------------------------------------------------------------------------------- |
| `tools.read_file.enabled`                                   | boolean      | 启用文件读取工具                                                                          |
| `tools.write_file.enabled`                                  | boolean      | 启用文件写入工具                                                                          |
| `tools.list_skills.enabled`                                 | boolean      | 启用技能列表工具                                                                          |
| `tools.call_service.enabled`                                | boolean      | 启用外部服务调用工具                                                                      |
| `tools.call_mcp_task.enabled`                               | boolean      | 启用 MCP 任务工具                                                                         |
| `tools.switch_model.enabled`                                | boolean      | 启用模型切换工具                                                                          |
| `tools.user_interaction.enabled`                            | boolean      | 启用用户交互工具                                                                          |
| `tools.execute_native_script.enabled`                       | boolean      | 启用受控 Playwright、LibreOffice、FFmpeg 和 FFprobe 执行能力（默认 `true`，支持用户配置） |
| `tools.execute_script.enabled`                              | boolean      | 启用脚本执行工具                                                                          |
| `tools.execute_script.script_timeout_ms`                    | number       | 脚本超时                                                                                  |
| `security.trusted_directories`                              | string[]     | 文件工具风险判定使用的可信宿主目录；默认 `["*"]`                                          |
| `security.execution_isolation.mode`                         | enum         | `sandbox` 在 Docker 中隔离可编程工作区计算；固定文件 I/O 仍由宿主受控执行                 |
| `security.execution_isolation.sandbox.provider`             | enum         | 工作区沙箱提供者（`docker`）                                                              |
| `security.execution_isolation.sandbox.scope`                | enum         | 容器范围（`user`）                                                                        |
| `security.execution_isolation.sandbox.container_name`       | string       | 用户级工作区沙箱容器名前缀                                                                |
| `security.execution_isolation.sandbox.image`                | string       | 可编程工作区计算使用的 Docker 镜像                                                        |
| `security.execution_isolation.sandbox.mounts`               | object[]     | 显式授权的额外宿主到容器挂载                                                              |
| `security.execution_isolation.sandbox.mounts[].source`      | string(path) | 宿主绝对路径，支持 Linux、macOS、Windows 盘符和 UNC 路径                                  |
| `security.execution_isolation.sandbox.mounts[].target`      | string(path) | `/workspace` 托管目录之外的容器绝对路径                                                   |
| `security.execution_isolation.sandbox.mounts[].description` | string       | 可选的挂载说明                                                                            |
| `security.execution_isolation.sandbox.mounts[].read_only`   | boolean      | `true` 时只读挂载；默认可写，以保留原有额外挂载行为                                       |
| `security.execution_isolation.sandbox.lock_wait_timeout_ms` | number       | 复用同一容器时的排队超时，最小 `100` 毫秒                                                 |

`execute_native_script` 注入受控的 Playwright、LibreOffice、FFmpeg/FFprobe、声明输入文件、任务输出和用户交互能力。文件唯一协议为 `files.input`、`files.readText`、`files.readJson`、`files.writeText`、`files.writeJson`、`output.file`、`output.tempFile` 和 `output.directory`。读取接受 `input://`、`output://`、`temp://`，写入只接受 `output://`，能力 wrapper 在内部解析任务路径；不暴露 import、Shell 命令、环境变量、可执行文件选择或任意宿主路径。能力选项一律声明在各自的能力方法上，因此工具 schema 始终只有 `script_body`、`inputs`、`arguments` 和 `riskLevel` 四项。浏览器导航只接受 HTTP(S)，另放行 `data:`、`blob:` 和 `about:` 资源，但不限制主机为 loopback。输出统一通过 semantic-transfer 持久化。该宿主受限模式用于受信任的本地/管理员自动化，不是面向恶意代码的操作系统安全沙箱。

`browser.newPage({ headed, profile })` 解析到由 agent 主进程持有的持久化 Chromium profile，而不是用完即弃的临时 context。每个 profile 位于 `<profile 根>/<用户 ID>/<profile 名>`，profile 根来自 `NOOBOT_BROWSER_PROFILE_ROOT`（桌面客户端指向 `<userData>/browser-profiles`），否则回落到 `<basePath>/runtime/browser-profiles`。归属用户 ID 由 agent 注入，脚本无法传入；脚本只能指定 `profile`，且该名称必须通过防路径穿越校验。因为浏览器窗口必须比打开它的脚本活得更久，脚本结束后窗口保持打开，只能由 `browser.closeProfile({ profile })` 或用户手动关闭来释放。`headed: true` 要求存在可用的显示会话，同一 profile 不能同时以有头和无头模式打开。

持久化 profile 是对脚本隔离的一次有意放宽：登录会话期间写入的 cookie、`localStorage` 和 `IndexedDB` 会跨脚本、跨轮次、跨重启保留，因此同一用户后续的任何脚本都能读到该 profile 中累积的全部登录态。profile 只按用户 ID 和 profile 名隔离，不按脚本或轮次隔离。有头模式下请求过滤同时放宽，以便通过第三方身份提供方和 CDN 完成交互式登录。建议用独立的 profile 名隔开互不相关的凭据，脚本不需要登录态时优先使用默认的无头模式。当非桌面客户端形态下 profile 根回落到临时目录时，登录态不会跨重启保留。

`ui.waitForUser({ content, fields })` 会挂起脚本，直到用户通过标准交互通道作答，这正是在有头浏览器中完成人工登录的前提。等待期间脚本超时计时停表，所有挂起请求结束后恢复，因此人工耗时不会触发超时强杀。交互被取消时脚本失败。

执行隔离规范由 `@noobot/execution-isolation-protocol` workspace 唯一维护。额外挂载只能通过全局管理员配置声明；挂载源、目标或只读状态变化后，托管 Docker 容器会在下一次脚本执行前重建。额外挂载不会扩大文件工具授权，也不能覆盖 `/workspace`。

`security.trusted_directories` 只能由全局管理员配置，并且只影响风险等级，不授予任何文件访问权限。未配置时等效于 `["*"]`，即除平台系统保护目录和 `security.path_policy.roles.super_admin.host.denied_roots` 外，所有宿主目录均可信。配置具体绝对路径后，只信任这些目录及其子目录；配置空数组表示不信任任何宿主目录。相对路径以及同时包含 `"*"` 和具体路径的配置会被路径协议拒绝。即使配置了 `"*"` 或系统目录的父目录，系统保护目录和拒绝目录也始终不可信。可信宿主文件的读取/搜索采用与 workspace 相同的风险等级，写入/补丁为 `medium`。任意宿主 Shell 仍保持 `critical`，因为仅靠路径判定无法保证 Shell 命令只访问可信目录。
| `tools.access_connector.enabled` | boolean | 启用连接器访问工具 |
| `tools.max_output_chars` | number | 工具输出清洗与截断的统一长度上限 |
| `tools.multimodal_gen_img.enabled` | boolean | 启用图片生成工具 |
| `tools.multimodal_gen_vid.enabled` | boolean | 启用视频生成工具 |
| `tools.help.enabled` | boolean | 启用帮助工具 |
| `tools.do_search_web.enabled` | boolean | 启用网页搜索工具 |
| `tools.do_search_web.mode` | enum | 搜索后端：`model_web_search` / `search_engine` |
| `tools.do_search_web.model_web_search.model` | string | 模型内置网页搜索使用的模型别名/名称 |
| `tools.do_search_web.search_engine.prompt` | string | 搜索引擎模式注入的提示词 |
| `tools.do_search_web.search_engine.endpoints.search.url` | string(url) | 搜索端点 URL（支持 `${VAR_NAME}`） |
| `tools.do_search_web.search_engine.endpoints.search.query_string_format` | string | 搜索查询字符串模板 |
| `tools.do_search_web.search_engine.endpoints.search.body_format` | string | 搜索请求体模板 |
| `tools.do_search_web.search_engine.endpoints.search.custom_param_format` | string | 自定义端点参数说明 |

大上下文长度阈值默认值：

- 阶段小结字符阈值：350000
- semantic-transfer 直传阈值：40000 字符
- semantic-transfer 工具结果 inline 阈值：40000 字符
- semantic-transfer 工具输入 overflow 阈值：40000 字符

长度相关阈值统一集中在 `@noobot/shared/length-thresholds`（`shared/length-thresholds.js`）。后续调整字符数、字节数、字符串预览长度时优先改这个包导出。

说明：

- `security.execution_isolation.sandbox.mounts` 不配置或为空时，不添加额外挂载。
- 每条挂载必须同时提供宿主绝对路径 `source` 和容器绝对路径 `target`。
- 全局示例默认不额外挂载项目目录。

### 3.5 情景配置

| 键名                                      | 类型   | 说明                                                                |
| ----------------------------------------- | ------ | ------------------------------------------------------------------- |
| `scenarios.default`                       | string | 默认内置或自定义情景键；请求未设置 `config.scenario` 时使用         |
| `scenarios.definitions.programming.model` | string | 编程情景默认运行模型别名/模型名（请求未设置 `runtimeModel` 时生效） |
| `scenarios.definitions.text.model`        | string | 文本情景默认运行模型别名/模型名（请求未设置 `runtimeModel` 时生效） |

情景定义由系统内置，包含三个固定情景：

- `full`（全能，默认）：tools/context/services/mcp_servers 均为 `["*"]`，表示不额外限制。
- `programming`（编程）：固定使用代码任务策略，包含代码修改必要工具、代码上下文段和 `do_search_web` 工具；配置文件只允许覆盖 `model`。
- `text`（文本）：固定使用文本处理策略及对应工具/上下文；配置文件只允许覆盖 `model`。

内置情景的名称、描述和能力列表仍由系统维护。连接响应同时返回 `localizations.zh-CN` 和 `localizations.en-US`，每种语言包含 `name`、`description`；前端按当前语言展示，无需重连，也不维护情景专用翻译。顶层 `name`、`description` 是请求语言的投影。

全局及用户配置可声明自定义情景键。中英文名称和描述均须非空，缺少任一语言的自定义定义不生效。用户自定义定义按键整体覆盖同名全局定义，不逐字段合并。未知默认情景回退至有效全局默认或 `full`。自定义情景可声明 `model`、`tools`、`context`、`services`、`mcp_servers`（运行时/API 为 `mcpServers`），不会绕过既有授权。插件配置通过独立的 `plugins` 返回，不按情景键推断。

```json
{
  "scenarios": {
    "default": "review",
    "definitions": {
      "review": {
        "localizations": {
          "zh-CN": { "name": "审阅", "description": "审阅代码与变更" },
          "en-US": { "name": "Review", "description": "Review code and changes" }
        },
        "tools": ["read_file", "search"],
        "context": ["scenario", "system_runtime", "base_prompt"],
        "services": [],
        "mcp_servers": []
      }
    }
  }
}
```

### 3.5.1 插件配置

| 键名                                     | 类型    | 说明                                                                           |
| ---------------------------------------- | ------- | ------------------------------------------------------------------------------ |
| `plugins.<name>.enabled`                 | boolean | 插件总开关。为 `false` 时前端不展示且运行时禁用。                              |
| `plugins.<name>.mode`                    | enum    | 插件默认运行模式。目前支持 `on` / `off`（`off` 表示插件可用但默认不激活）。    |
| `plugins.harness.stepModels.<purpose>`   | string  | Harness 各步骤模型别名（`planning` / `guidance` / `acceptance` / `default`）。 |
| `plugins.workflow.semanticModel`         | string  | Workflow 语义处理使用的模型别名/名称。                                         |
| `plugins.workflow.parallelNodeExecution` | boolean | 是否并行执行符合条件的工作流节点。                                             |

当前仓库插件默认值：

- `plugins.harness.enabled = true`
- `plugins.harness.mode = "off"`
- `plugins.harness.stepModels = { planning, guidance, acceptance, default }`（填写当前配置中已启用的模型别名）
- `plugins.workflow.enabled = true`
- `plugins.workflow.mode = "off"`
- `plugins.workflow.semanticModel = "<configured-model-alias>"`
- 全局示例中 `plugins.workflow.parallelNodeExecution = true`

### 3.6 模型提供方（`providers.<alias>`）

可直接复制的当前模型配置维护在 [`model-protocol/model-library/providers`](model-protocol/model-library/providers)。运行时仍只读取已复制到实际配置中的 provider 能力声明。

| 键名                                                                       | 类型        | 说明                                                                                                                                                                                                                           |
| -------------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `providers.<alias>.enabled`                                                | boolean     | 是否启用                                                                                                                                                                                                                       |
| `providers.<alias>.used_for_conversation`                                  | boolean     | 是否可用于会话                                                                                                                                                                                                                 |
| `providers.<alias>.api_key`                                                | string      | 模型密钥（支持 `${VAR_NAME}`）                                                                                                                                                                                                 |
| `providers.<alias>.base_url`                                               | string(url) | 模型网关地址                                                                                                                                                                                                                   |
| `providers.<alias>.model`                                                  | string      | 模型名                                                                                                                                                                                                                         |
| `providers.<alias>.reasoning_effort`                                       | string      | 普通请求推理强度（模型库默认 `medium`）                                                                                                                                                                                        |
| `providers.<alias>.tool_reasoning_effort`                                  | string      | 工具调用推理强度                                                                                                                                                                                                               |
| `providers.<alias>.reasoning_effort_options`                               | string[]    | 该模型支持的推理强度可选项，最低档在前                                                                                                                                                                                         |
| `providers.<alias>.reasoning_effort_parameter`                             | string      | 承载推理强度的传输参数：`reasoning_effort`、`thinking_level` 或 `enable_thinking`                                                                                                                                              |
| `providers.<alias>.sampling_fields`                                        | string[]    | 允许传输的采样参数，取值为 `temperature`、`top_p`、`top_k`、`min_p`、`frequency_penalty`、`presence_penalty`。缺省或 `[]` 时全部不传；列入但未配置值时用内置值；列入且配置值时用配置值。设置表单中表现为各字段旁的“传输”勾选框 |
| `providers.<alias>.temperature`                                            | number      | 采样温度，0–2，内置值 0.7。开启推理时由传输适配器执行对应限制                                                                                                                                                                  |
| `providers.<alias>.top_p`                                                  | number      | 核采样，0.01–1，内置值 1                                                                                                                                                                                                       |
| `providers.<alias>.top_k`                                                  | integer     | 候选词数量上限，1–100，无内置值，列入且配置值才发送                                                                                                                                                                            |
| `providers.<alias>.min_p`                                                  | number      | 最小概率阈值，0–1，内置值 0                                                                                                                                                                                                    |
| `providers.<alias>.frequency_penalty`                                      | number      | 频率惩罚，-2–2，内置值 0                                                                                                                                                                                                       |
| `providers.<alias>.presence_penalty`                                       | number      | 存在惩罚，-2–2，内置值 0                                                                                                                                                                                                       |
| `providers.<alias>.max_tokens`                                             | number      | 最大输出 token                                                                                                                                                                                                                 |
| `providers.<alias>.description`                                            | string      | 提供方说明                                                                                                                                                                                                                     |
| `providers.<alias>.multimodal_parsing.enabled`                             | boolean     | 是否启用多模态解析                                                                                                                                                                                                             |
| `providers.<alias>.multimodal_parsing.input_modalities`                    | string[]    | 明确支持的输入：`image`、`document`、`audio`、`video`                                                                                                                                                                          |
| `providers.<alias>.multimodal_generation.support_generation.enabled`       | boolean     | 是否支持多模态生成                                                                                                                                                                                                             |
| `providers.<alias>.multimodal_generation.support_generation.support_scope` | string[]    | 生成范围（如 `["image"]`）                                                                                                                                                                                                     |
| `providers.<alias>.multimodal_generation.support_generation.api_type`      | enum        | 生成启用时必填；原生接口类型以协议 [`MODEL_GENERATION_API_TYPE`](model-protocol/src/model/model-capabilities.js) 为准，参见[原生接口映射](docs/model-generation.md)                                                            |

模型系列默认参数、Prompt Cache 命中优化、`use_responses_api` 策略见：`docs/model-provider-adaptation-cache.md`。

### 3.7 MCP 服务（`mcp_servers.<name>`）

| 键名                             | 类型        | 说明                         |
| -------------------------------- | ----------- | ---------------------------- |
| `mcp_servers.<name>.type`        | enum        | `sse` / `streamableHttp`     |
| `mcp_servers.<name>.description` | string      | 服务描述                     |
| `mcp_servers.<name>.prompt`      | string      | MCP 提示词（注入系统提示块） |
| `mcp_servers.<name>.isActive`    | boolean     | 是否启用                     |
| `mcp_servers.<name>.name`        | string      | 展示名称                     |
| `mcp_servers.<name>.baseUrl`     | string(url) | MCP 接口地址                 |
| `mcp_servers.<name>.headers`     | object      | 请求头（支持 `${VAR_NAME}`） |

全局示例预置两个 MCP 服务：百炼天气服务（`market_cmgjmcp`，默认启用）和 Floo（`mcp_servers.floo`，默认不启用）。Floo 让智能体构建并运行生产级 Web 应用，托管、Postgres、认证、定时任务和存储均可通过 MCP 管理。启用方法：将 `FLOO_KEY` 配置参数（或环境变量）设为你的 Floo API 密钥，并将 `mcp_servers.floo.isActive` 设为 `true`；它通过 Streamable HTTP 连接 `https://api.getfloo.com/mcp`，并携带 `Bearer ${FLOO_KEY}` 请求头。详见 [Floo MCP 文档](https://getfloo.com/docs/guides/mcp)。

### 3.8 超级管理员

| 键名                       | 类型   | 说明             |
| -------------------------- | ------ | ---------------- |
| `super_admin.user_id`      | string | 超级管理员 ID    |
| `super_admin.connect_code` | string | 超级管理员连接码 |

---

## 4）用户配置（`workspace/<userId>/config.json`）

用户配置只能覆盖 `@noobot/agent-config-protocol` 允许的字段；修复时会从用户文档中移除系统所有字段。

| 模块                   | 说明                                                        |
| ---------------------- | ----------------------------------------------------------- |
| `default_provider`     | 用户默认模型                                                |
| `tools`                | 协议允许的用户工具开关/参数；执行与编排限制仍归系统配置所有 |
| `scenarios`            | 默认情景、内置情景模型覆盖及双语自定义定义（见 §3.5）       |
| `plugins`              | 用户级插件开关/默认模式覆盖                                 |
| `providers`            | 用户级模型配置覆盖                                          |
| `services`             | 用户级外部服务定义（见 §4.1）                               |
| `mcp_servers`          | 用户级 MCP 配置覆盖                                         |
| `preferences`          | 用户偏好设置（如 `language`）                               |
| `preferences.language` | string                                                      | 界面/交互语言，如 `zh-CN` / `en-US` |

### 4.1 外部服务（`services.<name>`）

用户级外部服务定义，供 `call_service` 工具使用。

| 键名                                                     | 类型        | 说明                           |
| -------------------------------------------------------- | ----------- | ------------------------------ |
| `services.<name>.enabled`                                | boolean     | 是否启用该服务                 |
| `services.<name>.api_key`                                | string      | 服务 API 密钥（可选）          |
| `services.<name>.handler`                                | string      | 处理器名称                     |
| `services.<name>.prompt`                                 | string      | 服务级提示词（注入系统提示块） |
| `services.<name>.endpoints.<epName>.description`         | string      | 端点描述                       |
| `services.<name>.endpoints.<epName>.prompt`              | string      | 端点级提示词（注入系统提示块） |
| `services.<name>.endpoints.<epName>.url`                 | string(url) | 端点 URL（支持 `${VAR_NAME}`） |
| `services.<name>.endpoints.<epName>.query_string_format` | string      | 查询参数模板                   |
| `services.<name>.endpoints.<epName>.body_format`         | string      | 请求体模板                     |
| `services.<name>.endpoints.<epName>.custom_param_format` | string      | 自定义参数模板                 |

当前仓库默认：

- `weather_service`：通过 `wttr.in` 查询天气

网页搜索由 `do_search_web` 工具提供，不再通过外部服务提供。

### 4.2 插件配置（`plugins.<name>`）

| 键名                     | 类型    | 说明                                 |
| ------------------------ | ------- | ------------------------------------ |
| `plugins.<name>.enabled` | boolean | 用户级插件开关覆盖。                 |
| `plugins.<name>.mode`    | enum    | 用户级默认模式覆盖（`on` / `off`）。 |

---

## 5）占位符解析（`${VAR_NAME}`）

| 来源     | 路径                                    |
| -------- | --------------------------------------- |
| 用户参数 | `workspace/<userId>/config-params.json` |
| 系统参数 | `workspace/config-params.json`          |
| 环境变量 | 进程环境变量                            |

解析按上表顺序使用首个非空值，最后使用系统内置的模型地址默认值。因此，省略或留空 `*_API_ADDRESS` 参数时使用对应默认接口地址；显式配置的地址（包括代理或地域接口）优先。API 密钥没有默认值。原生生成接口使用独立地址参数，避免混用不同接口的 URL 前缀。

内置参数元数据、默认地址和中英文说明统一维护在 `agent-config-protocol/src/normalization/builtin-config-params.json`；默认地址只在读取时解析，不复制到参数值中。自定义参数说明仍保存在 `config-params.json`。

服务运行期间，请通过设置页面修改系统参数。保存成功表示已写入磁盘，运行时可以安全切换后，该版本才会生效。若有更新版本已保存，请重新加载再编辑。生效状态只跟踪当前服务进程中最新保存的版本。如需直接修改 `workspace/config-params.json`，请先停服，修改后再启动。

桌面引导录入页分为“系统内置参数”和“自定义参数”两个标签页。系统内置参数进一步分为按供应商筛选的模型参数与其他内置参数。默认模型对应的 API 密钥为空时，自动打开系统标签页并选中该模型供应商。参数说明随界面语言显示中文或英文；空地址输入框通过占位提示展示默认地址。

示例：

```json
{ "api_key": "${MODEL_API_KEY}" }
```

---

## 6）自动修复

`@noobot/agent-config-protocol` 是全局配置、默认用户配置和用户配置的唯一修复契约。

- 服务启动时修复三个作用域；桌面端启动时先修复打包及运行配置再使用。
- 缺少的默认节点按协议结构、全局配置 `baseValues` 和模型库生成；用户配置从空文档经同一修复生成。
- 合法用户值保持不变；非法值在存在协议默认值时重置为默认值，非法可选值直接移除。
- 不支持的节点以及用户文档中的系统所有节点会被移除。
- 配置修复保留已有 provider 别名，按 provider 协议校验字段。模型库升级会移除已淘汰的内置别名，并保留自定义 provider。指向已移除别名的配置保留原值，由配置诊断报告引用缺失。
- JSON 无效时，原文件先移动为 `.invalid-<timestamp>.json` 备份，再写入修复后的文档。
- 协议迁移和修复共用同一条流水线；运行时消费者不维护另一套配置结构。

手动修改服务端配置后执行 `./start.sh` 重启，使启动修复和有效配置生效。

模型库中的两个推理字段默认值均为 `medium`；模型不支持 `medium` 时使用该模型可选项中的第一项。运行时请求缺少对应字段时优先使用 `low`，不支持 `low` 时使用第一项。模型适配层会把统一配置转换为提供方所需的请求参数。
