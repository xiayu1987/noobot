# noobot-plugin-workflow

基于 Noobot 插件协议和 Agent hook 的 Workflow 插件：

1. 监听 `bot.before_agent_dispatch` hook（固定协议点，不暴露配置）
2. 通过模型调用把“自然语言工作流语义”转换为文本协议（DSL，非 JSON）
3. 插件侧完成文本协议解析，生成语义对象
4. 调用 `workflow` lib facade 以 `workflowRunId` 作为实例 id 启动/推进实例，运行结束（完成、触顶或失败）即释放
5. 每个节点子会话结束后 emit hook `workflow.node_agent_execute`，由订阅方裁决推进动作
6. workflow 侧仅管理实例流转，不负责节点 agent 编排

> `workflow.node_agent_execute` 结果协议：订阅方返回 `undefined` 表示弃权，否则必须返回 `{ action: { type } }`，`type` 取自 workflow 包的 `WORKFLOW_ACTION_TYPE`（`submit`/`audit`/`back`/`stop`），非法抛 `WORKFLOW_NODE_ACTION_INVALID`；多个订阅方同时给出动作抛 `WORKFLOW_NODE_ACTION_CONFLICT`；全部弃权时推进默认动作 `submit`；订阅方失败按 `FAIL_FLOW` 中止节点。
> 动作节点建议始终提供 `task` 字段，插件会把该字段原样作为子模型任务指令（不附加“工作流”描述）；DSL 只识别 `task` 与 `stateType`，不接受别名。

## DSL 协议（v1）

```text
WORKFLOW_DSL/1
NODE id=start type=state stateType=start name="开始"
NODE id=audit type=action name="审批" task="审核订单并给出审批结论"
NODE id=end type=state stateType=end name="结束"
EDGE from=start to=audit name="开始到审批"
EDGE from=audit to=end name="审批到结束"
END
```

`EDGE` 不支持条件属性，出现 `when`/`condition` 时解析直接报错。

## 消息 payload

插件消息落盘在 `message.pluginMeta`，只含 `source`/`kind`/`phase`/`payload`。`payload` 由 `src/core/orchestration-payload.js` 构建，enrichment 补入 `nodeSessions`：

```json
{
  "workflowRunId": "run-1",
  "runMeta": { "sessionId": "s1", "dialogProcessId": "d1" },
  "semantic": { "nodes": [], "flowtos": [] },
  "nodeSessions": [],
  "interaction": { "semanticTextPreview": "..." }
}
```

- 写入前经 `@noobot/plugin-protocol/plugin-message-payload` 的 `requirePluginMessagePayload` 校验：纯 JSON、禁止任何信封字段、体积上限 `LENGTH_THRESHOLDS.pluginMessage.payloadBytes`（256 KiB），违反即拒绝，不截断。
- 语义传输信封只放在消息级 `message.transferEnvelopes`，节点信封与最终附件信封经协议 `mergeTransferEnvelopes` 合并。
- 主系统摘要原样透传 `payload`，不感知其形状。

## 配置契约

`src/core/options.js` 是配置字段、类型与校验规则的唯一事实源。数值字段未配置时取默认值（时间与轮数默认值在调用时读取运行时参数 `TIME_THRESHOLDS.workflow` / `TURN_THRESHOLDS.workflow`）；已配置但非整数或低于下限时直接抛 `TypeError`，不回退默认值。面向用户的常用 JSON 配置如下：

- `enabled: boolean`（默认 `true`）
- `mode: "on" | "off"`（默认 `off`）
- `semanticPrompt: string`（可覆盖默认 DSL 提示词）
- `semanticModel: string`（语义模型名）
- `maxAutoTransitions: integer >= 1`（默认 `50`）
- `parallelNodeExecution: boolean`（默认 `false`，开启后同一批 pending 节点并发派发 agent）
- `maxParallelNodeAgents: integer >= 1`（默认 `10`，并发上限）
- `priority: integer >= 0`（默认 `10`）
- 编排与清理 Hook 超时（`timeoutMs`）由管理端运行参数统一设置，不属于插件选项。
- `mode` 只接受 `"on"` / `"off"`，其他值抛 `TypeError`
- `denyToolNames: string[]`（可选；插件侧声明应禁用的工具名列表，默认为空）

宿主可通过 JavaScript API 注入执行、模型调用、消息解析、落盘、节点状态仓库和扩展挂载函数；这些端口由 `resolveWorkflowAgentHostCapabilities()` 校验，不属于用户 JSON 配置。未知配置不会成为运行时行为。

### 管理员运行参数

节点 Agent 超时、Hook 超时、规划工具说明及语义预览长度由运行参数片段 `manifest/runtime-params/execution.json` 注册，只能在管理员的**运行参数**面板修改，服务重启后生效。独立调用 `buildWorkflowOrchestrationPayload` 时须显式提供 `semanticPreviewChars`。

升级前备份旧配置。在仓库根目录运行以下命令预检；使用与服务相同的 `--startup-context`（如有），并对工作区外的运行配置重复传入 `--config`：

```sh
NOOBOT_GLOBAL_CONFIG_PATH="$GLOBAL_CONFIG" node scripts/migrate-plugin-runtime-params.mjs --service-dir ./service
```

若发现分作用域设置或新旧覆盖键同时存在，先由管理员确认要保留的全局值、清理冲突来源，再重跑预检。通过后停止所有配置写入者，再加 `--write` 执行原子迁移，原审计历史不变。运行期不识别旧覆盖键；旧调用方也必须停止发送同名插件选项。

旧的 `workflowResultTextChars` 覆盖未影响节点结果。若预检报出该项，请在旧版本中明确恢复其默认值再升级。最终消息继续通过节点会话及传输附件引用结果，不另外生成节点文本副本。

## 会话接管与落盘（workflow session）

- 插件会在当轮追加一条 `pluginMessage=true` 的消息，`pluginMeta` 使用上文的消息 payload 契约，包含语义模型输出与节点会话索引。
- 语义模型输出是 DSL 解析的唯一输入；空输出或非法 DSL 进入 workflow 失败流程，不用用户原文替代模型结果。
- 规划消息通过宿主公开消息事件端口提交到所属会话；插件不维护独立的 `planning.json` 或 planning 目录。
- 每个工作流节点 agent 子会话由 agent 统一入口执行（插件只传策略），并落盘到：
  - `runtime/plugin-data/workflow/session/<sessionId>/<nodeDialogProcessId>/session.json`
  - `runtime/plugin-data/workflow/session/<sessionId>/<nodeDialogProcessId>/session-summary.json`
  - `runtime/plugin-data/workflow/session/<sessionId>/<nodeDialogProcessId>/task.json`
  - `runtime/plugin-data/workflow/session/<sessionId>/<nodeDialogProcessId>/execution.json`
  - `runtime/plugin-data/workflow/session/<sessionId>/<nodeDialogProcessId>/execution.jsonl`
  - `runtime/plugin-data/workflow/session/<sessionId>/<nodeDialogProcessId>/meta.json`
  - `runtime/plugin-data/workflow/session/<sessionId>/<nodeDialogProcessId>/events.jsonl`（节点事件流）
- 节点子会话采用 detached 执行与 scoped 落盘，不写入 `runtime/session` 主树；文件结构与主流程 session 落盘保持同构，路径由插件提供。
- 插件只声明 `session` scope 的相对目录与允许根，具体文件布局和读写由宿主会话端口管理；会话删除时按明确的会话 ID 清理该 scope，不从规划文件推断子会话。
- 节点子会话会自动禁用 `workflow` 插件（`mode=off`）避免递归触发。

## Tool policy

Workflow 通过插件宿主的 `policy.patch({ denyToolNames })` 声明节点执行期间禁用的工具。插件自身不预置默认禁用项，仅对配置中显式声明的 `denyToolNames` 做去重归一后声明；未配置时不下发工具策略。

`policy.patch` 是插件与 Agent 之间的唯一工具策略端口；插件不直接修改 Agent 内部配置。

## 开启方式

```json
{
  "toolPolicy": {
    "denyToolNames": ["execute_script"]
  },
  "plugins": {
    "workflow": {
      "enabled": true,
      "mode": "on",
      "semanticModel": "<configured-model-alias>",
      "maxAutoTransitions": 10,
      "priority": 10,
      "timeoutMs": 18000000
    }
  },
  "selectedPlugins": ["workflow"]
}
```
