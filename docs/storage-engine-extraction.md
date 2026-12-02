# 通用存储引擎提取验收

核查日期：2026-11-30。对象为当前工作树；未提交、部署或操作生产数据。

## 交付与职责

新增 [Storage Protocol](../storage-protocol/src/index.js) 和 [Storage Engine](../storage-engine/README.md) 两个工作区。前者定义并验证文件系统、日志传输、提交和快照工厂端口；后者实现持久文件发布、帧校验及尾部恢复、发布锁内提交编排、快照租约及保留管理、有界文件句柄和字节缓存。

Agent 和 Service 的通用持久文件调用方已切换至引擎包。删除 Agent 原 `shared/storage` 实现、`noobot-agent/store` 出口及原日志文件读取器、字节缓存和快照实现。Session 通过领域适配器提供身份、集合、历史操作、事务准入、索引、布局和错误语义。引擎与协议包均不依赖 Session、Agent 或插件。没有双写、旧路径转发或失败后切回旧实现的分支。

`CURRENT` 保持 Session 提交权威，Session Protocol 保持其磁盘格式权威。首阶段不修改磁盘格式和工作区布局版本；第五阶段通过工作区 v54 离线合并旧记忆分片，不新增在线格式兼容。发布失败与锁释放失败保留原因并按既有契约报告结果不确定；正文损坏在读取路径拒绝，并使日志实例进入失败状态，关闭时继续报告该错误。打开日志保持有界读取，不为校验历史数据而扫描正文。

## 首阶段回归证据

- Agent 全量：3,894 项通过，0 失败、0 跳过。日志 `/tmp/noobot-storage-extraction-agent-full.log`。
- Service 全量：533 项通过，0 失败、0 跳过。日志 `/tmp/noobot-storage-extraction-service-full.log`。首轮有一项性能用例超时，单独重跑全量未复现；不将重跑通过解释为已定位该次调度波动的原因。
- Storage Protocol / Storage Engine 独立测试：分别 3 / 7 项通过，0 失败、0 跳过。
- Client Shared 全量：144 项通过，0 失败、0 跳过，包含桌面后端生产依赖图对两个新工作区的断言。日志 `/tmp/noobot-storage-extraction-client-shared.log`。
- 存储引擎、存储协议、Session、共享存储、工作区升级、附件、连接器和相关协议扩大回归：2,694 项通过，0 失败、0 跳过。日志 `/tmp/noobot-storage-extraction-regression.log`。
- 服务分区装配、删除、执行读取、维护及重启集成：64 项通过，0 失败、0 跳过。日志 `/tmp/noobot-storage-extraction-service.log`。
- 新增[提取回归](../agent/__tests__/session/storage-engine-extraction.test.js)：2 项通过；使用[提取前真实日志字节](../agent/__tests__/fixtures/journal-before-storage-extraction.json)，验证读取、追加、未发布尾部恢复、同请求重放，以及已提交正文损坏的显式拒绝和源数据保全。样本由 Git 提交 `98a05c6aa60aad43cc099b6c9591a53a27250e05` 的原实现生成，生成后冻结，测试不通过新实现重建样本。
- 完整质量门禁 49/49 通过，包含格式、ESLint、工作区依赖、死代码、复杂度、兜底链、协议边界与插件解耦检查。日志 `/tmp/noobot-storage-extraction-quality.log`。

上述回归范围存在重叠，不将各轮执行数相加作为唯一用例数。重启集成输出的 `Runtime event target is not a file` 是用例主动将输出文件创建为目录并精确断言的预期故障。

## 第二阶段交付与验收

在首阶段基础上，继续提取持久目录创建、发布和删除锁、快照所有权锁、工作区锁原语、分区滚动和序号定位、偏移索引和分区追加、索引页向量写入与缓存、可达页遍历、有界分行批量读取。实现分别位于引擎的 `durable-directory`、`file-lock`、`retention-ownership`、`partition-runtime`、`page-runtime` 和 `line-reader` 子入口。Session、执行日志和工作区调用方已接入，原重复实现已删除。工作区启动切换、领域编解码、索引根、恢复边界和错误映射保留在其职责层。

协议新增提交 owner、规划结果、快照保留上限、I/O 计数、读取预算、偏移范围和分行源范围的校验。偏移范围由引擎在文件打开前校验一次；越界请求不打开文件。分区正文打开和同步计数由引擎在实际成功时通知 Session，打开失败不计数，关闭失败仍保留已完成的同步计数。驻留提交头及回执在提交锁成功释放后由引擎统一推进；创建和打开时的初始化仍由 Session 负责，不新增提交权威副本。

最终工作树验证：

- 协议、引擎与提取专项：22 项通过，0 失败、0 跳过；包含存量日志读取、追加、尾部恢复、重放和损坏拒绝、偏移越界零打开、打开/写入/同步/关闭失败的计数、跨缓冲边界的短向量写入及零进度拒绝。日志 `workspace/admin/runtime/ops_workdir/storage-second-stage-final-core.log`。
- Agent 全量：3,898 项通过，0 失败、0 跳过。日志 `workspace/admin/runtime/ops_workdir/storage-second-stage-agent-full.log`。
- Service 全量：533 项通过，0 失败、0 取消、0 跳过。日志 `workspace/admin/runtime/ops_workdir/storage-second-stage-service-recheck.log`。与 Agent 全量并行运行时，冷首屏性能用例曾超过 30 秒被取消，其余 532 项通过；单独重跑全量未复现，原因尚未确认，未放宽超时或断言。
- Client Shared 全量：144 项通过，0 失败、0 跳过。日志 `workspace/admin/runtime/ops_workdir/storage-second-stage-client-shared.log`。
- 同负载日志性能回归：2 项通过，覆盖六组负载；文件打开、同步、读写字节、分区正文打开和同步计数以及打开/分页/定位读取字节均与首阶段提取前基线逐项一致。日志 `workspace/admin/runtime/ops_workdir/storage-second-stage-performance.log`，机器比较结果 `workspace/admin/runtime/ops_workdir/storage-second-stage-io-comparison.json`。
- Linux 桌面后端准备成功，产物内全部 18 个引擎入口成功加载，Storage Protocol 及新增 Shared 依赖均解析到产物内部。日志 `workspace/admin/runtime/ops_workdir/storage-second-stage-desktop-prepare.log`。

完整质量门禁最终复跑 49/49 通过，包含格式、ESLint、工作区依赖、死代码、复杂度、兜底链、协议边界与插件解耦检查。日志 `workspace/admin/runtime/ops_workdir/storage-second-stage-quality-final.log`。类型校验统一后，`rawTypeof` 基线按实测由 389 收紧到 383，没有增加豁免。

## 第三阶段交付与验收

运行时事件接入引擎的持久目录准备、文件锁、目录同步批处理与可恢复追加；Session 接入暂存文件回收和有界分区目录清理。新增引擎入口为 `directory-sync`、`recovery-cleanup`、`recoverable-append`，对应契约统一在 Storage Protocol。运行时事件原资源清理、同步批处理和追加恢复实现已删除；事件来源排序、回执判定与编码、共享发布与独占退役的生命周期保留在领域侧。

目录同步开始前的请求共享一次屏障，开始后的请求进入新批次；目录准备失败保留完整重试范围。追加按持久意图、正文同步、回执发布和目录同步、意图删除的顺序执行；正文与意图位于不同目录时，发布和恢复均完成两处目录同步。恢复校验已写字节与意图前缀，冲突时拒绝并保全证据；已确认意图重现不会重复追加。事件回执契约与 Session 的 `CURRENT` 各自保持领域内的提交权威，不建立第二份提交状态。

Session 按权威提交头计算半开删除范围，引擎执行删除并对父目录去重同步，不扫描推断恢复边界。暂存文件或目录已经删除而父目录同步失败时，重试仍完成该屏障。故障注入覆盖同步失败重试、跨目录意图恢复、部分 UTF-8 写入、字节冲突、回执丢失、旧意图重现及相邻目录保全。

最终工作树验证（日志均相对仓库根目录）：

- Storage Engine 19 项、Storage Protocol 5 项通过，0 失败、0 取消、0 跳过；包含跨目录意图发布与恢复同步失败的最新回归。
- Runtime Events 全量 145 项通过，0 失败、0 取消、0 跳过。日志 `workspace/admin/runtime/ops_workdir/storage-third-runtime-final.log`。
- Agent 全量 3,898 项通过，0 失败、0 取消、0 跳过。日志 `workspace/admin/runtime/ops_workdir/storage-third-agent.log`。
- Service 独立全量 533 项通过，0 失败、0 取消、0 跳过。日志 `workspace/admin/runtime/ops_workdir/storage-third-service-final.log`。此前冷首屏超时本轮未复现，仍未确认历史超时原因。
- Client Shared 全量 144 项通过，0 失败、0 取消、0 跳过。日志 `workspace/admin/runtime/ops_workdir/storage-third-client-final.log`。
- 完整质量门禁 49/49 通过。日志 `workspace/admin/runtime/ops_workdir/storage-third-quality-final.log`。
- 分区日志性能回归 2 项通过，六组同负载的打开、同步和读写字节数与前序基线一致。日志 `workspace/admin/runtime/ops_workdir/storage-third-performance.log`。常规事务窗口不覆盖恢复清理额外同步的成本，不据此推断故障路径或稳定延迟、吞吐无变化。
- Linux 上重新准备 Windows 桌面后端成功；从产物内部加载全部 21 个引擎入口、Storage Protocol 与 Runtime Events，并断言解析路径均位于产物内。日志 `workspace/admin/runtime/ops_workdir/storage-third-desktop-final.log`、`storage-third-desktop-imports-final.log`（同目录）。此项不覆盖 Windows 最终安装包和原生文件系统行为。

有序树算法及记忆文本多文件发布模型仍为独立任务，本阶段未迁移；附件 SQLite 表模型继续属于附件仓储。Windows 原生跨进程删除、硬链接身份校验、最终安装包和设备掉电仍待平台验收。

## 第四阶段交付与验收

模型恢复快照接入引擎持久 JSON 发布，替代直接覆盖写入；身份归一化、快照结构和恢复校验继续由领域层负责。附件正文接入 `writeDurableFileBatch`：同目录排他创建、逐文件同步、整批一次目录同步，不引入暂存文件或硬链接；附件仓储继续负责待发布登记、恢复和记录发布。

新增 `recoverable-replacement` 引擎入口，文件变更提交与回滚统一接入。恢复意图保存原字节和记录前后摘要，记录摘要作为提交判据；恢复与加锁使用同一规范目标路径。删除旧 `.pending` 扫描及只读预览触发恢复的入口。持久意图权限为 `0600`，外部内容冲突时拒绝并保全意图，不覆盖外部变更。

恢复目标与记录范围由 File Mutation Protocol 定义。当前会话使用受信变更根，跨会话恢复通过当前用户已登记的会话位置取得记录根；记录必须为该根的直接子项，现有记录必须是单链接普通文件。引擎负责持久替换及恢复机制，领域侧负责会话授权、记录归属、版本校验和冲突语义。

最终工作树验证（日志均位于 `workspace/admin/runtime/ops_workdir/`）：

- 完整质量门禁 49/49 通过。日志 `storage-fourth-quality-final.log`。复杂度问题通过职责拆分解决，未增加豁免。
- Agent 全量 3,908 项、Service 全量 533 项、Client Shared 全量 144 项通过，均无失败、取消或跳过。日志分别为 `storage-fourth-agent-final.log`、`storage-fourth-service-final.log`、`storage-fourth-client-final.log`。
- Storage Engine 34 项、Storage Protocol 5 项、File Mutation Protocol 38 项通过，均无失败、取消或跳过。日志分别为 `storage-fourth-engine-final.log`、`storage-fourth-protocol-final.log`、`storage-fourth-packages-final.log`。
- 恢复范围专项 8 项通过：跨会话目录别名在目标或记录发布后恢复，以及目标重定向、记录根越界、相似前缀、未登记会话、符号链接和硬链接拒绝；拒绝后保全数据与意图。日志 `storage-fourth-scope.log`。该专项与全量回归存在重叠，不相加作为唯一用例数。
- 模型快照回归覆盖发布失败保留旧快照；附件批写回归覆盖排他打开、逐文件同步、单目录屏障及非法批次写入前拒绝。恢复回归覆盖写入、删除、回滚在意图、目标、记录发布后的进程退出，原 UTF-16 字节恢复及外部内容保全。
- Linux 桌面后端产物准备成功，Storage Engine 22 个、Storage Protocol 1 个、File Mutation Protocol 3 个和 Runtime Events 4 个生产入口均在产物内部解析并加载。日志 `storage-fourth-desktop-final.log`、`storage-fourth-desktop-imports-final.log`。Runtime Events 的 `testing` 入口依照打包过滤器排除测试目录的约定，不属于生产入口验收范围。

Windows CI 已纳入本阶段批写、可恢复替换、文件变更恢复及快照回归；未取得原生执行结果。Windows 进程退出锁释放、跨进程删除、硬链接身份校验、最终安装包以及设备掉电恢复仍待平台验收。此前六组日志 I/O 对照不能证明本阶段恢复路径的延迟或吞吐不变；附件批写同步预算由专项断言验证。有序树与记忆文本发布模型仍保留为独立任务。

## 第五阶段交付与验收

记忆正文统一为单一 Markdown 文件，取消运行时 `.partN` 枚举、按 UTF-16 下标分片和追加时全量重写。引擎新增 `text-file`、`file-consolidation`、`rotating-file`：分别负责目标锁内可恢复 UTF-8 追加与原子替换、按明确清单合并并回收旧分片、公共轮转及归档操作。正文和追加意图契约由 Storage Protocol 定义；记忆格式和组织留在记忆领域。工作区 v54 按数字顺序合并旧分片，持久合并意图支持发布后清理中断重试；升级失败不推进版本，运行时无旧分片回退入口。

Harness JSON 接入持久发布，JSONL 接入可恢复追加；Harness 和 Runtime Events 共用轮转、归档列举与回收机制。插件继续负责运行目录授权、manifest 状态机、串行化、缓冲策略、归档命名及保留数量，只使用引擎公开入口，不依赖 Agent 内部实现。未刷入持久意图的缓冲记录不具备崩溃保留保证；轮转后、追加意图发布前退出的未确认记录允许缺失，已归档记录保留。持久意图发布后的部分 UTF-8 正文在后续追加前恢复一次，先恢复再轮转，不重复记录。

记忆和通用文件变更共用规范目标锁。追加恢复位于授权之后的写入流程，不放在通用加锁入口；只读 patch 预演不恢复正文。实际替换先恢复追加，再按记录提交判据恢复替换，随后验证内容版本。字节冲突会拒绝并保全正文、追加及替换意图。路径能力与风险校验继续由工具层负责，拒绝授权时不创建目标锁或执行恢复。

最终源码验证（日志均位于 `workspace/admin/runtime/ops_workdir/`）：

- Agent 全量 3,922 项、Harness 全量 501 项、Storage Engine 全量 39 项通过，0 失败、0 取消、0 跳过。日志 `storage-fifth-final-agent.log`、`storage-fifth-final-harness.log`、`storage-fifth-final-engine.log`。
- 完整质量门禁 49/49 通过，未增加豁免。日志 `storage-fifth-final-quality.log`。首次复核仅测试文件格式失败，格式修正后全量门禁通过。
- 授权、恢复及进程中断专项 24 项通过，覆盖拒绝写入和 patch 时正文、意图及目录项不变，追加恢复后旧版本拒绝，冲突追加保全两种意图，Harness 半个 UTF-8 字符写入中断、轮转中断及 JSON 重命名后退出。日志 `storage-fifth-final-recovery.log`。并发与预演专项 10 项通过，日志 `storage-fifth-final-target.log`；这些用例与全量测试重叠。
- 记忆专项覆盖原 40,000 字符边界 Unicode 保真、并发完整块不丢失、替换失败保留旧正文、迁移数字排序和清理重试。引擎专项对已有 100,000 字节正文追加断言历史正文读取为零、正文仅写新增 UTF-8 字节。
- 本阶段前序工作树已通过 Service 533 项、Client Shared 144 项和扩展回归 251 项；对应日志为 `storage-fifth-service-final.log`、`storage-fifth-client-final.log`、`storage-fifth-expanded-final.log`。后续变更涉及共用锁与恢复入口，并由上述最新 Agent、Harness、引擎及门禁覆盖；不将前序结果称为最新全工作树的重复执行。
- Linux 桌面后端前序产物准备及生产入口加载通过：引擎 25 个、存储协议 1 个、文件变更协议 3 个、Runtime Events 4 个、Harness 1 个入口均解析到产物内部。日志 `storage-fifth-desktop-final.log`、`storage-fifth-desktop-imports-final.log`。该产物早于最后的恢复入口调整，不代表最新源码已重新打包。
- 后端重新准备曾因 `langsmith@0.14.1` tarball 返回 404、离线无缓存而失败，日志 `storage-fifth-latest-desktop.log`、`storage-fifth-latest-desktop-offline.log`。根因是打包独立生成清单后执行 `npm install`，未沿用根锁文件，且 overrides 取自 Service，与根项目不同。现统一使用根 overrides，从根锁文件移除未打包工作区及其链接、工作区内依赖节点，保留其余锁定版本、下载地址和完整性摘要，以 `npm ci` 安装。目标平台 ripgrep 也改用根锁定的精确版本，补装保持省略 dev 和 peer；未新增版本覆盖或下载回退。
- 修复后 Windows 后端准备在 Linux 成功，包含 Windows x64 ripgrep 1.18.0（验证 PE 文件头）。核对补装后的 305 个已安装依赖，其版本、下载地址及完整性摘要均与根锁文件一致，`langsmith` 为 0.11.8，生成锁文件各依赖节点未改变。引擎 25 个、存储协议 1 个、文件变更协议 3 个、Runtime Events 4 个、Harness 1 个生产入口全部从最新产物内部解析及加载。日志 `backend-locked-build.log`、`backend-locked-artifact-check.log`。
- 打包锁文件回归新增 3 项，覆盖锁定身份保留、移除前端工作区链接及局部依赖、拒绝旧格式或版本及缺失工作区。Client Shared 全量 147/147、质量门禁 49/49 通过，日志 `backend-locked-client-tests.log`、`backend-locked-quality.log`。根依赖版本和根锁文件均未修改。

I/O 探针在运行目录初始化后分别执行单次 JSON 发布、关闭轮转的 JSONL 追加、开启轮转但未达到阈值的追加、触发轮转的追加。四者均记录两次目录同步、三次适配器文件句柄同步（含目录句柄）；目录同步与句柄同步计数存在包含关系，不能相加。引擎目录扫描次数分别为 1 / 0 / 1 / 1。日志 `storage-fifth-final-io.log`。JSON 的扫描用于清理中断发布遗留的暂存文件；JSONL 启用归档保留时需要扫描归档并读取其元数据，成本随目录项增长。这些探针只度量小目录单次操作，不证明大目录吞吐或稳定延迟。持久确认增加的同步成本是明确的契约变化，不声称与旧无同步实现等价。

原生 Windows CI 已加入上述新增中断、并发、预演及授权回归；本地未取得 Windows 执行结果。外部编辑器不参与应用内目标锁，不能保证与应用并发修改的事务互斥；恢复校验只保证意图所覆盖的字节与边界，不能证明意图之前的历史内容未被外部编辑。旧实现已写入的替换字符无法凭现有文件还原，本阶段仅保证保留现有字节和此后 Unicode 写入正确。Windows 最终安装包和设备掉电恢复仍待验收。Session Repair 目录替换恢复及实体目录树算法未纳入本阶段。

## 同负载 I/O 对照

提取前以提交 `98a05c6aa60aad43cc099b6c9591a53a27250e05` 的独立临时归档运行，提取后以当前工作树运行同一 `partition-journal-performance.e2e.js`。依赖使用同一已安装依赖树；Shared、Platform Compatibility、Path Resolver、Session Protocol 在本次提取中无改动。归档及共享依赖各自的运行时参数均显式初始化。未改动基线实现或性能用例。

测试分别使用单个长轮次及多个轮次，每组已有 10 / 1,000 / 10,000 条记录，再测量 256 次事务。两版均通过所有断言。下表每行在两种轮次模式下结果相同，提取前后四项 I/O 指标逐项一致：

| 已有记录 | 打开次数（前 / 后） | 同步次数（前 / 后） | 读取字节（前 / 后） | 写入字节（前 / 后） |
| -------- | ------------------- | ------------------- | ------------------- | ------------------- |
| 10       | 232 / 232           | 168 / 168           | 34,815 / 34,815     | 345,423 / 345,423   |
| 1,000    | 242 / 242           | 178 / 178           | 35,053 / 35,053     | 346,327 / 346,327   |
| 10,000   | 232 / 232           | 168 / 168           | 35,246 / 35,246     | 346,495 / 346,495   |

日志：`/tmp/noobot-storage-extraction-before-performance.log`、`/tmp/noobot-storage-extraction-after-performance.log`。采样证明这六组负载未增加文件打开、同步和字节开销；计时受调度和并行测试影响，单次采样不作为延迟或吞吐改善结论。

## 平台与范围边界

Linux 上执行 `npm run --workspace=noobot-windows-client prepare:backend` 成功，生成桌面后端生产依赖安装产物。产物清单包含 `storage-protocol` 和 `storage-engine`，并在产物目录成功动态导入两包，核对提交、传输、快照工厂均可用，解析位置均在产物内部。日志 `/tmp/noobot-storage-extraction-desktop-prepare.log`。该验证覆盖后端准备产物，未生成或运行 Windows 最终安装包。

本地为 Linux，未运行 Windows 实机。既有 Windows CI 保留跨进程删除锁及持久化回归，并纳入新引擎、协议和提取前日志测试；Windows 并发删除最终结果待该 CI 实际执行。未执行掉电验收，不将进程退出或注入错误测试解释为设备掉电保证。

持续物理空间回收、工作区组合容量准入、跨会话执行定位和聊天详情分页消费仍是[既有架构未验收目标](storage-architecture-audit.md)，不属于通用引擎提取已完成能力。附件 SQLite 表模型和记忆领域格式保留在各自仓储，本次仅统一其通用持久文件能力。

## 第六阶段：有序页树读取收敛（2026-12-01）

核对基线为 `e09186909`，本轮在 Windows、Node.js v26.9.0 下执行。引擎新增 `ordered-tree` 公开入口，统一二分定位、叶页命中、同分支查询合并、按层限并发点查，以及半开范围裁剪和有序候选叶页遍历。已启动读取批次全部结束后传播错误，失败不启动后续批次。批次读取、单层推进和查询编排按职责拆分，未增加复杂度豁免或提高门禁基线。

Session 的 `partition-entity-directory.js` 已切换到新入口，原二分查找、点查批次与范围遍历实现已删除。历史前缀树复用通用二分定位和叶页匹配，前缀语义保留在 Session Protocol。所有读取继续使用原页面读取端口、缓存、快照和预算；未新增根、提交状态、缓存或格式版本。端口和范围约束由 Storage Protocol 唯一定义，节点层级、边界及领域摘要校验由 Session 注入。

本轮候选评估：

| 候选                                             | 结论与代码依据                                                                                                                                                                                                                                                                                            |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 有序页树点查与范围遍历                           | 已收敛。算法仅依赖有序键、层级和显式页面端口，Session 主流程直接调用引擎。                                                                                                                                                                                                                                |
| 树写入、分页与结构共享                           | 保留在 Session。`mergeLeafEntries`、`mergeDirectoryEntries`、`planPartitionEntityDirectory` 同时管理创建唯一性、owner 校验、延迟投影、页替换和提交规划，尚未形成独立于这些领域规则的写入契约。                                                                                                            |
| Session Repair 目录交换                          | 本轮不下沉。`runAtomicSessionRepair` 仅找到包导出与测试引用，未找到生产调用方；`atomic-repair.js` 只对第二次重命名抛错执行回滚，没有持久交换意图及启动恢复入口。工作区 `session-directory-walk.js` 明确排除暂存和备份目录，两次重命名之间进程退出的自动恢复尚无证据，不应把当前实现发布为可恢复通用原语。 |
| 记忆正文、Harness 持久写入及 Runtime Events 轮转 | 已在前阶段接入引擎，不计为本轮新增成果。附件表模型、集合归属和生命周期继续由领域负责。                                                                                                                                                                                                                    |

验证日志位于执行工作区的 `runtime/ops_workdir/`：

- 最终引擎、协议及存量日志提取专项：57 项通过，无失败、取消或跳过，日志 `storage-ordered-final-core.log`。
- 全量质量门禁：50/50 通过，日志 `storage-quality-final-pass.log`、`storage-quality-final-pass.err`。
- 最终扩大回归：引擎、存储协议、Session Protocol、Agent Session 与共享存储共 2,346 项，2,344 项通过、2 项跳过，无失败或取消，日志 `storage-ordered-final-regression.log`、`storage-ordered-final-regression.err`；跳过项是 Windows 不支持的 SIGSTOP 用例。该轮在最终批次/层级函数拆分后执行。
- 前序 Service 串行全量：531 项通过、3 项跳过，无失败或取消，日志 `storage-ordered-service-serial.log`。最终核心专项覆盖函数拆分。

冷首屏同负载对照使用同一测试、依赖树和 30 秒限制，仅通过进程内模块加载钩子将实体目录实现切换为 Git HEAD；不替换工作树源码，不新增产品兼容分支。两版单独运行均通过。进一步控制 UUID 后，10 / 1,000 / 10,000 条消息的基线读取为 6,642 / 18,344 / 23,055 字节，当前为 6,645 / 18,347 / 23,101 字节，读取次数均为 46 / 104 / 118。日志为 `storage-ordered-deterministic-before.log`、`storage-ordered-deterministic-after.log`。UUID 控制不等于磁盘样本完全相同；仍有运行时元数据变化，不能宣称字节开销严格相等。首次未控制随机身份时的万条样本多 510 字节、1 次读取未在此轮复现，也不据此证明差异的具体来源或稳定吞吐不变。

默认并发下，未收敛的 HEAD 基线与最终工作树均在 10,000 条消息构造阶段触发 30 秒超时：两版各 530 项通过、3 项跳过、1 项取消，无断言失败，日志分别为 `storage-service-baseline-verified.log`、`storage-service-current-verified.log`。万条构造阶段在取消前分别运行约 26.68 / 26.59 秒。这证明超时在改动前存在；具体资源竞争原因仍待验证，未放宽超时或读取预算。两版执行采用相同测试入口参数，顺序运行且未与扩大回归或全量门禁重叠；独立性能用例和前序串行全量通过不能替代默认并发全绿的结论。

## 第七阶段：分批读取调度收敛（2026-12-01）

本阶段接续已有有序树工作树，新增 `storage-engine/read-batches`，将 `ordered-tree.js`、`partition-context-reader.js` 和 `partition-transactions.js` 中重复的限并发分批、错误排空、顺序结果交付及批次推进统一为 `readStorageBatches`。原循环、`readCandidateBodyBatch` 和领域层对 settled 结果的重复解包已删除。输入和端口由 `requireStorageReadBatches` 唯一验证，并复用已有并发上限约束。

失败语义明确为成功批次交付：本批任一读取失败时，等待全部已启动读取结束，按输入顺序抛出第一个读取错误，不调用该批次的结果处理，不启动后续批次。相较原事务槽位读取，不再因同批后部读取失败而先填充前部槽位缓存；此前成功批次的缓存仍保留。领域结果校验、预算消费、owner 校验和缓存更新继续由 Session 负责；结果处理本身失败时，不承诺回滚已完成的领域操作。

本阶段补充核对的候选：

| 候选                                 | 评估与依据                                                                                                                                                                                                                |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 树页、上下文正文、事务槽位的分批读取 | 已收敛，三条生产读取路径直接调用同一引擎入口。                                                                                                                                                                            |
| 暂存页裁剪、压紧和重定位             | `EntityDirectoryAppend.retainPublishedPages` 同时维护 delta 基页、`replaces`、四类目录根和 sealed collection 根；通用可达遍历及分段持久化已在 `page-runtime`，剩余部分保留在领域层，避免把这些 Session 格式规则搬进引擎。 |
| 树写入、创建唯一性及延迟投影         | `mergeLeafEntries`、`mergeDirectoryEntries` 仍依赖 owner、创建准入和投影规则，保留在 Session。                                                                                                                            |
| 目录交换恢复                         | 本轮重新检索 `runAtomicSessionRepair`，仍仅见包导出和测试引用；实现无持久交换意图，不将其作为已具备崩溃恢复能力的通用引擎入口。                                                                                           |

本阶段在 Windows、Node.js v26.9.0 执行，验证日志位于执行工作区 `runtime/ops_workdir/`：

- `storage-batches-core.log`：引擎及存储协议 56 项全部通过；最终 `storage-batches-final-core.log` 同时覆盖补强后的槽位缓存回归，57 项全部通过。
- `storage-batches-regression.log`：Agent Session、共享存储及 Session Protocol 共 2,295 项，2,293 项通过、2 项跳过，无失败或取消。
- 新增 `partition-read-batches.test.js` 集成回归通过：阻塞首项成功读取、让次项先失败，确认返回错误前排空首项；重试两项均重新读取，成功后正常复用 mutation 缓存。通过隔离测试入口加载 HEAD 事务实现时，用例准确失败在缓存断言：实际读取序列 `[1, 2, 2]`，预期 `[1, 2, 1, 2]`；当前实现通过。日志为 `storage-batches-cache-before.log`、`storage-batches-cache-after.log`。该用例在扩大回归后新增，不包含在上述 2,295 项内。
- `storage-batches-performance.log`：冷目录读取及事务增长性能 4 项全部通过，覆盖 10 / 1,000 / 10,000 条历史数据，保留既有 I/O、预算和增长门槛。
- `storage-batches-quality.log`：全量质量门禁 50/50 通过，进程退出码为 0。改动代码及新增集成回归的格式和 ESLint 检查通过，未增加豁免或放宽基线。

固定磁盘样本对照另以 `storage-batches-io.mjs` 生成一次数据，两版在独立进程读取同源副本，保持原快照及查询预算。实体查询覆盖首、中、末及前 40 项（按 `pageRecords` 分组），上下文查询读取 40 条消息。基线通过模块加载钩子使用 `e09186909` 的实体目录、上下文读取和事务实现；其余依赖与当前版相同，不改写工作树。该基线包含前一阶段有序树提取前的实现，因此此处比较的是两阶段累计改动，不能将差异单独归因于分批调度。

| 样本            | 基线 / 当前 read/readv 次数 | 基线 / 当前读取字节 |
| --------------- | --------------------------- | ------------------- |
| 10 条实体       | 55 / 55                     | 6,211 / 6,211       |
| 1,000 条实体    | 253 / 253                   | 18,319 / 18,319     |
| 10,000 条实体   | 288 / 288                   | 27,426 / 27,426     |
| 40 条上下文消息 | 578 / 578                   | 30,580 / 30,580     |

`storage-batches-io-before.log`、`storage-batches-io-after.log` 的四组结果逐项一致，包括各文件读取字节、查询结果摘要及样本文件 SHA-256 摘要。读取字节包含适配器的 `readFile`，次数列仅统计 `read/readv`。首次直接读取源数据时发现快照会创建 `retention-owners/*.lock`；`retention-ownership.js` 在关闭描述符时释放锁，保留锁文件。最终对照使用已包含协调文件的同一源数据制作独立副本，文件摘要校验明确排除 `retention-owners/`，对其余样本文件断言读取前后内容不变；该排除仅作用于文件摘要，不影响读取 I/O 统计。两版未清理操作系统缓存；此结果证明本样本无额外读取 I/O，不构成吞吐或延迟改善结论。

新增调度仅保留当前批次的 Promise 和结果，仍使用原并发阈值、快照、预算和读取端口，不新增文件扫描、缓存副本或失败重试。设备掉电与最终安装包验收不在本阶段验证范围。
