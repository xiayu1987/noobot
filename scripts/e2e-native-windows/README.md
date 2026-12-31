# 原生 Windows 非性能 E2E

从仓库根目录用原生 Windows Node.js 运行。客户端、后端均由打包版 Electron 启动；MySQL 是专用测试容器。复用协议测试的 Electron fixture、`full` 套件、模型观测和会话清理报告器，单 worker、零重试，排除性能项目。

前置条件：安装仓库依赖和 MCP 测试服务依赖；Docker 可用且能够运行 `mysql:8.0`；所选模型在当前全局配置中已启用，模型地址引用当前工作区 `config-params.json`。

不指定模型时使用当前 `default_provider`。追加 `--model-alias <providers 中的键>` 可仅在隔离测试配置中指定默认模型，模型观测与配置审计使用同一选择。未配置或未启用的模型会在创建测试资源前报错。

先构建与源码一致的 Windows 解包程序：

```cmd
npm run -w client/windows build:win:dir
```

显式指定当前配置和打包程序的绝对路径：

```cmd
npm run e2e:native:windows -- --config "<当前 global.config.json 的绝对路径>" --executable "<仓库绝对路径>\client\windows\dist\win-unpacked\Noobot.exe"
```

默认调用 Windows `docker.exe`。使用 WSL 中的 Docker 时显式追加 `--wsl-distribution <发行版名称>`。脚本不自动选择发行版，也不切换 Docker 上下文。

`--list` 仅列出同一套件，不启动应用或创建测试资源；`--grep PBE-002` 可执行单项复验，状态文件会标明这是筛选运行。完整验收请勿传入 `--grep`。

脚本保留当前提供商、多模态和其他业务设置，在临时 profile 中隔离工作区、管理员和连接码，并复用 Docker 套件的隔离 MCP 与天气服务配置，指向同一回环测试服务器。模型地址参数仅改为转发至原上游的回环审计代理；共享此参数的模型仍使用同一上游。服务端口动态分配，MySQL 由 Docker 分配回环端口。打包模板内容必须与当前模板一致；结束时校验实际配置只发生上述隔离及桌面模板路径变化。

全量与筛选运行均在临时工作区应用与 Docker 全量套件相同的 Harness 轮次配置；其余运行参数保留。结束时审计桌面实际使用的参数文档，源工作区不写入测试参数。

进入套件启动阶段后，即使子进程启动失败、被信号终止或退出码非零，也会执行配置审计。`status.json` 的 `suiteError` 保留套件错误；`configuration-audit.json` 单独记录审计结果，失败时仅列出文件名与错误类别，不输出配置内容。`--list` 不读取或校验模型配置。

证据保存在每次运行独占的 `test-results/native-windows-e2e-<唯一后缀>/`（启动时输出 `RESULTS_DIR`）：`status.json`、`run.log`、`raw/`、`report/`、`model-proxy-logs/`、`configuration-audit.json`。测试失败和清理失败均返回非零退出码。结束时删除自建 MySQL 容器及临时 profile 中的全局配置、参数和测试用户配置，保留日志、会话及失败证据。不要把运行配置或凭据提交到仓库。
