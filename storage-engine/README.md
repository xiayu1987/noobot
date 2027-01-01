# @noobot/storage-engine

领域无关的持久文件、日志帧传输、提交编排及快照保留运行时。通过 `@noobot/storage-protocol` 验证注入端口；依赖 Node.js、Shared、Path Resolver 和 Platform Compatibility，不依赖 Agent、Session 或插件。

## 接入边界

- `createDurableFilePublisher` / `writeDurableJsonFile`：暂存、正文同步、原子发布、目录同步与清理错误传播。
- `createTextFileStore`：共用规范目标锁内的 UTF-8 正文读取、可恢复追加、原子替换与读改写；追加只读取待恢复范围，不重读历史正文。`recoverTextFileAppend` 由已持锁且已授权的写入流程调用，通用加锁及只读预演不隐式执行恢复。
  `update` 的转换函数返回字符串时替换正文并返回 `true`，返回 `null` 时跳过替换并返回 `false`。
- `consolidateFileParts`：按调用方明确清单合并分片，通过持久意图恢复发布及清理；分片发现、排序和升级版本推进由领域生命周期负责。
- `rotateStorageFile` / `listStorageArchives` / `removeStorageArchives`：按协议执行同目录轮转、归档列举和删除；命名、保留策略及整批目录同步屏障由调用方负责。
- `createJournalTransport`：由调用方提供帧布局、摘要算法和损坏错误构造器；引擎处理完整读写、帧边界与摘要校验、已发布尾部恢复。
- `createJournalCommitter`：在发布锁内读权威头、验证身份、刷新回执、规划并发布；锁成功释放后才更新驻留头和回执。规划或发布失败不会推进驻留状态，可能已发布的结果通过调用方明确的 uncertain 错误返回。
- `createSnapshotStore`：快照保留、读取租约、释放、崩溃后保留清理与删除互斥。布局、身份、记录验证、锁所有权和领域错误由协议端口提供。
- `prepareDurableDirectory`：校验持久祖先范围，创建目录并逐级同步父目录。
- `createStorageFileLock` / `createRetentionOwnership`：描述符锁、删除锁的文件身份校验、快照锁所有权及资源释放。工作区启动阶段的共享与独占切换由工作区生命周期管理。
- `planPartitionAppend` / `locateSequencePartition` / `createPartitionRuntime`：分区滚动、序号二分定位、分区追加、64 位偏移索引和有界未发布分段清理。偏移范围在引擎调用文件作用域前校验一次。
- `createPageRuntime` / `createPageCachePool` / `collectReachablePages`：完整向量写入、分段同步、按 owner 隔离的字节缓存、按快照去重的并发读和可达页遍历。节点编解码、依赖关系和根由领域端口提供。
- `createBoundedLineReader`：按字节和记录数量限定的分行批量读取，复用身份及修订匹配的缓冲窗口，短读继续读取，截断及撕裂行明确拒绝。记录解码和游标身份由调用方提供。
- `createOrderedTreeReader`：有序页树的二分点查、子页查询合并、有界并发及错误排空、半开范围分支裁剪和顺序叶页访问。节点验证、子页描述及领域裁剪由 [Storage Protocol 端口](../storage-protocol/README.md) 注入；复用调用方页面读取和预算，不另建根、缓存或文件作用域。
- `readStorageBatches`：统一树页、正文和事务槽位的限并发分批读取；已启动批次全部结束后按输入顺序传播读取错误，成功批次按顺序交给调用方处理，等待处理完成才启动下一批。同步抛错、异步拒绝和处理失败均停止后续批次，契约由 Storage Protocol 验证。
- `FileReaders` / `ByteCache`：有界文件句柄与字节缓存。
- `fs-adapter`：所有文件系统操作共用完整、冻结的适配器。测试通过 `getFsAdapter` / `setFsAdapter` 替换完整适配器并在 `finally` 恢复，禁止改写其方法。

工厂的必需操作及数据约束由 [Storage Protocol](../storage-protocol/src/index.js) 定义。提交 owner 的 `root`、`lockPath`、`work`、`head.sequence`、`receipts` 和 `failure` 必须明确提供；规划结果提供 `head`、`receipts`。Session 负责创建、打开时初始化 owner 和设置领域失败；提交期间仅引擎在发布锁成功释放后推进驻留头和回执。`CURRENT` 保持提交权威，驻留头和回执是可重建缓存。`null` 回执表示尚未加载；权威序号未变时复用已有回执，避免额外恢复 I/O。

快照 head 的 `limits.retentionRecords` 必须为正安全整数；I/O 的 `work.readBytes`、`work.writeBytes`、快照发布的 `work.controlWriteBytes` 必须由调用方初始化为非负安全整数。引擎按实际完成的读写字节更新原对象，不另建计数副本。分区追加的必需 `observeAppend(phase, description, work)` 端口在文件打开成功后报告 `opened`、同步成功后报告 `synced`；Session 负责将正文事件计入 `partitionOpens`、`dataSyncs`。打开失败不计数，关闭失败不撤销已完成的同步计数。计数对象缺失或无效时明确拒绝，不以默认值修复。

引擎不定义业务集合、消息、生命周期、权限、附件归属或持久格式版本。Session 的帧与提交头格式继续由 Session Protocol 唯一定义；业务适配在 [Session Snapshot Store](../agent/src/session/partition-storage/session-snapshot-store.js) 和 [Journal Writer](../agent/src/session/partition-storage/journal-writer.js) 完成。

## 验证

```sh
npm run -w storage-protocol test
npm run -w storage-engine test
node scripts/run-with-isolated-tmp.mjs node --test agent/__tests__/session/storage-engine-extraction.test.js
```

命令从仓库根执行。引擎在会话中的读写、快照与恢复流程见[会话存储架构](../docs/session-storage-architecture.md)。
