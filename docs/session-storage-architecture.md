# 会话存储架构

本文说明**目标架构、当前实现、权威数据与升级协议**，不是研发记录、运行手册或部署报告。字段、格式及错误语义以 [Session 协议](../session-protocol/README.md) 和源码为准；“已实现”指代码存在，不表示生产部署或容量验收已完成。

## 1. 规划：三个目标与取舍

| 目标                                     | 前台工作范围                                                                              | 不作的承诺                                                                                    |
| ---------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| 同一轮越来越长，下一次固定大小操作不变贵 | 流式写只处理新增内容和本次状态变化；轮可以跨多个有界分区；读按块、按页、按窗口            | 不要求完整导出或整条替换与增量等价；无限模型上下文无法保持固定成本                            |
| 当前轮不随历史轮数增加而变慢             | 当前轮按已知作用域和归属定位；展示、模型上下文各自受扫描量、字节、候选数或 token 预算约束 | 全历史随机身份查找、首次唯一身份占用和冷查询不是零成本；不得把它们伪装成每个 chunk 的必要步骤 |
| 存储不失控                               | 保留规则、局部回收、各类积压与容量准入组成闭环；空间不足时停非必要写入、背压或拒绝新轮    | 不靠自动抹除正式历史来维持空间；要求无限保留时只能扩容、受控归档或拒绝新增                    |

从改造前保留**按轮归属、增量追加、已发布字节边界**三个原则；不恢复旧格式清单全量改写、整轮差异比较或在线双写。轮是业务边界，分区是物理边界，两者不是一一对应。取代的 Immutable 路径在一次业务提交后发布对象图、回执索引和物理定位树；高频小改动会累积旧定位页。新路径用顺序日志保存事务事实，而不是为每次增量重建会话级对象图。

### 目标结构

| 部件               | 职责与不变量                                                                                                                                                                     |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 活跃分区与热状态   | 承接已验证归属的增量；热状态只保留活跃控制、有限索引和待完成操作，而非整个当前轮。按字节与记录界限滚动，检查点只覆盖恢复所需状态；未应用尾部达到上限时背压。                     |
| 封存分区与局部索引 | 按逻辑序号和归属定位；普通追加不改写冷分区。确需历史修改时定位所属分区并局部发布。任意全局身份仍有唯一性协议，但已有消息的每次内容块追加不应重新接纳消息身份。                   |
| 事务、投影与读者   | 业务事实和同事务事件由已发布日志或其等价封存表示承载；展示及上下文不另设权威。读者固定发布位置；需要读己之写时只补预算内的尾部，超出则显式等待或报错，不扫描整段历史。           |
| 维护与容量         | 维护器只整理预算内的候选分区，由同一发布协议决定何时可替换并回收旧版本。容量准入同时考虑有效数据、所有保留引用、维护临时文件与未落盘预留；不能靠后台最终会释放空间作为准入依据。 |

目标复杂度针对固定增量和固定窗口：追加应由新增字节和有界局部索引工作主导；分页应由页预算与定位成本主导；导出仍随输出大小增长。严格的增长验收不以宣称所有冷查找都是 O(1) 为前提，也不能仅凭顺序日志已接通推断达到这三个目标。

## 2. 实现：装配、协议与权威

1. [服务装配](../service/bootstrap/create-app-dependencies.js) 仅调用 [分区会话服务](../agent/src/session/index.js)；[运行配置](../service/services/runtime-config-service.js) 要求全局 `partitionSessionStorage`，包含 `journalLimits` 和 `maxJournals`。缺失或无效即失败，不回退到 Immutable。
2. 一个会话运行时使用一个 [Journal Owner](../agent/src/session/partition-storage/partition-journal-owner.js)，所有工作区共享驻留名额。名额满时通过退役释放空闲实例；没有空闲实例则报忙。退役失败不释放名额，后续准入可重试同一退役流程。停用工作区必须排空该工作区的租约。驻留数不是磁盘配额。
3. [权威读取协议](../session-protocol/src/session-reader.js) 区分原生分区目录、已经完成迁移的分区目录和不受支持的旧源。原生分区直接使用会话目录；已迁移会话的 `session-authority` 选择 `partition-session/`，并校验发布身份和目标日志头。保留既有分区发布凭据的读取，不再提供 Immutable 解码、写入、维护或迁移。旧源在升级时按会话隔离，不进入在线活动树。
4. 单会话只有一个可写权威；旧 `head.json` 即使物理保留，也不是在线候选。消息身份和作用域由协议校验；插件通过作用域和会话接口访问，不读写分区文件。附件索引、摘要及展示只能按其契约引用已提交事实，不能凭投影补造身份。

### 2.1 物理组织与提交

```text
Bot 当前轮持久化 / 服务会话接口
    → Session 仓储（作用域、变更协调、读者生命周期）
    → PartitionSessionMessages / PartitionSessionTransactions（业务事实与响应）
    → PartitionTransactions（快照、请求接纳、集合读写）
    → PartitionJournal（批量追加、索引发布、持久回执）
```

依赖只向下。日志不了解轮、消息、插件或模型；业务层不直接编辑日志文件。Session 协议定义层间请求、记录和返回值；[仓储](../agent/src/session/repositories/file-system-session-repository/reader-methods.js) 向调用方交付绑定作用域的读者和提交端口。

- [日志协议](../session-protocol/src/partition-journal.js) 定义磁盘格式（版本以 `PARTITION_JOURNAL_FORMAT` 常量为准）、限额、序列和位置；`CURRENT` 持久发布已提交位置、目录状态与策略。层级分区目录内保存 `records.log`，`offsets.idx` 用定长偏移定位分区内序列。目录与实体页按需读取，不等于一个每次都重写的全会话 JSON 清单。见 [日志 I/O](../agent/src/session/partition-storage/journal-io.js)、[偏移索引](../agent/src/session/partition-storage/journal-offsets.js) 和 [实体目录](../agent/src/session/partition-storage/partition-entity-directory.js)。
- [会话事务](../agent/src/session/partition-storage/partition-session-transactions.js) 将消息、生命周期、索引变化及相关 outbox 事实按业务一致性边界提交；[日志写入](../agent/src/session/partition-storage/journal-writer.js) 合批发布，但保留事务顺序、各自位置和回执。事务帧包含长度、摘要和提交尾标；单有完整帧并不代表已发布。数据与索引先同步，发布 `CURRENT` 再完成持久确认。
- [消息协议](../session-protocol/src/partition-session-messages.js) 区分创建、正文追加、元数据更新和正文替换。追加携带预期正文引用，更新要验证归属及版本；元数据变更不等同于重发正文。首次身份占用与维护已有实体都应有协议证据，不能分配旁路 ID，也不能漏掉首次占用的冲突校验。
- [事务协议](../session-protocol/src/partition-transaction.js) 约束身份、代次和重放。外部副作用的执行前意图与执行后结果是两个持久化边界，不能为了实现“一次工具调用一次提交”而合并；结果不确定时按工具协议处理，不能盲目重跑。

| 对象               | 持久事实与访问方式                                                                                                                                                            |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 日志头 `CURRENT`   | `sessionId`、`epoch`、已提交 `sequence` 与 `tail`、活跃分区记录数、回执起点、限额和目录根。提交可见性取决于它，不取决于文件实际长度。                                         |
| 分区目录与偏移索引 | 封存分区记录首尾序列、已提交字节和集合根；按序列定位分区，再以定长偏移定位帧。集合帧可按 slot 读取变更，不要求解码所有同帧变更。                                              |
| 实体目录           | 分别组织身份占用、最近更新、活动集合和迁移历史操作。实体拥有者引用包含 `epoch/partition/sequence/slot`，不是物理文件名或消息 UUID。索引决定如何定位事实，不授权越过提交边界。 |
| 消息与正文         | 消息记录保存业务身份、归属、元数据及正文引用；`messageContent` 保存版本化正文。按正文引用和范围读取，不从展示预览重建正文。轮次和消息的业务标识不随分区滚动而改变。           |
| 投递与回执         | outbox 记录事件顺序、消费者投递状态及游标；提交回执记录事务已经提交的身份与结果。这两类确认含义不同，不能彼此替代。                                                           |

**提交可见性与重放：**写者在发布锁内重读日志头，拒绝 epoch 不符或序列回退。新事务必须连续；已有位置只有回执仍在窗口且内容一致时才重放，同位置不同内容报冲突，过期拒绝，不能当作新操作。先发布帧、偏移及集合/分区目录，再以 `CURRENT` 切换可见性。发布阶段结果不确定时返回 `SESSION_COMMIT_UNCERTAIN`；从持久状态重开并重试**同一请求**，由回执决定是否已经提交，不重新生成操作身份。

工作区写者遇到文件暂时被占用或执行位置索引发布未确认时，会在释放发布锁后先恢复索引，再重读 `CURRENT`、清理未发布的尾部并重新加载回执。每批尚未确认的请求最多自动重试一次，沿用原有的 epoch、序列号、操作 ID 和请求摘要。已提交的请求直接返回原回执。存储损坏时跳过自动重试，持续占用时向调用方报告提交未确认。相关测试覆盖[发布前后中断和跨会话恢复](../agent/__tests__/session/turn-lifecycle-outbox-recovery.test.js)。

**Outbox：**[实现](../agent/src/session/partition-storage/partition-outbox.js) 将业务事件及其顺序纳入会话事务；消费者按自有游标读取并提交确认。推进游标须核对预期位置以及覆盖区间的投递状态，不能越过未交付事实。逻辑投递压缩、轮退役与物理日志删除不是同一操作。

### 2.2 读取、投影与恢复

- 回调作用域与持久保留读者的生命周期遵循 [Session 读取契约](../session-protocol/README.md#callback-scoped-session-reads--回调作用域会话读取)。实体目录按树层级分批读取，查询通过二分定位按子节点分组，同一批次等待所有已启动读取完成后才传播错误；上下文正文物化同样遵守此资源边界。并发上限与作用域内保留文件数分别由 `QUANTITY_THRESHOLDS.partitionStorage.recordReadConcurrency` 和 `retainedReadFiles` 提供，正文、偏移和目录文件共享文件名额，不在调用点另设上限。
- 自动标题仅从固定快照内的已提交消息派生，业务元数据不存 `autoTitle`；`customTitle` 是独立设置。候选索引只保存位置，标题读取校验可见归属后读取有界正文预览，不扫描历史。列表、详情与导出采用同一派生流程；迁移分别严格对账业务元数据与两端快照的派生标题。旧分区原型格式显式拒绝，不在线解释为当前格式。
- [Partition Reader](../agent/src/session/partition-storage/partition-session-reader.js) 从快照读取轮状态、消息页、正文页、摘要检查点、工具配对、展示与上下文。展示、时序、上下文等索引遵循同一提交边界；实体更新可在协议预留内延后发布，未应用的记录数与字节受限。索引滞后不能授权绕过快照或转为无界扫描。
- 轮次计时的单点与完整来源读取共用 [Session 计时窗口协议](../session-protocol/src/partition-session-state.js)，窗口返回与请求顺序对应的槽位，缺失或不可见槽位返回空值并计入推进量；字节预算截页后按实际槽位数续读。生命周期投影复用已验证的轮归属与可见状态，不重复查询归属。同一固定快照的单个文件读取作用域内复用已验证的日志帧布局，帧校验与槽正文读取共用文件句柄；退出作用域后释放句柄及帧缓存，再次读取重新校验边界。预算中断后保留的槽位表使用事务字节上限约束的缓存，正文解码成功后移除对应表项。缓存只复用已提交位置的读取结果，不承载独立业务事实。预算截页可能已读取下一槽的定位或帧布局；下一页重验这些数据属于累计 I/O，不能据完整窗口的对比要求截页场景具有相同物理读取量。
- 生命周期窗口按批读取归属、轮内首消息位置和锚点；锚点结果截页时，仅保留输入顺序上的完整前缀，续读按实际返回槽数推进，缺失状态的空槽也参与推进。集合完整查询和窗口查询共用引用分组、槽读取、身份校验及缓存发布流程；完整查询按事务合并读取，窗口按槽确定预算边界，不在超限后改走无界查询。首槽不能容纳时显式拒绝，其他读取错误不视作分页结束。[冷读回归](../agent/__tests__/session/partition-execution-source-window.test.js)覆盖 17 轮合法大锚点的生命周期、消息位置及计时完整续读，逐页核对实际读取字节不超预算、无写入，并覆盖执行来源中的缺失槽占位。该样本触发的是结果字节截页，不代表生命周期物理 I/O 极限或生产延迟已经验收。
- [仓储读取契约](../agent/src/session/repositories/file-system-session-repository/reader-methods.js) 中 `findSessionReader` 在不存在或已删除时返回空值，`requireSessionReader` 区分 `SESSION_NOT_FOUND` 和 `SESSION_DELETED`。已登记且存活的作用域必须打开权威存储；存储损坏或权威不匹配不能折叠成会话不存在。
- [执行查询](../agent/src/session/services/execution-read-service.js) 复用本次发现读取的会话树以定位会话，在打开读取器前持锁重查删除状态。它逐会话获取并释放权威快照，通过 [`readExecutionSource`](../session-protocol/src/session-reader.js) 读取可见生命周期记录，不使用会话时间戳、聚合版本或全量导出。任何参与查询的会话不可读时，快照、子执行和执行树查询均返回 [`execution_query_incomplete`](../session-protocol/src/execution-lifecycle.js)，不发布部分结果，也不把未知当成不存在。服务保留按会话诊断，WebSocket 返回失败回执。各会话独立固定快照，不提供工作区级原子视图。此路径仍扫描生命周期历史；按执行、父执行和根执行定位的有界契约未完成，不用于聊天首屏。
- [上下文读路径](../agent/src/session/partition-storage/partition-context-reader.js) 走上下文索引和读取预算；限历史轮数并不替代候选与读取预算。当前轮也要受上下文限制；摘要、裁剪或拒绝按上层明确策略执行，不能把整个不断增长的当前轮反复交给模型。
- [HTTP 路由](../service/routes/session-routes.js) 已提供 `detail-start`、`display-page`、`display-artifact-page`、`message-content-page`。展示页、展示产物页和思考详情页共用响应中断释放流程；[快照期限及释放归属](../session-protocol/README.md#retained-session-pages)以 Session 协议为准。[浏览器展示页传输层](../client/noobot-chat/src/infrastructure/api/chat/chatApi.js) 在续页失败时释放请求中已持有的游标，首屏校验失败时释放已解码的游标；释放失败和原错误一并报告。
- 选会话、重连及详情刷新通过同一[详情请求](../client/noobot-chat/src/modules/session/model/list/sessionDetailRequests.js)读取 `detail-start`，历史前插通过 `display-page` 续读。`detail-start` 的展示行、元数据、轮次状态和回放候选来自同一会话快照；实际消息行只返回正文版本和 JSON 字节数，不读取正文块。[正文分页协议](../session-protocol/README.md#retained-session-pages)按展示行的版本读取，变化时返回冲突，不替换成新版本正文。`display-artifact-page` 独立固定单个会话和轮次，不承诺与首屏同版本，也不提供跨会话父链归属。父链附件仍需明确契约。不能把一页伪装成完整分支文档，也不能拉齐所有页复原旧 GET。
- 展示产物页同样只返回元数据和版本化正文引用。[作用域会话读取](../agent/src/session/session-scoped-artifact-reader.js)按 [Session 协议](../session-protocol/README.md#retained-session-pages)在实际读取所用的快照内校验已提交的直接父会话和请求所选目标。[插件服务会话端口](../service/services/plugin-service-ports.js)不读取无已发布会话的孤立执行报告。作用域校验不等同于跨会话附件归属或浏览器消费链路。
- 展示页与展示产物页的浏览器续页都必须传入上一页，由 Session 协议校验游标、代次及各自的快照事实；服务端独立校验单页。展示产物读失败后按原会话、对话进程和轮次释放游标；读与释放均失败时保留两项错误。[聊天分页窗口](../client/noobot-chat/src/modules/session/model/list/sessionDisplayWindow.js)按实际拥有者释放快照，失败保留待释放游标供后续退役重试。续页网络失败不能证明服务端已释放，因此仍发出幂等释放请求，保留已加载列表并要求显式刷新重建窗口。
- Workflow 节点思考详情与主聊天共用 Session 协议的接收、续页校验和 HTTP 发送流程。请求前核对上一页签发的游标；响应须保留代次和消息总数。未被上一页签发的游标不发送也不释放；请求发出后，读失败按原作用域释放。节点路由中断会退役未写完响应的游标。插件仅使用其受管会话端口，不引用主应用的内部实现。[前端回归](../plugin/noobot-plugin-workflow/frontend/__tests__/WorkflowNodeSessionViewer.spec.js) · [HTTP 回归](../service/__tests__/routes/session-routes-workflow.test.js)
- [恢复](../agent/src/session/partition-storage/journal-recovery.js) 依据 `CURRENT` 恢复已发布尾部，清理未发布后缀。已提交内容缺失或损坏是错误，不静默截断；修复需可信分区备份及写入证据。常驻对象退役失败也不能吞错释放容量后继续复用。打开/恢复的增长验收应同时测控制状态、目录页和未发布尾部，不只测日志回放。

#### 聊天分页验收（主链路与同快照资源已接入）

- [详情请求](../client/noobot-chat/src/modules/session/model/list/sessionDetailRequests.js)和[展示应用](../client/noobot-chat/src/modules/session/model/list/sessionDisplayApply.js)直接消费窗口及其首读快照，不构造完整分支文档；前端已移除闲置的完整详情 API。正文按版本分块、按需读取；历史前插保留已有消息对象、正文和滚动锚点。窗口外活动轮通过首读回放候选定位，不扫描所有历史。
- 首读的进行中与失败状态由[详情请求](../client/noobot-chat/src/modules/session/model/list/sessionDetailRequests.js)持有，不再由会话列表单独写入加载标志。当前会话的首读失败进入历史区并可用原分页入口重建，而非显示空会话或仅弹通知；账号或会话切换后，旧请求不能清除当前加载状态或写入错误。浏览器回归注入首读 HTTP 503，核对加载提示、行内错误、无空会话提示及重试成功清错。
- [真实仓储浏览器回归](../client/noobot-chat/tests/e2e/session-pagination.test.js)在 600 条历史下验证首屏 64 条、翻页后 128 条、展示身份无重复、正文按需读取，首屏、重连水合和强制刷新均未请求完整详情。还覆盖续页断网后保留列表、释放快照、阻止重复续读及重连重建，以及卸载释放；三个入口与末页分别核对窗口外附件和工具链接修订，单次样本资源读取不超过六次请求。该用例使用实际列表和分页控制器及重连水合入口，不代表真实 WebSocket 端到端、任意跨会话资源或生产性能均已验收。
- [消息资源读取器](../client/noobot-chat/src/modules/chat/composables/message/sessionMessageResourceReader.js)通过 [Session 资源协议](../session-protocol/src/session-display-resources.js)按已发布消息身份、展示顺序及首读快照定位附件、路径和修订，不再从已加载历史窗口推断。资源索引只保存权威消息引用；正文和资源元数据由消息源提供。末页结束的是展示游标，不是资源快照的所有权。显式退役、过期和会话切换共用[快照生命周期](../client/noobot-chat/src/modules/session/model/list/sessionDisplaySnapshotLifetime.js)：统一排空在途续页、正文和资源读取后才释放。被替换窗口的迟到结果不能更新新窗口；当前窗口的读取和释放同时失败时保留两项错误。
- [格式升级恢复回归](../agent/__tests__/workspace-partition-format-resume.test.js)覆盖 95、100、101 到当前格式的 READY 中断恢复、损坏与策略变更；非空 101 样本经多窗口重建后冷重开，核对三页展示、窗口外附件及末页前后两种展示位置对应的工具修订。该样本不代表生产存储迁移已验收。
- 现有[分支归属](../session-protocol/src/aggregate/session-detail-branch-dialogs.js)来自权威会话已提交消息中的 `dialogProcessId` / `parentDialogProcessId`，而非附件目录、父会话路径或展示产物的轮内计数。它在完整输入中校验同一对话的归属冲突、父链冲突和环；不能把该算法直接用于不完整的分页输入。
- 跨会话边界：资源协议定位当前会话快照中已发布的消息和转移信封，不枚举未读取的子会话来补齐附件。任意多级子会话的隐式附件归并仍需要独立的权威发布契约与验收，不能把同会话跨页通过写成跨会话原子性通过。插件受管来源按声明的作用域参与，不从路径推断父对话；浏览器不遍历插件存储、不从未读历史推断归属。
- 归属和附件元数据由不同协议事实提供。[入轮解析](../agent/src/context/providers/attachment-resolver.js)和[完整详情](../agent/src/session/services/session-attachment-projection.js)按完整身份访问[附件目录](../agent/src/artifacts/attachment-catalog.js)。工作区布局 v45 为每个会话和来源发布一个 SQLite 目录。按附件 ID 和客户端附件 ID 查对应索引，显式列表才遍历作用域。测试核对了查询计划，并验证无关记录损坏时单条查询仍只解码目标。[附件元数据契约](../attachment-protocol/README.md#已提交附件引用的元数据读取)
- 附件写入先持久化待发布正文清单，正文同步后提交元数据并清除待发布记录。工作区修复或同一作用域的下一次写入按清单回收未发布正文。测试强制终止独立写进程，验证未发布正文不可查询、恢复只保留重试提交的正文。v45 升级发布并逐条核对目录后备份旧索引，随后移除源索引。升级中断时重复核对同一份源数据。[迁移](../agent/src/workspace-lifecycle/attachment-catalog-upgrade.js) · [进程恢复测试](../agent/__tests__/artifacts/attachment-catalog-recovery.test.js)
- 浏览器分别处理列表摘要可用性和详情读取结果。[完整分支详情协议](../session-protocol/README.md#full-branch-detail-availability)规定主会话或任一分支条目不可用都不能应用或缓存为成功；先显示主会话的失败，否则显示首个不可用分支条目的原始原因。失败清除已应用详情，不覆盖列表摘要；重新选中可重试，强制重选不复用已完成的详情缓存。重连协调和变更后刷新以实际详情应用结果判定成功，不把收到响应等同于恢复。
- 完整详情投影仍由 Workflow 节点文档消费者使用，不属于聊天分页的失败兜底。不得删除仍被插件使用的公开投影契约，也不能把分页响应包装成旧完整文档后交给该投影。聊天分页不预取全部历史；跨会话归属、真实 WebSocket 断线与生产容量仍须分别验收。

#### 执行定位与分页验收（未完成）

- [Session 执行查询协议](../session-protocol/README.md#execution-query-ownership--执行查询归属) 定义查询目标及冲突范围；无效目标在访问存储前拒绝。关系筛选确定哪些执行 ID 参与查询，但不能只用关系筛选后的声明判定身份唯一。
- [仓储枚举](../agent/src/session/repositories/file-system-session-repository/agent-session-methods.js) 合并工作区会话树与协议声明的受管作用域，从同一份持久删除状态排除已删除身份及仍处于目录清理阶段的确切路径和子树，排除发生在读取存储权威之前。目录阶段确认后，旧目标路径不再排除复用该路径的新会话；未标记目录损坏仍使查询失败。真实 Bot 回归覆盖 Workflow 子执行的单点、直接子级与整树查询。[执行来源](../agent/src/session/partition-storage/partition-session-source.js) 仍枚举各快照的全部 `lifecycle` 键，并分批读取可见状态。当前查询成本同时受工作区会话数和各会话生命周期历史影响。
- 有界方案须证明按执行 ID、直接父执行和根执行定位所涉及的会话，不保存第二份执行状态。定位声明及退役必须能与发布位置对账，覆盖创建、替换、删除、迁移和中断恢复；缺失或滞后的定位不能用全扫补齐，也不能返回不存在。续页需绑定明确的读取视图、范围和预算，并有取消、结束和过期后的释放责任。
- 验收应在固定目标和页大小、递增无关会话及历史的冷读中观察打开会话数、候选数、读字节与租约释放，覆盖直接子级与整树的冲突范围和续页一致性。[重连恢复](../client/noobot-chat/src/modules/chat/runtime/session/reconnectCoordinator.js) 已发出整树和单点查询，是现有历史扫描的调用者；不得把现路径再接入首屏，也不得用客户端拉齐分页重建整树。

#### 分支删除与清理恢复（部分完成）

- [分支删除](../agent/src/session/services/session-tree-service.js)在生命周期锁内按 Workspace 协议合并会话树和声明作用域内已提交的父子关系，将会话删除标记、确切目录、插件处理器清单及下一阶段一并写入[工作区删除状态](../workspace-protocol/src/session-tombstone.js)，随后撤销分页快照并删除目录及树节点。[HTTP 路由](../service/routes/session-routes.js)按同一份已记录目标执行插件、附件和短期记忆阶段。
- 语义传输产物由附件服务写入。不再删除无当前写入者的旧 `.semantic-transfer` 路径；外部部署遗留目录须核对归属后单独处理。
- [插件删除协议](../hook-protocol/README.md#session-deletion-hooks)将有序处理器清单与删除目标、标记一同持久化，重试只使用已记录的清单；已登记处理器缺失时不跳过。超时会发出取消信号，但删除锁会等处理器退出才释放。[Harness](../plugin/noobot-plugin-harness/src/utils/cleanup.js)在删除正文前先将目标运行目录原子移入可重放的暂存命名空间，运行清单已被部分删除时仍可重试。
- Harness 按运行清单的 `sessionId`／`parentSessionId` 清理，不把目录名当作会话归属；新运行先发布归属，再写诊断产物。[准入与互斥](../plugin/noobot-plugin-harness/src/store/run-mutation.js)对建目录、写入、延迟刷盘和清理使用同一个工作区级 Harness 描述符锁，并以工作区持久删除标记拒绝迟到写入。删除会取消目标运行未发布的诊断数据，不触发全局刷盘。[并发与重启回归](../plugin/noobot-plugin-harness/__tests__/shared/run-cleanup.test.js)验证清理不会越过进行中的写入、取消后可重试、延迟刷盘不重建目录，新进程仍拒绝已删除会话的写入，并保留无关运行的缓冲数据。
- [HTTP 故障注入](../service/__tests__/partition-session-plugin-deletion-recovery.integration.test.js)验证了真实 Harness 在部分删除、清理成功但阶段未确认后，可在 Bot 重建后重试；重叠批次显式拒绝并保留无关会话。并发测试验证同一请求要等超时处理器退出才重试。分区 Bot 测试另验证了附件清理完成但确认未落盘的重放，以及已确认的插件阶段不会重做。
- [独立进程 HTTP 故障注入](../service/__tests__/partition-session-deletion-crash.integration.test.js)覆盖目录、会话树、Harness 插件、附件、短期记忆五个阶段：每次在该阶段执行完成但尚未写入确认时强制终止。新进程按原目标及处理器清单从未确认阶段续跑，不重做已确认阶段，保留无关会话、运行、附件和记忆；完成后重复请求不再执行清理。进程退出释放描述符锁，不依赖心跳过期或手工清锁。
- [跨进程快照退役](../service/__tests__/partition-branch-deletion-process.test.js)：删除标记先阻止目标续读；分区适配器按已发布权威选择原生或迁移日志根，在 journal 发布锁内检查快照所有权描述符，不要求 `CURRENT` 或保留记录正文可解码。其他进程仍持有快照时返回 HTTP 409 `SESSION_MUTATION_BUSY`，操作停留在目录阶段；保留记录缺少所有权锁仍报告损坏。子目录先于父目录处理。目标游标退役后可重试同一删除请求，无关游标仍可续读。[所有权回归](../agent/__tests__/session/partition-snapshot-ownership.test.js)覆盖日志头损坏且保留正文损坏或缺失时的活跃读者保护与进程退出后续跑。
- 读者退役后，[仓储](../agent/src/session/repositories/file-system-session-repository/crud-methods.js)在同一发布锁内将目标目录原子改名至同级暂存位置。暂存名由[工作区删除协议](../workspace-protocol/src/session-tombstone.js)从已记录目标派生，不新增持久进度记录。仓储同步父目录后递归清理，再同步父目录；重试继续清理暂存，不读取其中的权威文件或重建锁。[独立进程测试](../service/__tests__/partition-session-deletion-crash.integration.test.js)验证原子改名后及递归清理中遭 `SIGKILL` 均可用原请求续跑，发现扫描不把暂存目录当作会话。
- 同一测试还验证了物理子目录已改名、子会话树节点尚未移除时的父会话删除：由于父分支包含已标记的子会话，返回 `410 SESSION_DELETED`，不创建父删除记录、不改动子清理状态。子会话原请求续跑完成后，父会话可正常删除，无关会话保留。
- [短期记忆](../agent/src/memory/short-memory/index.js)的捕获、消费确认和清理使用同一文档描述符锁。捕获在锁内用工作区持久删除标记检查会话及其父会话，命中即返回 `SESSION_DELETED`，不另存标记。未发布的 JSON 暂存由下一次持锁变更回收，不作为读取权威。独立进程测试在短期记忆清理持锁、暂存已写但尚未发布时强制终止，验证原请求可直接续跑、暂存回收，且删除完成前后均拒绝目标及其子会话的迟到捕获，无关记忆不变。
- [会话运行日志](../runtime-events/src/session-publication.js)在工作区共享锁内解析会话位置、检查删除标记并完成追加。会话目录移入删除暂存位置时持有同一把锁的独占租约。回归测试在暂停日志位置解析时发布删除标记，验证已接纳的追加先完成，随后退役目录，同一会话的迟到日志无法重建目录。[日志回归](../runtime-events/__tests__/runtime-events.writer-flush.test.js)
- [附件目录写入](../agent/src/artifacts/index-manager.js)使用同一入口：持作用域锁读取权威删除标记。跨会话解析结果关联按固定顺序持有两端的锁，在锁内统一检查删除标记，再核对两端元数据；元数据缺失不创建空目录。目录修复只处理未标记作用域；已标记范围内的残留由原分支删除操作清理，修复不推进其阶段。
- [附件清理中断测试](../service/__tests__/partition-session-deletion-crash.integration.test.js)在目标 SQLite 目录索引已删除、正文尚有残留时强制终止进程。原 HTTP 删除请求重放后清除目标附件目录，不重做已确认阶段。恢复前后，目标会话的上传、生成和邮件附件写入，以及涉及该会话任一端的解析结果关联，均返回 `SESSION_DELETED`；无关会话的附件元数据保持不变。另验证了关联失败不创建空目录、目录修复不接管已标记并尚未清理的损坏目录。以上均非掉电验收。
- 待验收：其他未覆盖的阶段内部中断、掉电恢复、其余写入者的删除检查、锁吞吐与删除标记读取成本，以及删除操作记录的保留与容量边界。进程中断测试不能替代掉电验收。锁协议切换应在工作区停写后统一升级所有写入进程，不支持不同锁实现混跑。

## 3. 空间闭环：已实现与待验收

**已有机制：**[容量协议](../session-protocol/src/partition-journal-capacity.js) 按单 journal 核算 `quotaBytes`、`quotaInodes`、`quotaPartitions`，并计入数据、目录、偏移索引、投影待发布预留、保留记录和维护余量。单次集合查询和分页分别执行集合页预算。批次、事务帧和队列有独立上限。延迟投影超出可预留范围时，先发布已有的待投影片段，再按真实索引写入量核算新事务。需要立即完成的索引和事务共享一次 `CURRENT` 发布。读者保持快照，维护不能把仍可读取的旧版本视作垃圾。冷启动清理未发布文件不等同于回收已提交数据。

**读取预算边界：**`pageBytes` 约束单个实体目录页、查询参数和结果字节，`queryReadBytes` 独立约束集合读取作用域内的累计物理 I/O。累计读取包含会话元数据、目录路径及增量基页、分区定位、帧布局和槽正文；首槽完成前超限明确报 `SESSION_QUERY_BUDGET`，首槽完成后才允许预算截页。配置准入只由协议函数 `partitionCollectionReadMinimumBytes` 校验，不自动扩大预算、反复重试或完整扫描。

冷读首个计时槽采用以下保守上界，缓存命中只能减少实际读取：

- 令 `E` 为协议编码页最大字节数，`H = maxLevel + 1`，`Q = quotaBytes`，`D` 为封存分区 `START` 的最大字节数，`O` 为一个偏移索引项字节数，`T = transactionBytes`。
- 一条目录路径最多 `H` 个节点；[目录写入](../agent/src/session/partition-storage/entity-directory-io.js)仅在增量页比完整页更小时选择增量，并将基页固定为物化页，不产生增量链。因此一个节点最多读两份、各不超过 `E` 的物理页。
- [发布准入](../session-protocol/src/partition-journal-capacity.js)将所有已发布目录字节计入 `quotaBytes`；同一路径各层及其同层基页是不同物理位置，所以一条路径的读取同时不超过 `Q`。采用 `P = min(2 × H × E, Q)`，不依赖任何半满假设。后缀分裂允许不足半满的尾页，不能把页容量直接当作每层最小分支数；配额较大时保留格式深度上界，不宣称它是精确可达深度。
- [实体定位](../agent/src/session/partition-storage/partition-entity-directory.js)最多访问当前分区、最新更新及身份目录三条路径；带 owner 的定位以 owner 所属分区路径代替身份路径。每次点查目录成本不超过 `3 × P`。
- 每次点查另预留两份封存分区 `START`、一个偏移项和一个完整事务帧，即 `2 × D + O + T`。[帧读取](../agent/src/session/partition-storage/journal-io.js)的前缀、尾标记、所选槽表及槽正文均位于该完整事务帧内，不再漏计槽表或重复加一份正文。
- 首槽最多九次点查：作用域元数据、计时、轮次归属、生命周期、轮内首消息顺序、消息锚点、会话消息数、会话消息顺序，以及位置复用时的替代消息。即使最后一种分支与可见计时不同时成立，也保守预留；并行查询仍共享同一消费器。
- 最低累计预算为 `max(pageBytes, 9 × (3 × P + 2 × D + O + T))`。该保证针对预算准入后的健康日志、合法请求及可容纳于结果页的记录；不掩盖损坏记录、身份冲突或独立的请求/结果字节超限。

计时读取的[冷读回归](../agent/__tests__/session/partition-turn-timing-pages.test.js)覆盖完整窗口、单页与累计 I/O 独立计费，以及最低准入预算和少一字节的拒绝边界。4 KiB／65 轮和 8 KiB／129 轮样本在最低累计读取预算下首槽成功，且校验查询不写入存储。[真实日志截页回归](../agent/__tests__/session/partition-timing-read-budget.test.js)通过正常消息提交写入 128 轮、每条含 1 MiB 模型名的合法大消息头，以可见性校验的实际读取触发累计预算边界；不修改快照、不降低准入限额、不注入读取失败。最低预算下多页续读按已返回槽数前进，校验结果不漏不重、每页物理读取不超过预算、结果未触及页字节限制、日志头不变且查询无写入。这是边界验收，不代表典型模型名大小或生产吞吐。

限额保存在 `CURRENT`，打开时按预期策略核对。旧格式升级在既有暂存及发布主流程中写入目标读取预算；`READY` 恢复必须核对目标预算，不一致明确隔离并保留源数据，不在线覆盖限额。

129 轮、32 KiB 页预算的冷读样本中，每批 1 槽和每批 8 槽返回相同计时，读取次数及逐文件读取字节完全一致，文件打开次数从 297 降至 66。该对比隔离了读取作用域复用的收益，不代表减少了目录查找或正文读取；延迟仍需按设备及负载单独验收。

**目标闭环，未据代码宣布验收：**由生产维护器选取有界低存活分区，固定发布视图和保留条件，搬迁存活记录，持久化新数据及索引，原子发布，再等引用释放后删除。保留条件覆盖当前状态、读者、分支、备份/迁移、未确认投递和有效回执。存活字节用于排序，不单独决定删除。诊断、待投递、历史回执、临时空间分别有预算；必需消费者超限要背压，可选消费者仅在协议明确支持时重同步。会话、工作区/用户、磁盘应有组合准入和独立应急余量，以保障完成、取消、恢复及整理。现有单 journal 限额和驻留数不证明工作区总容量、持续回收及释放后的写入恢复达标。

旧 Immutable 存储的维护及迁移实现已经退役。隔离保留的旧文件用于保全源数据，不提供旧格式整理、修复、回执重放或执行恢复能力；不得手动将旧文件放回活动目录绕过格式检查。

## 4. 升级与不可升级会话隔离

服务启动和离线升级共用[布局准备主流程](../agent/src/workspace-lifecycle/sections.js)。[旧格式退役](../agent/src/workspace-lifecycle/session-storage-retirement.js)先隔离不受支持的 Immutable、文档格式及权威冲突目录；[分区格式升级](../agent/src/workspace-lifecycle/upgrade-workspace-partition-format.js)继续转换受支持的分区格式。不可升级会话退出活动树，其他健康会话和工作区布局继续升级。

已经完成迁移并持有有效 `session-authority` 的分区会话继续可读写，不重新读取旧对象图。只有旧源、未完成迁移的暂存或阶段凭据不能授权分区读写。

当前布局为 v56，在线分区格式为 101。布局升级共用分区升级主流程：格式 93 在暂存日志内按可见消息重建标题候选目录，格式 95 保留已有目录；需要元数据转换的旧格式移除 `autoTitle` 及协议明确退役的 `sessionArtifacts`、`turnTerminalCommits`、`shortMemoryCheckpoint`，通过统一存储校验后持久化并发布新版 `CURRENT`。v56 将格式 100 的读取预算升级为独立 `queryReadBytes`，沿用既有暂存、验证及发布流程，随后按布局协议重建活动会话树；已升级会话重跑时跳过转换。

元数据不得重复保存独立集合负责的消息、对话顺序、耗时、产物事件、轮生命周期或摘要检查点，也不得携带 `version`、`revision`、`turnStatuses`、`mutationReceipts`。读、初始化、导入及提交均由 [Session 存储元数据协议](../session-protocol/src/partition-transaction.js)校验。升级不会静默删除未经核对的重复事实；失败会话隔离并保留源目录，健康会话继续升级。

格式 93 重建后的标题目录与格式 95 保留的标题目录均按协议窗口和可见消息逐项对账，末窗另拒绝超出已发布消息总数的候选；空目录不代表历史确实没有候选。该遍历仅属于离线升级校验，在线标题读取仍按首候选定位。中断后复用 `READY` 暂存时，除核对源、目标日志头外，还复用首次转换的元数据及标题验证流程；有效暂存不重复提交转换，损坏暂存不会直接复制到源并发布。[恢复回归](../agent/__tests__/workspace-partition-format-resume.test.js)

### 4.1 唯一隔离标识

[Workspace 隔离协议](../workspace-protocol/src/migration-quarantine.js)定义记录，报告和准入通过同一记录获取事实：

| 字段                            | 含义                                                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------------- |
| `path`                          | 原会话相对工作区路径                                                                        |
| `sessionStorage.format`         | `immutable`、`document`、`partition`、`conflicting` 或 `unverified`                         |
| `sessionStorage.status`         | `unsupported-format`、`upgrade-failed`、`parent-unavailable` 或 `historical-upgrade-failed` |
| `sessionStorage.parentPath`     | 仅父会话不可用时记录导致隔离的父路径                                                        |
| `error.code` / `error.message`  | 格式拒绝或升级失败的具体原因                                                                |
| `quarantineId` / `moveIdentity` | 新终态隔离的独立身份及源目录文件系统身份                                                    |
| `quarantinedAt`                 | 隔离时间                                                                                    |
| `quarantinePath`                | 列举接口按隔离记录位置返回的源数据保留位置                                                  |

旧 Immutable 明确记录 `format=immutable`、`status=unsupported-format` 和 `SESSION_STORAGE_FORMAT_UNSUPPORTED`。历史失败没有格式证据时记录 `unverified / historical-upgrade-failed`，不能推断为 Immutable。父会话不可用的分区子会话单独保留源目录并标识 `parent-unavailable`，不伪装为格式不受支持。

隔离先持久化原因及源身份，再移动源目录；重启依据同一记录完成中断的移动。保留的隔离源不占用活动会话路径。终态会话隔离不会阻止就绪；非会话隔离仍由其协议处理。根目录阻塞、无效配置、隔离身份冲突和证据损坏必须明确失败，不能吞错或删除证据。

### 4.2 查询与验收

在项目根目录执行只读报告，可查看全部注册用户及超级管理员的不可升级会话：

```sh
npm run list:migration-quarantine
npm run list:migration-quarantine -- --json
```

报告列出格式、状态、原路径、父路径、错误、隔离位置及时间；不恢复、不迁移、不删除源数据。旧格式不再承诺能够转换，保留文件不等于提供旧存储运行支持。

[格式退役测试](../agent/__tests__/workspace-session-storage-retirement.test.js)覆盖历史失败、父子隔离、中断移动恢复及活动路径复用；[升级测试](../agent/__tests__/workspace-partition-format-upgrade.test.js)覆盖健康分区升级及失败隔离；[启动回归](../service/__tests__/workspace-degraded-startup.test.js)覆盖健康用户登录和健康会话跨重启读取；[报告测试](../scripts/list-migration-quarantine.test.mjs)核对明确标识、源数据保留位置及重复只读查询。

## 5. 性能与容量不变量

| 维度     | 架构验收标准                                                                                                                                                     | 证据入口                                                                                                                                                  |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 轮内增长 | 固定增量与历史，创建和追加分别验证。正文追加不重写既有正文；读写工作量、同步次数、热内存与延迟边界不能被整轮物化或无界排队破坏。                                 | [仓储 E2E](../agent/__tests__/e2e/session-storage-performance.e2e.js)、[事务增长 E2E](../agent/__tests__/e2e/partition-transactions-performance.e2e.js)   |
| 历史增长 | 固定当前轮，当前轮提交、冷重开读取一页和有界上下文不扫描全历史。首次身份接纳与日常追加分别观测，组件测试不能替代业务仓储。                                       | [目录冷读 E2E](../agent/__tests__/e2e/partition-directory-cold-performance.e2e.js)、[仓储 E2E](../agent/__tests__/e2e/session-storage-performance.e2e.js) |
| 空间     | 分开核算累计写入、有效数据与物理占用、临时空间和 inode；并发读者、慢消费、持续更新和故障下仍受预算控制。配额恢复前不丢已提交事实；一次小样本通过不代表稳定回收。 | [容量协议](../session-protocol/src/partition-journal-capacity.js)、[仓储 E2E](../agent/__tests__/e2e/session-storage-performance.e2e.js)                  |

适配器 I/O、设备写入和端到端延迟是不同指标。本地 10、1,000、10,000 条消息样本中，长轮首屏读取 4,465、7,478、8,382 字节，历史增长场景读取 4,746、8,910、10,799 字节，两组均通过仓储首屏读预算。[首屏测试](../agent/__tests__/e2e/session-storage-performance.e2e.js)

浏览器覆盖另以 [混合会话场景](../client/noobot-chat/tests/e2e/protocol/specs/README.md) 和[门禁定义](../scripts/lib/development-thresholds.mjs)为准；端到端须覆盖普通轮、长轮和停止后继续。不能用仓储基准推断浏览器验收或生产 SLA。
