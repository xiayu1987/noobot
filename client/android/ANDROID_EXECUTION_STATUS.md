# Android 脚本执行与后台运行进度

> 早期 PJZ110（Android 15）共存验收包为 `dev.noobot.mobile.adbtrial`，SHA-256 为 `ffd87ea068f3448718336e1a1140ce340408be7e578203056b31c047c4254320`。连接按钮文案在该次验收后更新。最新复核见下文，历史验收只说明当时的构建和配置。

## 三种主执行环境与独立设备能力

**Android 内置环境默认可用，无需预装额外工具。** 用户需要 Shell 时，可以选择 Ubuntu 或 Termux。两者独立启用，无需同时安装。

- **Android 内置（`android`）**。首次没有 `execution-provider` 文件时选用此环境。Noobot 使用随包提供的 Node.js 运行时和搜索资源。`search` 与 `execute_native_script` 分别按探测结果注册，内置环境不注册 `execute_script`。Python、Git、FFmpeg 等通用工具不属于内置环境的交付要求。
- **Ubuntu（`ubuntu`）**。界面根据 PRoot 和 loader 是否随包提供决定是否显示入口。安装时校验并展开 Ubuntu 基础镜像，通过 apt 安装或修复 Node.js、Bash 和 CA 证书。基础环境就绪后可从常用软件列表勾选安装或移除。清单以 `Ubuntu.OPTIONAL` 为准，状态从 dpkg 读取，支持手动刷新和操作后复核。已有软件保留，apt 可能连带安装必要依赖。安装后还需启用环境。卸载当前选中的 Ubuntu 会切回 Android 内置环境。
- **Termux（`termux`）**。用户单独安装 Termux，授予 `RUN_COMMAND` 权限。初始化脚本在 Termux 内检查并按需安装 Bash 和 Node.js，开启 `allow-external-apps`。连接检测通过后才能启用，其余工具由 Termux 环境管理。

**ADB Shell（独立设备能力，实验性）**。升级时旧的 `adb` 主环境一次性迁移为 `android`，保留配对身份。连接和断开均保留主环境。先点「开始配对」，再打开系统无线调试配对窗口，保持窗口打开并仅在 Noobot 通知栏回复六位码。通知等待 10 分钟，配对码有效期由系统决定。禁用通知时先引导用户开启通知。连接目标限定为本机回环地址。仅已连接且有权限时提供 `execute_adb_shell`。`execute_script` 由主环境独立决定。每条命令在手机上确认，确认窗口为 10 分钟，命令执行期限为 30 秒。结果不明时记录 `unknown`，禁止自动重派。

### ADB 真机验收

在 `client/android` 运行 `node verify-capabilities.mjs <android|termux|ubuntu> <online|offline>`。以下为通过报告的目录前缀。Termux → 内置 → Ubuntu 三次观测的连接会话一致。主动断开再连接后形成新会话。

| 主环境       | 在线       | 离线       | 普通 Shell |
| ------------ | ---------- | ---------- | ---------- |
| Android 内置 | `cd8b0dd1` | `73fc1dbf` | 无         |
| Termux       | `c6698f71` | `30608e64` | 有         |
| Ubuntu       | `50e65d4f` | `54dd836f` | 有         |

隔离测试包已连接并保持 ADB Shell 页面在前台时，运行 `python3 verify-adb-agent.py ubuntu` 或 `python3 verify-adb-agent.py termux`。主机脚本检查前台窗口和本次随机标记的完整 `printf` 命令，仅点击一次。运行期间保持设备解锁且不操作界面。`gpt_6_2_sol` 自动验收报告 `fa9a6c1d` 和 `85171d0b` 均记录两种 Shell 各调用一次、基础原生脚本通过和 20 字节附件校验成功。浏览器、文档和媒体扩展仍未开放。

工具回归覆盖成功、非零退出、取消清理和断连。调用方取消收到 `AbortError`，断连结果不明返回 `ADB_RESULT_UNKNOWN`。手机端通过撤销 `.pending` 文件模拟调用方取消。确认前撤销返回 `adb_not_approved` 并保持连接。实测 `sleep 23` 启动后撤销，2.3 秒后未见该进程，连接已断开，状态为 `unknown`。执行 `sleep 45` 时，从首次观察到进程至超时记录相隔 29.361 秒，连接断开，进程消失，状态同为 `unknown`。三次重放均保持原终态。这些测试不能证明所有子进程都已终止或已有副作用被撤销。

执行中关闭系统无线调试仍待验证。系统撤销后的拒连和身份轮换结果见下方无线调试发布前检查。

环境选择与执行授权分别判断。Ubuntu 和 ADB Shell 要求超级管理员身份。沙箱执行视图下不开放这些设备 Shell。切换环境不会改变用户权限。

### 原生脚本与依赖

Android 端按子进程和 IPC 检测结果开放 `execute_native_script` 基础能力。当前 Android 运行时关闭三个扩展。Ubuntu 软件列表包含 FFmpeg 和 LibreOffice Writer、Calc、Impress，安装后需在 Ubuntu 环境单独验证。跨环境文件交换、浏览器运行时与扩展调用尚未通过手机验收。主机端分别用离线页面标题、文本转 PDF 和 WAV 生成与解析检查扩展，结果仅适用于执行探测的进程环境。

### 无线调试发布前检查

`prepare-adb.py` 校验 libadb-android 3.1.1 源码摘要并为每次连接独立初始化 TLS 上下文。配对使用 SPAKE2 和 TLS 导出材料。配对和调试服务分别建立 TLS 连接。首次配对成功且没有已存指纹时，调试连接通过本机 Shell 的 Binder 挑战应答后，当前会话才可提交调试服务的 SPKI SHA-256。后续连接校验已存指纹。仅有本地密钥时禁止直接重连。

2026-12-19，PJZ110 隔离包 `dev.noobot.mobile.revcheck` 已有 32 字节指纹。保存的身份两次建立在线会话，两次执行桥会话的摘要不同，主环境均为 `android`。中间有一次 Shell 身份证明失败，手动重试成功，偶发失败原因待定位。仪器测试启动前台服务并等待本次更新的 `adbReady=true` 和非空会话。单凭指纹文件无法证明在线。

从无线调试设置对该隔离包执行「取消保存」后，两次使用原身份连接均失败。设备时间 10:48:53 和 10:49:21 的 adbd 服务端日志均为 `CERTIFICATE_VERIFY_FAILED`，执行桥持续更新、`adbReady=false`、会话为空。本地指纹文件摘要保持不变，撤销测试期间 adbd PID 为 16000。

随后通过 USB 重启 adbd，PID 从 16000 变为 5529。10:55:06 旧身份重连时服务端记录 `SSLV3_ALERT_CERTIFICATE_UNKNOWN`，桥状态仍离线，旧指纹文件摘要不变。删除隔离包本地密钥并通过通知栏重新配对后，指纹文件摘要发生变化。首次连接及随后复用新身份连接均取得 `adbReady=true`，两次会话的摘要不同，主环境保持 `android`。仪器测试结束后进程退出，普通启动时桥状态为离线。该记录验证显式重连，未验证自动重连。

自然回收观察使用已完成初始化的 `adbtrial` 旧包（APK SHA-256 前缀 `ffd87ea068f3`，Termux）。`revcheck` 尚处于首次配置阶段，根路径返回 HTTP 403。观察前 `adbtrial` 曾被冻结，打开应用后 HTTP 预检通过，再退至后台。冻结本身不计为低内存退出。

`verify-recovery.mjs <provider> low-memory` 最多观察八小时，以新增的同一 Runtime PID 的系统 `reason=3` 退出记录为依据，随后校验新 PID、HTTP、前台服务和心跳。耗时从发现记录起算。观察期间应保留无人操作证据。SIGKILL 不能替代自然回收。`verify-background.mjs <provider> sleep 30m` 同样支持 `2h`、`8h`。默认仅检查稳定性，不采集电池数据。

耗电专项使用 `node verify-background.mjs android sleep 30m --battery`。先确认主机已通过无线链路连接测试机。预检要求系统报告正在放电，采样期间任何外接电源、无效电荷计或非正放电差值均会使专项失败。`stabilityPassed` 只记录任务和心跳连续性。PJZ110 在 USB 供电时已验证预检拒绝，未进入锁屏测试。对照组需保持相同屏幕状态、网络和采样频率。

[AOSP adbd](https://android.googlesource.com/platform/packages/modules/adb/+/refs/heads/main/daemon/auth.cpp) 在进程内复用生成的 RSA 密钥。守护进程重启后可能需要重新核验服务端公钥。遇到指纹变化应停止连接，不能依据端口、配对 GUID 或本次未验证的握手自动更新指纹。配对码仅在通知栏输入。

当前配对使用 libadb-android 3.1.1 的 Apache-2.0 选项和私有静态链接的 BoringSSL libcrypto，保留 Conscrypt 2.5.3、Bouncy Castle 1.87。`pairing_crypto.py` 固定源码提交和 SHA-256，首次构建下载归档；离线可预置 `build/adb-compliance/boringssl.zip`。更新版本时用 `adb-notices.py` 重新生成声明。历史 LGPL 替换构建说明只适用于旧版。上文旧实现的系统配对证据不能代替新实现与 adbd 的互操作验收。

## 总览

| 领域                    | 当前状态       | 说明                                                                       |
| ----------------------- | -------------- | -------------------------------------------------------------------------- |
| Android APK 构建与安装  | 已验证         | JDK 17 环境下 `lintDebug`、`assembleDebug` 成功；签名有效并已安装真机。    |
| Android 内置环境        | 默认选择已核对 | 待在未安装 Ubuntu 和 Termux 的设备上独立验收。                             |
| Ubuntu 执行后端         | 有条件通过     | 显式允许后台运行时通过 5 分钟验收。                                        |
| Termux 执行后端         | 前台专项 5/5   | 显式允许后台运行时通过 5 分钟验收。                                        |
| 内置 Node.js ARM64 资源 | 已接入         | `android-resource/node` 构建并验收 libnode，Noobot 校验并打包发布产物。    |
| Agent 真机验收          | 内置环境通过   | 临时使用 `gpt_6_2_sol` 完成写入、读取、搜索及附件下载，已恢复设备原配置。  |
| 整机重启后终态恢复      | 2/2 通过       | 成功和失败任务摘要一致，显式重开后内置环境及 HTTP 就绪。                   |
| 任务进程重启恢复        | 部分通过       | 显式重开后能力一致，后台 SIGKILL 后未在验收时限内自动恢复。                |
| 亮屏退至桌面及内置锁屏  | 有条件通过     | 默认策略下旧版发生冻结。新版显式允许后台运行时通过，待同版本默认策略对照。 |

## 当前验收入口与结果

### 2026-12-19 工作区复核

设备为 PJZ110、Android 15，本轮通过 `ANDROID_SERIAL` 固定 USB 连接的目标设备。最新安装包为 `dev.noobot.mobile.review54dcc4`，APK SHA-256 为 `0c722680034202d93e4826eac9e92e6cd4f80bb6ed043efe0f1e3a0d47ab4876`。原生门禁重建 APK 后已更新同一测试包并保留应用数据，再通过摘要校验。

- `npm test` 完整执行通过，质量门禁 52/52 通过，前端生产构建通过。Android 原生门禁通过，包含 Lint、APK 构建和 11 项单元测试。Android 源码覆盖测试重新执行 13/13 通过。
- 最新 APK 的 `verify-runtime.mjs` 8 项全部通过。覆盖安装包一致性、UI 进程终止后的运行时存活、UI 重连、运行时重启后的新地址渲染、真实通知按钮停止与唤醒锁释放、显式重开、非法请求拒绝与任务终态恢复，以及五分钟后台执行桥连续性。报告为 `build/runtime-verification-8e1e19c7-a5c2-462f-8d88-0e57730e1cb7/report.json`。前一轮宿主被 300 秒上限中断，未计为通过，完整复测未缩短观测时长。
- **同包无人值守恢复：开启厂商后台自启动后连续两次通过。** 设备上已无目标包时重新安装上述 APK，经首次设置页面完成初始化。初始化前 `first-run.mjs` 只接受符合协议的 `POST /setup`，HTTP 403 的预检未注入信号，不计入对照。两组均为内置环境，`RUN_ANY_IN_BACKGROUND` 均为 `No operations. Default mode: allow`。
- Oplus 自启动页「Noobot 本地版」显示「后台自启动已禁止」时，SIGKILL 后系统记录 `prevent restart service`，90 秒内未恢复（`build/recovery-verification-f3db412d-b16a-4a30-9cad-3ea1cb049160/report.json`）。通过该页切换并确认「后台自启动」「开启」后，系统分别安排 1000、4000 ms 后重启。未启动 Activity，PID 19627 → 19873 → 20151，分别在 5110、8100 ms 内验证前台服务、执行环境、心跳推进与 HTTP 就绪。报告：`build/recovery-verification-f1cc5832-4fdb-495c-ad73-4805b57f40c4/report.json`、`build/recovery-verification-213af8c7-f117-4863-831f-a776dba7d1aa/report.json`。仅验证 SIGKILL，不代表自然低内存回收。
- 重装前的历史样本：`09ea8bee`、`a73c01a6`、`d38054cb` 三份恢复报告均记录系统阻止重启，`b3ef96aa` 因数据目录不可访问而中断。彼时未核实厂商开关，数据库快照不能证明切换生效或已恢复原状。下文 `policy7f3` 是不同包，不计入当前包验收。
- 随后显式重开恢复专项通过，报告为 `build/recovery-verification-5028d4d9-9647-4c78-b442-d6fdd2ea7601/report.json`。重启前后均为内置环境，普通 Shell 和 ADB Shell 均未开放，搜索与原生脚本基础能力可用，三个扩展均未开放。测试结束时运行时和执行桥已恢复就绪。
- 五分钟通过结果仅覆盖本机现有后台策略。此前同包后台任务报告 `build/background-verification-a5cded40-8d0c-45f6-a845-2f3f4ba21e4a/report.json` 记录 `RUN_ANY_IN_BACKGROUND: allow`、`exempt=false` 和省电模式关闭，但其 APK 摘要不同，不能替代最新 APK 的专项任务验收。纯净设备、自然低内存回收、长时锁屏和耗电专项仍按下方未完成清单跟踪。

### 验收入口及历史观测

- PJZ110，Android 15，测试 APK SHA-256 `aa3f9742cb12507ed88e7f9f31feb170f4830cd168915106a16ad67528810d50`。Ubuntu 前台短命令退出码为 0，`ubuntu home` 退至桌面后检测到冻结。
- 通过系统授权界面授予 Termux 命令权限。Bash 和 Node.js 检查成功，界面从内置环境切换至 Termux，能力探测确认 Shell、搜索和原生脚本可用。`verify-termux.mjs` 通过 APK 内的 Node.js 和正式执行桥运行 `check-termux.mjs`，真机通过文件提交、非零退出回滚、10 MiB 输出、超时和取消。该组用例使用 Termux 中的 Python，不要求 Android 内置环境提供 Python。`termux home` 检测到冻结，探针提前退出，未获得长任务成功结果。
- 切回内置环境后执行 `android sleep`。19:19:11 设备日志显示 `OplusHansManager` 在 `LcdOff` 场景冻结测试 UID 10404，包含运行进程 PID 9813。随后前台服务和该进程的部分唤醒锁仍在系统列表中。独立探针经过 300086 毫秒完成文件读取，收集结果时运行进程仍被冻结，心跳年龄为 298085 毫秒，连续性验收失败。系统省电模式关闭，应用未获电池优化豁免，哪些设置可改变冻结行为待对照验证。
- 长任务验收的外部超时须覆盖 APK 校验、服务启动、5 分钟执行及结果收集。观测失败且探针仍在执行时先保存 `taskPending=true` 的失败报告，探针结束后补齐最终结果。
- `npm run check:android-source` 包含心跳连续性回归。原生 `ExecutionSelectionTest` 实际执行 4 项，覆盖首次选择、双向切换持久化、损坏数据和替换失败清理。涉及 Ubuntu 的切换组合及重启持久化仍需完整真机验收。
- 历史验收：切回内置环境后文件读写及搜索成功，当时的探测结果为 `shell=false`、`search=true`、`nativeScript=true`。当前复测须显式指定 ADB 连接预期，命令见上文。设备已安装并授权 Termux，仍需纯净设备验收。
- `npm run test:android-recovery -- android` 通过。终止专用运行时并显式重开后，PID 改变，新的心跳、环境和能力通过核对。选择 `termux` 时另测迟到回调与防重放。该脚本会中断运行时，仅限测试实例。
- 运行 `npm run test:android-background -- android sleep 30m`，场景可选 `home` 或 `sleep`，时长可选 `5m`（默认）、`30m`、`2h` 或 `8h`。默认检查任务与心跳连续性，传入 `--battery` 才采集并校验电池放电数据。持续采样和 USB 供电影响结果，不能据此计算应用独立耗电。内置环境的设备侧探针定时读文件，Ubuntu 与 Termux 调用对应执行器。ADB Shell 是独立设备能力，使用 `verify-capabilities.mjs` 和 `verify-adb-agent.py` 验收。长时各档尚未完成实测。
- `npm run test:android-builtin`、`npm run test:android-ubuntu`、`npm run test:android-termux` 需要对应环境就绪及可用的默认对话模型。能力探测无法证明 Agent 工具注册、调用和附件交付成功。

## 历史构建与专项验证记录

### 构建及运行时资源

- Android 工程使用 JDK 17 执行真实 `lintDebug` 与 `assembleDebug`，两项成功；APK 签名校验有效，并已安装到已连接的 Android 真机。
- Gradle 构建任务已接入运行时资源准备、CMake/打包依赖及 Lint 任务依赖，避免 Lint 使用尚未准备的资源。
- `client/android/prepare-runtime.py` 准备固定的 Node.js 24.20.0 Android ARM64 资源，检查归档摘要及平台/版本元数据；首次获取、缓存复用和损坏缓存重新获取已有验证记录。
- 上述校验验证的是已固定资源与其发布摘要的一致性；它不是独立签名验证，也不代表已经实现上游新版本自动发现或自动升级。

### 执行与真机验收

- Termux 执行、工作副本传入/结果提交、超时与取消等已有专项真机验收记录；Termux 工作空间及提交回滚相关定向测试 11/11 通过。
- 工具回归记录为 493 项、481 通过、12 跳过、0 失败。跳过项仍不属于已验证覆盖范围。
- 新版 APK 上使用 GPT‑6.2‑Sol 完成两次 Agent 验收；记录包含脚本/原生脚本调用、工作空间读写、搜索及附件下载，`nativeVerified=true`，下载产物 20 字节。第二次记录有一次可恢复工具错误，最终验收成功。
- 新版 APK 的任务重启恢复专项 5/5 通过，覆盖运行中任务在恢复后标记为未知、迟到回调/完成结果读取、重复任务标识防重放等场景。该专项不证明执行中的 Worker 能跨 Noobot 进程完整续跑。
- 服务端与 Agent 代理已由独立 Android Runtime Service 承载，Activity 生命周期与服务执行解耦；具备任务状态持久化及恢复查询的实现和专项验证记录。

## 部分完成及仍有边界的事项

- Termux 后端有可用实现，但 Termux 是单独应用与权限域，不是 Android 安全沙箱。脚本可能访问 Termux 自身可访问的数据；启用时需向用户明确说明权限边界。
- 工作空间采用任务级副本/提交路径，不意味着完整实时共享文件系统。并发修改需依靠版本冲突检查；不应静默覆盖。
- PJZ110 亮屏退至桌面实测失败。系统日志记录 `OplusHansManager` 在 `scene: LcdOn` 冻结测试应用的 UID，运行进程仍属于前台服务，`cgroup.events` 显示 `frozen 1`，按设备时间校验的执行桥心跳过期。回到前台后同一进程变为 `frozen 0`，心跳恢复。具体触发设置待验证。
- `npm run test:android-device` 先比对调试构建与已安装 APK 的 SHA-256，再验证运行时。复测时同步保存系统冻结日志，按应用 UID、运行进程 PID 和心跳时间对照。前台恢复不能计为后台连续运行通过。
- 旧版/早期锁屏记录曾显示任务最终返回成功，但心跳有停顿，不能视为连续可靠运行。之后一份约 30 分钟记录也存在采样空档；报告中的电池策略条件描述与实际调整存在不一致。应保留为历史观测，不纳入新版 APK 锁屏通过结论。
- `verify-agent.mjs` 的就绪检查包含进程存活和 HTTP 探测，避免单凭旧 `ready` 文件判断服务就绪。

### PJZ110 后台策略对照（Android 15）

同一测试 APK（SHA-256 `aa3f9742cb12507ed88e7f9f31feb170f4830cd168915106a16ad67528810d50`）在默认允许后台运行、无电池优化豁免时，三个场景均检测到冻结。选择「不限制后台行为」后，报告记录 `RUN_ANY_IN_BACKGROUND: allow` 和 `exempt=true`，系统省电模式关闭。以下为该条件下各一次通过的记录。

| 场景               |   任务耗时 |   连续观测 | 最大采样间隔 | 最大心跳年龄 |
| ------------------ | ---------: | ---------: | -----------: | -----------: |
| Ubuntu 退至桌面    | 300.344 秒 | 304.350 秒 |      2280 ms |       258 ms |
| Termux 退至桌面    | 300.510 秒 | 302.393 秒 |      2270 ms |       256 ms |
| 内置环境锁屏读文件 | 300.093 秒 | 302.991 秒 |      2287 ms |       261 ms |

三次均未采样到冻结。两项系统状态同时变化，尚未证明单独豁免即可避免冻结。

### 新版 APK 复验（PJZ110，Android 15）

安装包和本地 APK 的 SHA-256 均为 `ab4559a114840818246ac6c8bc85c364beda09c00d7800cb2001555a90bb0a40`。执行环境页显示 Android 电池优化生效，点击设置入口打开了对应应用详情，返回后显示与系统一致。厂商耗电管理页同时显示「允许应用后台行为」已开启、耗电异常优化为「不优化」。`PowerManager.isIgnoringBatteryOptimizations` 仅反映 Android 电池优化豁免状态。

三项报告均记录 `RUN_ANY_IN_BACKGROUND: allow`、`exempt=false`、系统省电模式关闭。每项通过一次，运行进程 PID 13239，未采样到冻结。

| 场景               |   任务耗时 |   连续观测 | 最大采样间隔 | 最大心跳年龄 |
| ------------------ | ---------: | ---------: | -----------: | -----------: |
| Ubuntu 退至桌面    | 300.256 秒 | 303.726 秒 |      2279 ms |       257 ms |
| Termux 退至桌面    | 300.503 秒 | 303.697 秒 |      2265 ms |       261 ms |
| 内置环境锁屏读文件 | 300.094 秒 | 302.206 秒 |      2288 ms |       261 ms |

本轮在无 Android 电池优化豁免时通过。旧版和新版 APK 不同，不能据此确定厂商冻结的唯一触发条件。已切回内置环境，后台运行仍为显式允许，尚未恢复初始的 `No operations. Default mode: allow`。待恢复并核实原策略后，在同一新版 APK 上复测默认条件。宿主进程超时需覆盖启动、五分钟任务和结果收集，本轮使用 450 秒上限。Ubuntu 首次未确认切换及一次宿主超时均未计入通过结果。

### 同一隔离包的后台运行与自启动对照（PJZ110，Android 15）

隔离包 `dev.noobot.mobile.policy7f3` 的 APK SHA-256 为 `63f25023d7df12db0d5b543559ce5a3a5fbe3a8326b6ab26d43c1541b1375209`。以下两组实验分别观察服务重启和运行中冻结。

- 自启动关闭时，注入 SIGKILL 后系统记录 `prevent restart service`，恢复超时。开启自启动后，系统两次分别安排在 1000 ms 和 4000 ms 后重启服务。未打开 Activity，在 5116 ms 和 8107 ms 内分别确认新 PID、前台服务、心跳和 HTTP 就绪。自然低内存回收仍待验证。
- 自启动保持开启，内置环境亮屏退至桌面，两次均为 PID 14992，系统省电模式与电池优化豁免均关闭。初始 `No operations. Default mode: allow` 下，最后正常观测时间为 51.080 秒，随后检测到冻结。报告记录 `taskPending=true`，宿主超时，任务终态未知。
- 在厂商耗电管理中允许后台行为，移除同时新增的电池优化豁免后，`RUN_ANY_IN_BACKGROUND: allow`。读文件任务耗时 300.027 秒，连续观测 301.914 秒，137 个采样点均保持前台服务，最大心跳年龄 257 ms，最大采样间隔 2277 ms。该结果仅覆盖本机这组设置，不能单独归因于 AppOps 字段。原包 `dev.noobot.mobile.review54dcc4` 当时为显式允许，重装后的状态见上方同包对照。

## 未完成或待验证事项

### 分环境验收

- [ ] Android 内置。全新安装后直接启动，不安装 Ubuntu 或 Termux。验证工作空间读写、搜索及原生脚本，核对工具列表中没有 `execute_script`。切回内置环境后复查同一组能力。
- [x] Ubuntu 带资源构建。`UbuntuLifecycle` 在隔离包 `dev.noobot.mobile.lifecycle` 验证安装、启用、升级和卸载。安装与升级后各核对 105 个包。
- [ ] Ubuntu 无资源构建单独验证。用 `verify-ubuntu.mjs` 核对命令结果、工作副本提交、失败回滚、取消和超时。单独记录扩展包与联网测试结果，避免用 pip、npm 测试判定基础环境是否就绪。
- [x] Termux。已安装且完成初始化的设备通过授权、连接检测、启用、前台专项和切回内置环境验收。
- [ ] Termux。补测未安装、拒绝授权、首次初始化和运行中撤销权限。
- [ ] 切换与重启。逐次比对界面选择、持久化值、执行桥状态和 Agent 实际工具列表。验证权限不足、心跳过期和环境不可用时不会改用其他后端执行命令。

### 后台任务与恢复

- Ubuntu、Termux 和锁屏连续运行各验收 5 分钟。时长由 `ANDROID_VERIFICATION_TIME.backgroundMs` 统一指定。分别启用目标环境后运行 `npm run test:android-background -- ubuntu home`、`npm run test:android-background -- termux home` 和 `npm run test:android-background -- android sleep`。记录输出、任务状态、心跳和设备策略，冻结、采样中断或未满时长均不能通过。
- `npm run test:android-recovery -- android unattended` 对已在后台运行的调试包注入 SIGKILL，全程不启动 Activity。检查新 PID、前台服务、执行环境、心跳推进和 HTTP 就绪。报告保留注入方式、设备时间、初始 PID 及匹配的系统事件。PJZ110 原包曾记录 `am_proc_died` 和 `am_foreground_service_stop`，90 秒内未恢复。隔离包结果见上方自启动对照。
- PJZ110 上完整调试包 SHA-256 为 `e5028ebeea1bee06c5d371d81a65f7b4f00594b000ca04b76e1cd6506283fd3e`。`npm run test:android-recovery -- termux` 的 8 项检查通过。历史记录中发现 13 条退出码为 0、`errmsg` 为 JSON null 的失败记录。修复后，真实回调退出码 0 和 7 分别写入 `completed` 和 `failed`。未改写历史记录。
- 同一 APK 切回内置环境后保存两种终态的重启前快照。无人干预复测中，PID 17560 的退出记录为 `SIGNALED`、信号 9、`exit_self_18388_10404`，前台服务停止，未观测到重调度。显式重开后 PID 21699 的 HTTP 探测通过，两份任务状态和结果摘要均保持一致。
- APK `e5028ebeea1bee06c5d371d81a65f7b4f00594b000ca04b76e1cd6506283fd3e` 使用当前 Noobot 的 `gpt-6.2-sol` 完成内置环境 Agent 验收。3 次工具调用成功，下载的 20 字节附件与预期内容一致。未启用原生脚本专项。恢复原模型配置并逐字节核对后重启 PJZ110，启动标识变化，设备和 APK 一致。`completed` 和 `failed` 各一项均通过 `after-boot` 校验。
- 已通过真实通知按钮停止、释放唤醒锁及显式重开验证。`dev.noobot.mobile.review54dcc4` 在系统对话框拒绝通知后，两次采样均为 `granted=false`，前台服务运行，PID 21447 保持不变，心跳推进且 HTTP 探测通过。测试后已恢复通知权限。
- 用 `npm run test:android-recovery -- android before-boot <任务标识>` 记录终态任务。设备重启并解锁后运行 `npm run test:android-recovery -- android after-boot <报告路径>`。校验设备、APK、启动标识变化、任务状态及结果摘要，并在显式打开应用后复核执行环境和 HTTP 就绪。该项不验证开机自启动。
- 明确完整 Worker 跨 Noobot 进程的恢复能力边界。重启后不得自动重放可能产生外部副作用的命令；现有已通过测试的是防重放与状态恢复，不是任意 Worker 的透明续跑。
- 补充厂商省电策略、Doze/锁屏、任务超时、取消、设备重启等条件矩阵，并记录耗电和资源上限。

### 运行时资产维护（独立于三种环境的功能验收）

- `prepare-search.py` 已固定 ripgrep 与 PCRE2 的来源、版本和摘要。复核发布包中的许可证、更新流程及目标设备上的实际搜索结果。构建时使用 Termux 软件源无需用户安装 Termux。

### 工具能力、安全与发布

- `execute_native_script` 的浏览器、文档、媒体等扩展能力须按接口逐项验收，不能仅凭 Node.js 可执行就宣称全部支持。
- 完成任务输入/输出配额、静态排除文件范围、隐藏文件语义、链接处理、提交失败清理、跨进程传输和并发冲突的安全审查。
- 完成原生依赖许可证清单与发布审查，以及桌面端全仓回归和最终 APK 的完整回归。

## 关键文件

- [MainCompose.kt](app/src/main/java/dev/noobot/mobile/MainCompose.kt)、[Ubuntu.java](app/src/main/java/dev/noobot/mobile/Ubuntu.java)、[TermuxSetup.kt](app/src/main/java/dev/noobot/mobile/TermuxSetup.kt) 和 [termux-init.sh](app/src/main/assets/termux-init.sh) 负责环境入口、选择与初始化。
- [ExecutionBridge.java](app/src/main/java/dev/noobot/mobile/ExecutionBridge.java) 发布状态，[execution-runtime.js](../../agent/src/tools/execution/runtime/execution-runtime.js) 探测能力，[工具注册入口](../../agent/src/tools/index.js) 和 [script-tool.js](../../agent/src/tools/execution/script-tool.js) 决定工具可用性。
- `client/android/app/build.gradle`：Android 构建与运行时准备任务依赖。
- `client/android/prepare-runtime.py`：固定版本 Node.js Android ARM64 资源准备与校验。
- `client/android/verify-agent.mjs`：GPT 模型 Agent 真机验收脚本及运行时就绪检查。
- `client/android/verify-recovery.mjs`：任务重启恢复验收脚本。
- `client/android/verify-background.mjs`：后台/锁屏任务观测脚本。
- `client/android/app/src/main/java/dev/noobot/mobile/RuntimeService.java`：Android 运行时服务与后台生命周期逻辑。

## 建议执行顺序

1. 先验收 Android 内置环境，再分别验收 Ubuntu、Termux 和环境切换。
2. 在同一版本 APK 上复测亮屏后台冻结，随后验证锁屏长任务、通知操作和进程恢复。报告注明所选环境与系统设置。
3. 完成安全、许可证及发布回归。单独跟踪运行时资产维护进度。
