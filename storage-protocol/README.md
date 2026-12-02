# @noobot/storage-protocol

通用存储端口及输入约束的唯一契约定义。实现由 Storage Engine 提供，调用方负责领域身份、权限、格式、编解码和错误语义。

## 分批读取契约

`requireStorageReadBatches` 验证 `entries` 为数组、`concurrency` 为正安全整数，并要求显式提供 `read(entry)` 与 `accept(values)`。引擎的 `readStorageBatches` 按输入顺序分批，每批最多启动 `concurrency` 个读取；同步抛错与异步拒绝均进入同一排空流程。本批全部结束后，按输入顺序传播第一个读取错误；失败批次不调用 `accept`，也不启动后续批次。

本批读取全部成功才按输入顺序调用一次 `accept(values)`，并等待其完成再启动下一批。`accept` 的错误直接传播；引擎不回滚领域回调已经完成的变更。空数组仍验证完整契约，但不读取或调用 `accept`。调用方负责快照、句柄作用域、预算及结果校验，引擎不重试、不增加缓存、不执行额外文件操作。

## 有序树读取契约

`requireStorageOrderedTree` 要求显式提供以下端口，不补齐缺失操作：

| 端口                                        | 职责                                                     |
| ------------------------------------------- | -------------------------------------------------------- |
| `readNode(context, position)`               | 在调用方的快照、预算和资源作用域内读取页面               |
| `validateNode(node, description)`           | 校验页面格式、层级、父节点声明的边界及领域摘要；失败抛错 |
| `describeChild(node, entry)`                | 返回子页描述，包含 `position`，以及校验所需的领域元数据  |
| `shouldDescend(context, node, slot, query)` | 决定点查是否进入已定位分支；返回布尔值                   |
| `readConcurrency(context)`                  | 每次点查取得当前并发上限；返回正安全整数                 |
| `error(message)`                            | 构造结构冲突错误                                         |

节点采用 `level` 和按字符串键严格递增的 `entries`。`level === 0` 是叶页，其条目为 `[key, value]`；分支条目的第一个元素是子树最大键，其余内容由调用方解释。`validateNode` 必须验证这些节点不变量和描述中的父子约束；根描述由调用方明确提供。磁盘格式及树布局版本仍归领域协议所有，引擎不另设编码。

`lookup(context, root, queries, results)` 接受 `[searchKey, resultKey]` 查询，将命中的值写入调用方的 `Map`，未命中项保持原状，不推断缺失值。相同分支内查询合并为一次子页读取，每层按并发上限分批；已启动批次全部结束后传播首个错误，失败不启动后续批次。

`visitRanges(context, root, ranges, acceptLeaf)` 接受字符串键的半开范围 `{ start, end }`；范围校验由 `requireStorageKeyRanges` 定义。引擎裁剪不相交分支、拒绝重叠子页，并按键顺序串行等待 `acceptLeaf(node)`。回调接收整张候选叶页，负责领域过滤；边缘叶页可能包含范围外的键，调用方不得把候选页等同于精确匹配结果。范围遍历不使用点查的 `shouldDescend` 裁剪规则。

`root === null`、空查询或空范围不触发页面读取。所有页面读取继续使用调用方的资源作用域、预算和缓存；引擎不扫描文件、不创建第二份根或发布状态。

## 事务记录存储契约

`withRecordStore(root, { lock, initialize, writable }, run)` 提供领域无关的异步键值存储。`initialize` 仅用于尚未发布的空目录，显式声明集合名；领域负责其目录发布和升级。集合名、键、记录、提交头及意图格式由 `record-store.js` 统一验证。

作用域内提供 `get(collection, key)`、`entries(collection)` 和 `commit(mutations)`。点查只读取目标记录，不枚举集合；未命中返回 `null`。枚举按首次插入位置排序，替换不改变位置。提交接受 `insert`、`replace`、`delete`，一个提交不得重复操作同一键；插入要求键不存在，替换和删除要求键存在。领域索引以同一提交中的普通记录表示，其唯一性由插入约束保证，不由引擎猜测领域字段。

所有进程使用同一规范化目录描述符锁；同一作用域内并发操作按调用顺序执行。调用方必须等待发起的操作，作用域退出前排空队列，退出后端口失效。`writable: false` 禁止业务提交，但仍在读取前完成持久化意图恢复，绝不暴露半提交状态。

持久化意图是提交决定，记录文件是其物化结果；先持久化意图，再写入并同步记录及提交头，最后退役意图。意图发布后的故障返回 `StorageRecordCommitUncertain`，本作用域不再接受业务操作；重新打开时幂等重放，不能把不确定提交当作已回滚。冲突在意图发布前拒绝，不产生部分写入。领域负责业务身份、内容文件发布、归属校验及错误映射，引擎不依赖 Session、附件或插件内部实现。
