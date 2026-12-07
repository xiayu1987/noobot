# Noobot Browser Protocol E2E / Noobot 浏览器协议 E2E

[English](#english) | [中文](#中文)

## English

This directory is the single implementation entry point for Noobot browser protocol E2E tests.
Acceptance conditions live in the executable [specs](./specs/README.md), protocol packages,
and `helpers/model-observation-policy.js`. Run the commands below from the repository root.

For packaged native Windows execution using the current configuration's default model, see the
[native Windows runner](../../../../../scripts/e2e-native-windows/README.md).

Directory responsibilities:

- `fixtures/`: browser, authentication, Session, protocol capture, and evidence lifecycles.
- `helpers/`: browser actions and protocol-domain assertions; helpers do not create business facts.
- `specs/`: deduplicated PBE browser scenarios, including Manifest V2 activation, runtime-event
  identity, Workflow stop/continue, same-page resend after stop, low-turn Harness flows, main-flow
  summary checkpoints, tools, live thinking, interaction, connectors, and character animation.
- `playwright.protocol.config.js`: the only Playwright configuration for protocol tests.

Required environment:

```bash
export NOOBOT_E2E_USER_ID='...'
export NOOBOT_E2E_CONNECT_CODE='...'
export NOOBOT_E2E_BASE_URL='http://127.0.0.1:10060'
export NOOBOT_E2E_MODEL_ALIAS='<configured-default-model-alias>'
export NOOBOT_WORKSPACE_ROOT='/absolute/path/to/noobot/workspace'
export NOOBOT_RUNTIME_EVENT_PLUGIN_RUN_CONFIG_DEBUG='true'
export NOOBOT_RUNTIME_EVENT_MODEL_CONTEXT_TRACE_DEBUG='true'
```

`NOOBOT_WORKSPACE_ROOT` is the single workspace-root fact shared by the services under test and
the E2E audit (sessions, snapshots, runtime-events). It must be an absolute path. `NOOBOT_RUNTIME_EVENT_MODEL_CONTEXT_TRACE_DEBUG` must be enabled on the service under
test: `model_context_trace` is off by default and the model invocation audit requires it. Using different roots for the proxy and the audit process makes the configuration
invalid because the evidence chain cannot close.

Services must be started outside the tests. Tests do not use a mock backend or create business
facts through files or internal APIs. Protocol scenarios run serially with one worker. Concurrency
required by PBE-014, PBE-015, PBE-023, PBE-024, and PBE-045 is created inside each scenario.

```bash
npm exec -w client/noobot-chat -- playwright install chromium
npm run -w client/noobot-chat test:e2e:protocol:smoke
npm run -w client/noobot-chat test:e2e:protocol:core
npm run -w client/noobot-chat test:e2e:protocol:full
```

Evidence is written to `test-results/protocol/`. Credentials must never enter logs, traces,
screenshots, or reports.

PBE-047 requires an isolated MySQL fixture with synthetic `users` rows. Supply all five
connection fields explicitly: `NOOBOT_E2E_MYSQL_HOST`, `NOOBOT_E2E_MYSQL_PORT`,
`NOOBOT_E2E_MYSQL_USER`, `NOOBOT_E2E_MYSQL_PASSWORD`, and `NOOBOT_E2E_MYSQL_DATABASE`.
Use a dedicated account with only `SELECT` on the fixture database. The database may run
in WSL Docker while the client and backend run natively on Windows; verify the configured
endpoint from Windows before starting the scenario. The test does not assume port 3306
or a root account and does not provision or modify database data.

### Model invocation observation

All production provider requests are executed and observed only at
`model-runtime/src/executor/model-request-executor.js` through this authority:

```text
event = model_context_trace
data.stage = llm_invoke_messages
data.authority = model_invoke_port
data.protocolVersion = 2
```

Intermediate assembly and hook stages use non-authoritative stage protocol v1. They retain
message counts, dimensions, and the ordered sequence hash. Per-message evidence and previews are
recorded by the authoritative provider attempt, not copied into every preceding stage.

Business branches must not emit duplicate observation events. Every provider call owns one
`invocationId`; derived tool-bound instances share `modelInstanceId` and increment
`invocationSequence`. `helpers/model-observation-policy.js` owns each PBE's model-call expectation
(`required`, `forbidden`, or `optional`) and independent summary persistence expectation.
PBE-054 allows an optional call before cancellation but requires summary persistence;
PBE-026 and PBE-030 forbid both. All other cases require both.
The shared fixture audits the complete root execution-event tree and writes:

- `protocol-evidence/model-invocations.jsonl`
- `protocol-evidence/model-observation-audit.json`
- `protocol-evidence/session-summary-artifact-audit.json`

Before inspecting summary artifacts, the fixture reads the canonical Session detail endpoint,
which materializes the revision-checked display projection from persisted Session facts.
The fixture also validates lightweight Session summaries, detail references, hashes, timeline
counts, orphan detail files, and the `sessions.json` availability contract. A missing required
invocation, a forbidden invocation, an unregistered/duplicate PBE, or an obsolete policy entry is
a hard failure.

### Scenario maintenance

The current scenario set is defined by `specs/*.spec.js` and checked against the observation
policy when Playwright loads its configuration. Every spec must import `test` and `expect`
from `fixtures/noobot.fixture.js`. Permanent `test.skip` entries and placeholder scenarios
without business assertions are forbidden. PBE-058 uses the versioned mixed-session workload;
see the [performance guide](../../../../../docs/session-storage-architecture.md#5-性能与容量不变量) for the architecture-level performance criteria.

## 中文

本目录是 Noobot 浏览器协议闭环测试的唯一实现入口。验收条件以可执行的
[spec](./specs/README.md)、协议包和 `helpers/model-observation-policy.js` 为准。
以下命令均从仓库根目录执行。

使用当前配置的默认模型运行打包版原生 Windows 非性能测试，见
[原生 Windows 启动脚本](../../../../../scripts/e2e-native-windows/README.md)。

目录职责：

- `fixtures/`：浏览器、认证、Session、协议捕获及证据输出生命周期。
- `helpers/`：浏览器操作和各协议域断言，不产生业务状态。
- `specs/`：去重后的 PBE 浏览器业务场景，包括 Manifest V2 插件激活、runtime-events 身份闭环、Workflow 停止继续、停止后同页编辑重发、Harness 低轮次工作流、主流程小结 checkpoint，以及工具、交互、连接器和角色动画闭环。
- `playwright.protocol.config.js`：协议测试唯一 Playwright 配置。

运行前必须提供：

```bash
export NOOBOT_E2E_USER_ID='...'
export NOOBOT_E2E_CONNECT_CODE='...'
export NOOBOT_E2E_BASE_URL='http://127.0.0.1:10060'
export NOOBOT_E2E_MODEL_ALIAS='<configured-default-model-alias>'
export NOOBOT_WORKSPACE_ROOT='/absolute/path/to/noobot/workspace'
export NOOBOT_RUNTIME_EVENT_PLUGIN_RUN_CONFIG_DEBUG='true'
export NOOBOT_RUNTIME_EVENT_MODEL_CONTEXT_TRACE_DEBUG='true'
```

`NOOBOT_WORKSPACE_ROOT` 是唯一的工作区根目录，被测服务和 E2E 审计（Session、快照、runtime-events）
共用它，必须是绝对路径。禁止让代理和 E2E 审计使用不同的 workspace 根目录，
否则 runtime-events 数据链不闭合，测试配置应视为无效。
被测服务必须打开 `NOOBOT_RUNTIME_EVENT_MODEL_CONTEXT_TRACE_DEBUG`：`model_context_trace` 默认不落盘，而模型调用审计依赖它。

服务应由测试外部启动。测试不使用模拟后端，也不通过文件系统或内部接口创建业务事实。
协议场景固定使用单 worker 串行执行；PBE-014、PBE-015、PBE-023 和 PBE-024 在场景内部
构造协议要求的并发，PBE-045 在单 Turn 内构造并行工具停止。禁止用场景间并行给共享用户连接和真实模型调用引入非业务资源竞争。

```bash
npm exec -w client/noobot-chat -- playwright install chromium
npm run -w client/noobot-chat test:e2e:protocol:smoke
npm run -w client/noobot-chat test:e2e:protocol:core
npm run -w client/noobot-chat test:e2e:protocol:full
```

证据默认写入仓库根目录的 `test-results/protocol/`。凭证禁止进入日志、trace、截图或报告。

PBE-047 需要独立 MySQL 测试库及合成的 `users` 表数据。必须显式提供五个连接字段：
`NOOBOT_E2E_MYSQL_HOST`、`NOOBOT_E2E_MYSQL_PORT`、`NOOBOT_E2E_MYSQL_USER`、
`NOOBOT_E2E_MYSQL_PASSWORD`、`NOOBOT_E2E_MYSQL_DATABASE`。专用账号仅授予该测试库的
`SELECT` 权限。数据库可以运行在 WSL Docker，客户端和后端仍在原生 Windows 运行；
开始用例前应从 Windows 验证配置端点可达。测试不假定 3306 端口或 root 账号，
也不负责创建、修改数据库数据。

## 模型调用观测协议

所有生产 provider 请求必须由 `model-runtime/src/executor/model-request-executor.js` 执行，
并在真实 Provider Attempt 边界统一观测。唯一权威事件为：

```text
event = model_context_trace
data.stage = llm_invoke_messages
data.authority = model_invoke_port
data.protocolVersion = 2
```

上下文组装和 Hook 的中间阶段使用非权威的阶段协议 v1，只保留消息数量、维度及有序序列哈希。
逐条消息证据和预览由实际 Provider Attempt 记录，不在每个前置阶段重复写入。

主 Agent、瞬态重试、最终 streaming、tool binding、capability、memory、MCP、协作和数据处理
不得在各自业务分支重复发出该事件。每次实际 provider 调用生成唯一 `invocationId`；同一模型
实例及其 `bindTools()` 派生实例共享 `modelInstanceId`，并按 `invocationSequence` 单调递增。
E2E 只读取 `authority=model_invoke_port` 的记录，并校验消息数量、角色、dialog 分组、
messageId 缺失数、hash、preview 与 truncated 闭合。源码边界由
`agent/__tests__/architecture/model-invocation-observation-boundary.test.js` 强制守卫。

模型观测不是某几条业务用例的局部断言。所有 PBE 用例的调用期望由
`helpers/model-observation-policy.js` 唯一定义为 `required`、`forbidden` 或 `optional`，
并独立声明摘要持久化要求。PBE-054 允许取消前没有模型调用，但必须保存摘要；
PBE-026、PBE-030 禁止调用和摘要持久化，其余场景两者都必须存在。
Playwright 配置加载时校验策略表与全部 spec 的 PBE 编号一一闭合。统一 `noobot` fixture 在每条
用例结束后读取根 Session 的完整 execution-event tree，审计所有权威模型调用，并输出：

- `protocol-evidence/model-invocations.jsonl`：本用例全部权威 provider 调用记录。
- `protocol-evidence/model-observation-audit.json`：调用期望、计数、模型实例、Session、purpose、domain、
  前缀稳定性及主链路/非主链路 system 消息完整性汇总。
- `protocol-evidence/session-summary-artifact-audit.json`：根及子 Session 的轻量 summary、详情引用、哈希、计数和孤儿文件审计。

统一 fixture 在检查摘要产物前先读取正式 Session 详情接口，由该接口从持久化事实生成版本校验后的展示投影。
随后审计 Session summary 持久化协议：`session-summary.json`
不得内嵌 `toolTimeline` 或 `activityTimeline`；每个 `thinkingDetailRef` 必须唯一、限制在
`session-summary-details/` 内，并与详情文件的展示消息身份、SHA-256 和 timeline 计数一致；目录中
不得存在未被主 summary 引用的详情 JSON。该审计与模型调用审计独立收尾，任一失败都会使场景失败，
同时保留各自的证据文件。
同一审计还验证 `sessions.json` 的唯一列表协议：正常 Session 必须为 `availability: available`；
不可用 Session 必须为零消息投影并包含结构化失败原因；未 provision 的 Session 不得留下列表索引。
对 PBE-026、PBE-030 这类明确禁止模型调用且不 provision 的场景，收尾审计反向要求不能产生
任何 Session summary artifact，确保非法协议或纯本地 Session 不污染持久化事实。

业务 spec 只保留主 Agent、Workflow 子 Session 或专用模型的领域身份断言，不得重复实现通用
消息闭合规则。`required` 无调用、`forbidden` 有调用、未登记 PBE、重复 PBE 或废弃策略项均直接失败。
统一观测只约束最终 provider `invoke(messages)` 的消息协议。主 Agent 仍由 system、历史窗口、
小结与增量 Context 生产消息；capability、工具、MCP、memory 等专用模型仍由各自领域生产者组装
消息，E2E 不把这些专用调用错误套用成主 Agent 的 Context 策略。

## 场景维护

当前场景集合由 `specs/*.spec.js` 定义，Playwright 加载配置时校验它与观测策略表一致。
新增用例必须从 `fixtures/noobot.fixture.js` 导入 `test` 和 `expect`，共用同一捕获和审计链。
禁止提交永久 `test.skip` 或无业务断言的占位测试。PBE-058 使用版本化混合会话负载；
性能约束见[存储架构](../../../../../docs/session-storage-architecture.md#5-性能与容量不变量)。
