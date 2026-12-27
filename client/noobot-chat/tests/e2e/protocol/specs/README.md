# Scenario Implementation Index / 场景落地索引

[English](#english) | [中文](#中文)

## English

Scenario IDs and acceptance conditions are defined by the executable `*.spec.js` files,
the protocol packages, and `../helpers/model-observation-policy.js`. File number prefixes
are navigation aids; the PBE IDs in test titles identify scenarios. See the [running guide](../README.md).

- `002`-`008`: connection, send, attachments, stop, snapshots, and repeated continuation.
- `009`-`012`: merged into the single-Session resend chain in PBE-029.
- `013`-`015`: reconnect, concurrent reconnect, and multi-page consistency.
- `016`-`017`: Harness completion, Hook interruption, and Model Context.
- `021`-`032`: Session recovery/conflicts, stop idempotency, offline recovery, negative protocol,
  plugin/runtime identity, and Workflow lifecycle.
- `033`-`036`: full Harness injections, main-Agent summary checkpoints, periodic task checks, tools,
  live thinking, and interaction closure.
- `044`: two stop/continue cycles during an eight-step tool chain, including snapshot restoration.
- `045`: parallel tool calls stopped mid-batch, with complete call/result pairing after restoration.
- `046`: real-time user, assistant, Workflow card, DSL collapse, and stop-state consistency across
  two browser contexts.
- `047`: connector creation, Session selection ordering, database query, model context, and persistence.
- `048`: animated GLB import, model tool call, authoritative Session artifact, and desktop/mobile rendering.
- `049`: stopped-turn deletion followed by a new send on the same page.
- `050`: first-turn stop plus FIFO user-interjection injection, persistence, and refresh recovery.
- `051`: MCP child-Session user interaction authority (PBE-051).
- `052`: canonical send, lock failure, stop, and delete reproduction (PBE-052).
- `053`: execution reports (PBE-053/054) and model usage persistence after reload (PBE-057).
- `054`: recoverable tool errors reach the durable journal (PBE-055).
- `055`: refresh, reconnect, and click navigation land precisely on the URL `turn` or the latest turn (PBE-056).
- `056`: mixed-session performance with character and Harness, twenty measured turns and two stop/continue cycles (PBE-058). The workload is defined in `scripts/mock-model-service/performance-contract.mjs`; see [storage performance criteria](../../../../../../docs/session-storage-architecture.md#5-性能与容量不变量).
- `058`: background task handoff, completion, once-per-turn review, overdue reminders, reconnect and termination (PBE-062). Run with Node.js in the managed shell. The full/all suite applies `fixtures/task-runtime-profile.js` to the isolated workspace.
- `059`: pending user interaction survives Session switching and another Session completing, both before and after background arrival (PBE-063, core).

PBE-018, PBE-019, and PBE-020 are strict subsets of PBE-033, PBE-032, and PBE-028. PBE-047 covers
connector creation, persisted-Session selection write ordering, database access, model context, and
persistence. It blocks the selection write and asserts that a concurrent send cannot overtake the
Session authority update. PBE-099 was removed as duplicate coverage. All current scenarios are
implemented; permanent skips and placeholder scenarios without business assertions are forbidden.

### PBE-033: Low-turn complete Harness flow

Enable planning and acceptance and configure guidance analysis through the Harness UI. Use the
formal `update:pluginModelConfig` boundary to lower E2E-only thresholds, then execute a five-step
dependent tool chain with explicit plan refinement and task acceptance. Assert planning, guidance,
summary, revision/refinement, phase acceptance, semantic validation, and review facts; capability
relays, checkpoint identities, cache prefixes, and all tool results must close.

### PBE-034: Low-turn main-Agent phase summary

Without Harness, set `preferences.summaryPolicy.phaseSummaryLoopTurns=2` through the Composer and
run a three-step dependent chain. Assert the main flow runs the phase summary as an independent
streaming request without bound tools, injects one `noobot.phase_summary_result`, commits the
checkpoint, preserves tool call/result pairs, removes summarized UIDs from later provider input,
and performs exactly three `execute_script` calls.

### PBE-035: Periodic task check

Lower `taskCheckLoopTurns` and `phaseSummaryLoopTurns` through the formal Composer boundary, run a
five-step chain, then send a dependent follow-up. Assert one marker per requirement, no marker leak,
`NOOBOT_TASK_CHECK/1` input, receipt-only output, latest check evidence retained before checkpoint,
and the result visible in both thinking details and later model history.

### PBE-036: Tools, live thinking, and interaction closure

Enable real Harness guidance analysis and execute the declared safe tool set in order. Continuously
sample the live thinking UI and complete the interaction card. Assert the authoritative tool set is
exact, every `toolCallId` closes with arguments and a successful result, live content changes over
time, all seven call/result pairs remain expandable in details, and tool/interaction results reach
the final answer.

### PBE-063: Session-scoped pending interaction recovery

Run both arrival orders in the same browser: receive A's interaction before switching to B, and
switch to B before receiving A's interaction. A real short-lived script precedes the background
request; the test asserts that the request has not arrived when B becomes active. Complete a real
model turn in B while A is pending. B must never show A's form. Switch back to A twice, submit the
restored form once, and assert the original request/turn identity, paired successful tool result,
submitted value in the final answer, and no replay after switching or reloading. All Sessions are
created through the UI and registered for suite cleanup; model and summary audits remain mandatory.

## 中文

场景编号和验收条件以可执行 `*.spec.js`、协议包及 `../helpers/model-observation-policy.js` 为准。
文件名前缀用于导航，场景身份以测试标题中的 PBE 编号为准。运行方法见[上级说明](../README.md)。

- `002`～`008`：连接、发送、附件、停止、快照和连续继续；PBE-001、004、005 分别合并到 PBE-002、006、007。
- `009`～`012`：已合并到 PBE-029 的单 Session resend 链路，覆盖保留、移除和新增附件。
- `013`～`015`：刷新 reconnect、并发 reconnect 和双页面状态一致性；PBE-061 验证首轮完成后重连失败一次，同页恢复发送。
- `016`～`017`：Harness 自然完成、Hook 中断和 Model Context。
- `021`～`026`：Session 恢复、版本冲突、停止幂等、断网和非法协议拒绝。
- `027`～`032`：插件协议、Session 协议、本地 Session 刷新和 Workflow 生命周期。
- `033`～`036`：Harness 全流程注入、主 Agent 独立流式阶段小结 checkpoint、周期 `task_check` 切片，以及安全工具/实时思考/交互模型输入闭环。
- `044`：自然完成后执行工具链，两次在工具结果后停止并继续，最终自然完成；逐份审计停止快照的序列化结构及 Continue 后真实模型输入的恢复投影。
- `045`：同一 assistant 响应并行发起四个工具，部分完成后停止；审计整批调用结果配对、停止快照及 Continue 模型输入恢复。
- `046`：双浏览器用户消息、assistant 消息、Workflow 卡片、DSL 折叠和停止状态实时一致。
- `047`：连接器创建、Session 选择写入顺序、数据库查询、模型上下文和持久化。
- `048`：动画 GLB 导入、模型工具调用、权威 Session 产物及桌面/移动端渲染。
- `049`：停止 Turn 删除后同页重新发送。
- `050`：首轮停止及用户插话 FIFO 注入、持久化与刷新恢复。
- `051`：MCP 子 Session 的 `user_interaction` authority 闭环。
- `052`：发送、锁失败、停止并删除的 canonical 复现。
- `053`：执行报告使用权威 `dialogProcessId`（PBE-053、PBE-054），以及模型用量持久化和刷新恢复（PBE-057）。
- `054`：可恢复工具错误的 tool_result 进入 durable journal（PBE-055）。
- `055`：刷新、重连与点击导航按 URL `turn`、最新轮次精确落位（PBE-056）。
- `056`：启用角色与 Harness 的混合会话性能测试，二十个测量轮次及两次停止继续（PBE-058）。负载以 `scripts/mock-model-service/performance-contract.mjs` 为准，见[存储性能约束](../../../../../../docs/session-storage-architecture.md#5-性能与容量不变量)。
- `058`：后台任务接管、自然完成、每轮一次结束提醒、跨轮超时、刷新恢复与终止（PBE-062）。受管脚本需能运行 Node.js。full/all 套件将 `fixtures/task-runtime-profile.js` 应用于隔离工作区。
- `059`：待交互请求跨 Session 切换恢复，覆盖切换前收到、后台收到及另一 Session 完成后的队列隔离（PBE-063，core）。
- PBE-018、PBE-019、PBE-020 已分别合并到 PBE-033、PBE-032、PBE-028；PBE-099 的重复组合审计已删除。
- 当前场景均已落地；禁止提交永久 `skip` 或无业务断言的占位场景。

### PBE-033：Harness 低轮次完整流程

步骤：从 Harness UI 启用 planning 和 acceptance，并设置 guidance analysis 强度；测试通过正式 `update:pluginModelConfig` 参数边界降低 summary、plan update 和 phase acceptance 阈值，驱动五步依赖计算链，并显式请求 plan refinement 和 task acceptance。

断言：planning、guidance analysis、summary、plan revision/refinement、phase acceptance、semantic validation 和 review 都形成运行事实；每个辅助模型 purpose 都有 provider 观测和 capability trace，每个模型输出及其 follow-up 都以规范 `separate_model_relay:*` 进入后续主模型 provider 输入；阈值来源、summary checkpoint、缓存前缀与七次工具结果闭合。

### PBE-034：主 Agent 低轮次阶段小结

步骤：不选择 Harness，通过核心 Composer 设置 `preferences.summaryPolicy.phaseSummaryLoopTurns=2`，发送不包含小结指令的三步依赖工具链。前两个业务工具完成后由主流程阈值触发独立小结调用，小结后继续完成第三步。

断言：主流程阈值不从插件配置读取；`phase_summary_required`、`summary_checkpoint_committed` 和 `turn.completed` 依次发生；`phase_summary` 调用为流式、无绑定工具、独立请求，并注入一条 `noobot.phase_summary_result`；唯一 checkpoint receipt 的 UID 与 turn journal 中 `summarized=true` 消息完全对应，tool-call/result 不拆对；每个 receipt 提交后的主 Agent provider 输入不再含该 receipt 已小结 UID；全程严格产生三次 `execute_script`，不出现 `task_summary` 调用。

### PBE-035 周期任务检查

步骤：Composer 界面不显示任何主流程阈值控件；测试通过 Composer 正式 `update:summaryPolicy` 事件把 `taskCheckLoopTurns` 和 `phaseSummaryLoopTurns` 降低，仅用于缩短真实浏览器运行时间。执行五步顺序工具链，随后发送一条依赖上一轮结果的普通消息。

步骤：用户任务明确要求模型在收到周期提示时调用 `task_check`，使真实模型 E2E 确定覆盖工具分支；这不改变生产系统提示的“按需调用”语义。

断言：每次主模型输入的 `Current execution context` 小于 256 字符且不含 Session 路由身份、Session tree 或执行器安全字段；`task_check_required` 每次只对应一个模型输入 marker，下一轮不残留；`task_check` 输入严格遵循 `NOOBOT_TASK_CHECK/1`，结果只含协议回执且不保存附件；最后一次 checkpoint 前的最新检查 call/result 保持 `summarized!=true`，思考面板展示本轮最新检查摘要，下一轮主模型的 history 仍能看到该工具结果。

### PBE-036 全工具、文件 mutation 与实时思考交互闭环

步骤：启用 Harness 的真实 guidance analysis，但关闭 planning/acceptance，按固定顺序调用本场景声明的安全业务工具集合 `write_file/read_file/search/patch_file/execute_script/list_skills/user_interaction`。其中 `write_file` 创建文件，`patch_file(dryRun=false)` 对同一文件执行真实更新。浏览器在交互卡片填写固定验证码，并持续采样实时思考面板，而不是仅在完成后读取最终 DOM。模型/provider 若不输出工具调用前文本，不伪造主模型思考内容；分析区域由真实 Harness capability 事件驱动。

断言：权威 execution-events 中实际工具集合与声明集合严格相等，每个 `toolCallId` 的调用、参数、成功返回一一配对；`write_file` 和 `patch_file` 的 canonical file mutation result 分别产生 create/update artifact，更新聚合 revision、diffCount 和增删行均闭合；完成后浏览器展示独立的“文件写入”和“文件更新” tab，写入项可预览其写入快照内容，更新项可打开左右分栏 diff 并展示 `-`/`+` 行；刷新后两个 tab 和预览数据仍可读取。实时面板至少出现两种不同内容签名，模型分析与执行记录都有内容；实时面板最近 10 条执行日志窗口内的调用/返回均可展开，思考详情则展示并可展开完整 7 对工具历史；思考内容标签有真实内容；交互标题、字段、提交值及工具返回闭合，读文件、搜索和脚本的实际结果进入最终回答。

### PBE-063：待交互请求的会话隔离与切换恢复

步骤：同一浏览器分别执行“A 已收到交互再切到 B”和“先切到 B，再后台收到 A 的交互”。后台到达分支先运行短暂的真实脚本，并断言 B 激活时请求尚未到达；A 待交互期间让 B 的真实模型轮次自然完成，再两次切回 A 并提交原交互。

断言：B 始终不展示 A 的表单；B 完成不会清空 A 的待交互请求；切回 A 恢复正确标题和字段，响应保留原 request/turn 身份且仅提交一次；工具调用与成功返回配对，提交值进入最终回答；完成后再次切换、刷新均不重放。全部 Session 通过 UI 创建并登记统一清理，保留真实模型调用及摘要持久化审计。
