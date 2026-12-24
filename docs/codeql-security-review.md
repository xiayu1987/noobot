# CodeQL 安全整改与审查记录

## 范围与状态

2026-12-24 基于工作树开展整改，基准提交为 `8cd751054c847511dcdaee5e4348ab250c7d33d0`。GitHub 原始清单包含 40 条未关闭告警。本地最终扫描使用 CodeQL CLI 2.27.7、`codeql/javascript-queries` 2.5.2 与 `javascript-security-extended.qls`，覆盖 4,311 个 JavaScript/TypeScript 文件和 4 个 GitHub Actions 文件。

最终扫描保留 30 条结果。按规则和文件对照，11 条原告警不再出现，29 条原告警仍出现，另有 1 条代理异常响应告警。不同扫描的数量差异不能视为 GitHub 已关闭数量。未提交、推送、发布或操作 GitHub 告警状态，未排除测试、降低扫描规则或放宽质量基线。

## 已实施的根因修复

| 原告警编号    | 涉及文件                                                                                     | 处理                                                                                       |
| ------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 88            | `plugin-protocol/src/manifest-node.js`                                                       | 清单及片段统一通过文件描述符校验和读取，禁止跟随末级符号链接，拒绝非普通文件               |
| 100           | `agent/src/tools/execution/runtime/transfer-workspace.js`                                    | 授权后打开文件，通过同一描述符校验类型、链接数和大小，有界读取并核对读取前后元数据         |
| 101           | `client/android/startup.mjs`                                                                 | 恢复请求通过同一描述符校验和读取，仅打开时 ENOENT 表示无请求，保留恢复失败后的审批重试语义 |
| 83、84        | `scripts/lib/isolated-tmp.mjs`                                                               | 锁文件合并为单次打开，创建权限 0600，保留所有者、链接数、权限及 inode 校验与描述符锁       |
| 104           | `client/noobot-chat/src/infrastructure/downloads/androidDownloads.js`                        | 原生端口握手同时检查 origin、source、消息标识、端口数量及本地主机，复用既有下载通道        |
| 92            | `client/android/check-termux.mjs`                                                            | 字面文本断言使用 includes，消除将文本解释为正则的路径                                      |
| 105、106、107 | `agent/__tests__/runtime/background-tasks.test.js`                                           | 固定子进程代码，模块地址及任务标识通过进程参数传递                                         |
| 79            | `client/noobot-chat/tests/e2e/protocol/specs/052-stop-delete-canonical-reproduction.spec.js` | 固定脚本代码，测试路径和超时以 JSON 夹具传递，每次测试使用独立临时目录                     |
| 同类问题排查  | `storage-engine/src/file-consolidation.js`                                                   | 合并片段通过同一描述符校验和读取，拒绝符号链接、硬链接和非普通文件                         |

相关回归覆盖授权期间替换符号链接或硬链接、空文件与二进制保真、清单和恢复请求类型、存储合并片段类型、原生消息握手及桥接令牌隔离。

## 生产与设备验证代码的保留结果

以下属于源码审查结论与后续处置依据。未在扫描器中压制结果，也未代替维护者执行风险接受。

| 原告警编号或新增项 | 文件与规则                                                                            | 代码证据及结论                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------ | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 91                 | `agent/src/tools/execution/runtime/transfer-worker.js` 的 `js/command-line-injection` | 该入口负责执行用户明确提供的完整 shell 命令。`script-tool.js` 在调用运行器前执行 confirmToolOperation，输入读取和输出写入分别传入授权契约。`transfer-runner.js` 仅监听 127.0.0.1，使用独立随机 bootstrap 和 session 令牌，worker、job、events 均限制单次领取。新增认证回归覆盖缺失或错误令牌、能力隔离及重复领取。审查结论为预期的受授权脚本执行。不能把本入口重新定义为任意参数拼接过滤器，也不能据此宣称 shell 是文件系统安全边界 |
| 108                | 同文件的 `js/http-to-file-access`                                                     | validateManifest 验证相对路径、禁止私有和点路径、拒绝重复项、验证编码与摘要并执行配额。文件写入新建私有 mkdtemp 工作目录，使用 wx。返回变更经 transfer-commit 的授权和提交链路处理。审查结论为协议规定的受校验文件传输                                                                                                                                                                                                              |
| 97                 | `client/android/device-tools.mjs` 的 `js/http-to-file-access`                         | saveReport 将设备数据序列化为 JSON，写入由本地 reportDirectory 创建的 build 子目录，文件名固定为 report.json。远端数据进入内容字段，审查未发现远端报告内容控制写入路径                                                                                                                                                                                                                                                              |
| 98、99             | `client/android/verify-agent.mjs` 的 `js/http-to-file-access`                         | 下载内容与本地 expectedContent 比较，再与工作区摘要核对。reportRoot 由本地 randomUUID 构造，下载文件名由 provider 与该 UUID 构造，verification.json 为固定文件名。设备内容作为验证产物保存，不作为路径或代码解释                                                                                                                                                                                                                    |
| 60                 | `service/services/auth-service.js` 的 `js/insufficient-password-hash`                 | API key 由 randomBytes(24) 签发，HMAC-SHA256 用于内存索引。入口未存储用户选择的密码，该用途不应改成密码派生流程。相关认证回归通过                                                                                                                                                                                                                                                                                                   |
| 61                 | `service/services/resource-access.js` 的 `js/insufficient-password-hash`              | HMAC-SHA256 用于资源票据签名，票据绑定 sessionId、target、expiresAt，验证签名后再解析并检查目标、有效期和会话。审查结论为签名用途被归入密码哈希规则                                                                                                                                                                                                                                                                                 |
| 新增               | `agent-proxy/src/http/http-proxy.js` 的 `js/xss-through-exception`                    | writeProxyError 统一输出 JSON，声明 application/json 并通过 buildSecurityHeaders 设置 nosniff。新增真实 HTTP 回归验证含脚本标签和换行的 detail 仍以 JSON 字段返回。审查结论为规则将响应正文视作 HTML，未发现此入口以 HTML 解释异常文本                                                                                                                                                                                              |
| 90                 | `rdp-client/src/security/ntlm-crypto.js` 的 `js/weak-cryptographic-algorithm`         | HMAC-MD5 属于当前 NTLM 协议实现，保留旧算法告警，未标记误报。传输层验证 CA 或独立配置的证书指纹、端点身份及有效期，delegate 拒绝未建立可信标记的 TLS socket。直接替换为 SHA-256 会破坏协议互通。消除此项需要决定是否移除内置 NTLM 并调整公开认证契约，当前未执行该破坏性变更                                                                                                                                                        |

## 测试文件结果逐项审查

以下 18 条 `js/file-system-race` 结果均处于测试夹具或断言流程。检查结果用于验证状态、时间戳或制造故障，未作为允许访问不可信路径的授权依据。测试临时目录属于运行该测试的账户。此判断不适用于被同一账户恶意修改的整个测试环境。

| 原告警编号 | 文件                                                                                           | 检查与后续操作的测试目的                                                 |
| ---------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| 64         | `agent/__tests__/session/execution-log-projection-reader.test.js`                              | 关闭原句柄并原子替换文件后重新打开，验证投影读取器识别新文件             |
| 75         | `agent/__tests__/session/partition-entity-directory-publication-faults.test.js`                | 读取 tail 大小用于故障断言，恢复后核对已提交前缀未变                     |
| 76         | `agent/__tests__/session/partition-independent-acceptance.test.js`                             | 捕获受测试目录的字节、mtime 和 inode，比较封存文件在追加及重开后保持不变 |
| 77         | `agent/__tests__/session/partition-journal.test.js`                                            | 验证截断后的长度，再主动破坏已知文件以验证损坏报告                       |
| 66         | `agent/__tests__/session/session-artifact-storage-optimization.test.js`                        | 验证读取量后主动写入坏 JSON，验证缓存失效和损坏报告                      |
| 67、68     | `agent/__tests__/session/session-repository-boundary.summaries.maintenance-and-repair.test.js` | 断言摘要文件不存在，再主动写入过期缓存并核对其内容保持原样               |
| 81         | `agent/__tests__/session/storage-engine-extraction.test.js`                                    | 重开恢复后分别检查文件长度与字节内容                                     |
| 86、87     | `client/noobot-chat/tests/unit/generate-frontend-plugin-entries.spec.js`                       | 断言未变更模块的 mtime 不变，再修改清单并核对重新生成的内容              |
| 69、70     | `runtime-events/__tests__/runtime-events.directory-retry.test.js`                              | 模拟目录同步失败，断言未创建文件，重试追加后验证内容及同步路径           |
| 78         | `runtime-events/__tests__/runtime-events.partition-location.test.js`                           | 断言旧格式文件不存在，再主动创建旧格式以验证格式拒绝                     |
| 71         | `runtime-events/__tests__/runtime-events.session-store-cache.test.js`                          | 保存 mtime，主动同长度改写并还原时间，验证缓存仍失效                     |
| 102        | `scripts/quality/android/coverage.test.mjs`                                                    | 首次配置流程前断言配置缺失，完成后主动修改配置并验证后续启动保留配置     |
| 103        | `service/__tests__/global-config-startup-upgrade.test.js`                                      | 断言恢复前文件缺失，在恢复回调中创建冲突文件，验证 EEXIST 并核对内容     |
| 89         | `service/__tests__/helpers/harness-runtime-params-probe.js`                                    | 断言延迟刷新尚无文件，触发容量刷新后读取并验证记录                       |
| 82         | `storage-engine/__tests__/text-file.test.js`                                                   | 断言已消费 append intent 被删除，再主动创建冲突 intent 验证拒绝及保留    |

原告警 93、94、95 对应 `scripts/quality/android/coverage.test.mjs` 的三条 `js/file-access-to-http`。测试读取由同一测试启动的 firstRun 写入的 ready 帧，将本地地址与 nonce 用于发送配置请求。数据流用于测试本地配置协议，未发现外部输入指定请求目的地。未为了消除结果而改变该测试的独立性。

## 验证与剩余边界

- 描述符读取、桥接、清单、合并、Android 与临时锁专项共 77 项通过。
- 代理 HTTP、认证、后台任务及脚本输出与权限专项共 82 项通过。
- 前端下载和插件入口共 17 项通过。
- 测试告警相关的会话、存储、事件与配置回归共 81 项通过。
- RDP 测试共 205 项，199 项通过，6 项跳过。跳过项和本地测试不能作为 Windows 端到端互通证据。
- PBE-052 两个固定脚本已单独执行，验证带引号和模板样式字符的路径按数据处理。未运行需要模型和完整浏览器服务的 PBE-052 端到端场景。
- Android 恢复请求的生产消费由 RuntimeService.booted 限制为单一 runtime，RETRY 通过终止旧进程重启。Main.retryStartup 使用 retrying 门控并原子发布审批文件。未向消费函数另加并发协议。任意调用者并发消费及同账户主动替换审批文件不在本次已验证范围。
- O_NOFOLLOW 约束末级路径，描述符读取保证校验与读取使用同一已打开文件。它不提供整条父目录的内核级路径隔离，父目录的对抗性替换与 Windows、Android 真机差异仍需独立验证。
- 下载握手的浏览器事件形态已做单元测试，Android WebView 真机尚未复验。
- Dependabot 尚未启用。先前 GitHub API 返回缺少 admin:repo_hook scope，未修改凭证或仓库设置。

最终复扫报告及源码哈希清单位于本地 `workspace/admin/runtime/ops_workdir/security-scan/final-results.sarif` 和 `final-source-manifest.json`。此审查文件创建于最终源码快照之后，未改变被扫描的运行时代码。
