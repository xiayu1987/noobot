<div align="center">

<h1><img src="./docs/assets/noobot-banner.png" width="100%" alt="Noobot 菜鸟机器人 — Android、桌面与 Web 端 AI 工作空间" /></h1>

**你的模型，你的终端，你的 AI 工作空间。**

把表格变成报告，在手机上运行 Ubuntu，或在对话里导演一段 3D 动画。

**[↓ 下载客户端](https://github.com/xiayu1987/noobot/releases/latest)** · [Android](#android) · [3D 演示](#像素动画) · [选安装包](#获取-noobot) · [自托管](#快速开始) · [文档](./docs/README.md) · [English](./README.md)

[![Release](https://img.shields.io/github/v/release/xiayu1987/noobot?labelColor=101d34&color=51f6cf)](https://github.com/xiayu1987/noobot/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/xiayu1987/noobot/total?labelColor=101d34&color=85baff)](https://github.com/xiayu1987/noobot/releases)
[![Stars](https://img.shields.io/github/stars/xiayu1987/noobot?labelColor=101d34&color=51f6cf)](https://github.com/xiayu1987/noobot/stargazers)
[![Quality Checks](https://github.com/xiayu1987/noobot/actions/workflows/quality-checks.yml/badge.svg)](https://github.com/xiayu1987/noobot/actions/workflows/quality-checks.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-85baff?labelColor=101d34)](./LICENSE)

</div>

![](./docs/assets/rail-workspace.png)

## 从一份表格到一份报告

> 核对这份持仓表，算出每只股票的占比，把分析结果整理成一份可下载的报告。

把 `portfolio.csv` 拖进对话，查看工具调用，核对 **12,000 美元**的持仓总额，再下载 Markdown 报告。

![Noobot 使用工具分析虚构股票组合](./docs/assets/noobot-tool-workflow-v2.gif)

<details>
<summary>查看分析结果与报告附件</summary>

![Noobot 完成虚构股票组合分析](./docs/assets/noobot-agent-workspace.png)

</details>

![](./docs/assets/rail-android.png)

## Android

**手机里既有对话窗口，也有 Linux 终端。** 无需另搭 Noobot 服务器。

`CHAT` 把 900 美元的周末预算分给住宿、餐饮和娱乐。

`SHELL` 从 Android 内置环境切换到 Ubuntu（PRoot），查看系统版本与处理器架构。

<p align="center">
  <img src="./docs/assets/noobot-android.gif" width="320" alt="周末预算：住宿 450 美元、餐饮 270 美元、娱乐 180 美元。" />
  <img src="./docs/assets/noobot-android-environment.gif" width="320" alt="切换执行环境，在终端确认 Ubuntu 24.04.5 LTS 与 aarch64 架构。" />
</p>

_以上英文演示已略去等待时间，Android 两段均为真机实录。_

![](./docs/assets/rail-motion.png)

## 像素动画

> 让标识散成一颗颗方块。镜头绕过去，再让每个像素回到原位。

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/assets/noobot-voxel.png" />
  <img src="./docs/assets/noobot-voxel.gif" width="100%" alt="镜头环绕 Noobot 标识，254 个立方体散开后重新组合。" />
</picture>

**[原始 SVG](./noobot.svg) → 254 个立方体 → [高清静帧](./docs/assets/noobot-voxel.png)**

这段 4 秒循环动画由手工编排的关键帧驱动，使用 Noobot [角色插件](./plugin/noobot-plugin-character/README.md)渲染。想自己导演一段？在“角色功能”导入带动画的 GLB，从“更多操作”选中角色，描述动作，再在同一会话里调整节奏和镜头。

![](./docs/assets/rail-install.png)

## 获取 Noobot

在[最新版本的 Assets](https://github.com/xiayu1987/noobot/releases/latest) 中按设备选择：

| 平台                    | 安装包或命令                                         | 如何开始                       |
| ----------------------- | ---------------------------------------------------- | ------------------------------ |
| **Android 12+ · ARM64** | `Noobot-<版本>-android-arm64.apk`                    | 安装后在手机上完成模型配置     |
| **Windows**             | `Noobot.Setup.<版本>.exe` 或 `Noobot-<版本>-win.zip` | 安装向导或解压运行             |
| **macOS**               | `Noobot-<版本>-mac.zip`                              | [首次打开](#打开-macos-客户端) |
| **Web · Linux / macOS** | `./start.sh`                                         | [从源码部署](#快速开始)        |

**Android 可以独立运行。** 正式版内置 Node.js 和 Ubuntu，无需另搭 Noobot 服务器。模型请求仍会发往你配置的服务。可选 Android、Termux 或 Ubuntu 作为执行环境；ADB Shell 和无障碍服务按需单独启用。无障碍访问按应用和能力授权，窗口文字或获批截图可能发给模型。查看 [APK 校验、构建与权限说明](./client/android/README.md)。

## 打开 macOS 客户端

macOS 发布包未经 Apple Developer ID 签名，也未经过 Apple 公证。解压 ZIP 后，将 `Noobot.app` 移到“应用程序”文件夹。如果 macOS 阻止打开，先尝试打开一次，再到“系统设置 > 隐私与安全性”点击“仍要打开”。详见 [Apple 的 Gatekeeper 说明](https://support.apple.com/zh-cn/102445)。

![](./docs/assets/rail-develop.png)

## 快速开始

以下步骤仅用于自托管 Web。[检查环境要求](#环境要求)后运行，启动成功后打开 [本地工作区](http://127.0.0.1:10060)。

```bash
git clone https://github.com/xiayu1987/noobot.git
cd noobot

chmod +x start.sh
./start.sh
```

<details>
<summary>首次配置、无人值守安装、端口与停止服务</summary>

- `start.sh` 会先执行项目启动引导（`scripts/project-launcher.mjs`）。
- 若 `service/config/global.config.json` 不存在，会进入交互式配置并自动生成配置文件。
- 引导中模型从内置模型库选择；`api_key` 和 `base_url` 可留空，留空时保留模型库中的 `${ENV}` 引用，之后可在 `config-params.json` 中补填；还会选择执行隔离模式（`sandbox` 在 Docker 中执行命令，`host` 直接在本机执行）。
- 在非交互环境可用环境变量初始化（示例）：

```bash
NOOBOT_MODEL_NAME='<model-library-alias>' \
NOOBOT_MODEL_API_KEY=xxx \
NOOBOT_MODEL_BASE_URL=https://example.com/v1 \
NOOBOT_EXECUTION_ISOLATION_MODE=sandbox \
./start.sh
```

`NOOBOT_MODEL_NAME` 可填模型库 key 或 model 名；`NOOBOT_MODEL_API_KEY`、`NOOBOT_MODEL_BASE_URL` 可选；`NOOBOT_EXECUTION_ISOLATION_MODE` 为 `sandbox`（默认）或 `host`。

可选：`NOOBOT_SETUP_WORKSPACE_ROOT`（初始 `workspace_root`，相对 `service/`，默认 `../workspace`）。可选：`NOOBOT_SETUP_LANG=zh|en`（初始化引导语言，并同步 `preferences.language` 与配置内置文案的中英文文本）。

默认地址：

- 前端：`http://127.0.0.1:10060`
- 后端：`http://127.0.0.1:10061`
- Agent 代理：`http://127.0.0.1:10062`
- 模型代理地址会根据已配置的模型供应商自动生成。

关闭全部服务：

```bash
chmod +x stop-services.sh
./stop-services.sh
```

</details>

## 环境要求

- Node.js `^24.21.0 || ^26.9.0`（推荐 Node.js 24，以根目录 `package.json` 为准）
- npm `>=12.0.2 <13`（仓库固定使用 npm 12.0.2）
- Linux/macOS

## 为什么选择 Noobot

- `MODEL` 按服务商或模型系列路由请求，配置流式响应、工具调用和多模态输入。
- `TOOLS` 操作浏览器，用 LibreOffice 处理文档，用 FFmpeg 剪辑音视频。重复任务可以保存为技能。
- `AGENTS` 委派任务、回看执行记录，通过连接器和 MCP 接入数据库、终端或邮件。
- `HOST` 隔离不同用户的工作区和会话，用 PM2 和 Caddy 部署，支持事件审计与运行回放。

<details>
<summary>开发者指南 · 依赖、构建、模型测试、CLI、打包与 PM2</summary>

## Workspace 依赖管理

仓库根目录的 `package.json` 已启用 npm workspaces。

```bash
cd noobot
npm ci
npm run install:mcp-test-service
```

常用命令：

```bash
# 运行仓库质量检查
npm run check:quality

# 运行所有存在 test 脚本的子项目
npm run test

# 启动开发服务
npm run dev:service
npm run dev:agent-proxy
npm run dev:client

# 构建启动页与 Web 客户端
npm run build
```

当前 workspace 列表和仓库级命令以根目录 `package.json` 为准。也可以使用
`npm run -w <workspace> <script>` 运行单个 workspace 的脚本。

可选系统依赖：

- `libreoffice`（Office 文档转换）
- `ffmpeg`（音视频处理）
- `docker`（可编程工作区计算沙箱）

## 模型访问测试

运行 `npm run test:model-access` 打开本地可视化测试程序，复用现有模型配置和调用运行时。支持逐项勾选、修改请求参数，导入 model-proxy 日志，查看实际发送体和原始响应。详见[使用说明](./agent/scripts/model-access-test/README.md)。

## 命令行（CLI）

`noobot` 命令在本进程内执行一轮对话，使用与 service 相同的工作区和配置。在 `service/` 目录下用 `npm run cli -- <参数>` 运行，或在 `service/` 目录执行 `npm link` 安装命令。完整参数以 `noobot --help` 输出为准。

```bash
noobot -p "总结 README.md" -f README.md             # 新建会话并附带文件
echo "继续" | noobot -c                              # 从 stdin 读消息，续接最近一个会话
noobot -r <sessionId> "下一步"                       # 续接指定会话
noobot resume-turn -r <sessionId> --dialog <dialogProcessId> --turn <turnScopeId>
noobot sessions                                      # 列出会话
noobot -o json -p "hi"                               # text | json | stream-json
```

- `-r/--resume <sessionId>` 是唯一的会话选择参数；`-c/--continue` 选最近一个会话。两者互斥，`--connector` 只能在新建会话时使用。
- `resume-turn` 续跑指定轮次，必须同时提供 `-r`、`--dialog` 和 `--turn`。
- 附件类型按扩展名推断，未知扩展名按 `application/octet-stream` 发送。
- 退出码：`0` 完成，`1` 失败，`2` 用法或协议错误，`3` 无法交互，`130` 已停止。
- CLI 使用独立的运行时。service 同时运行时，界面无法停止或恢复 CLI 发起的轮次。

## 客户端打包

Android 的 SDK 要求、运行时资源准备、Full 与 Lite 构建方式见 [Android 构建指南](./client/android/README.md)。

### 桌面端打包

先在仓库根目录安装依赖：

```bash
npm install --workspaces
```

然后任选以下一种等效方式执行。

在仓库根目录执行（根脚本内部已经通过 `-w` 指定对应 workspace）：

```bash
# 构建 Windows 桌面安装包
npm run build:windows

# 构建 macOS 桌面安装包
npm run build:mac
```

也可以进入对应桌面客户端目录，直接执行子项目脚本：

```bash
# Windows（在 client/windows 目录执行）
cd client/windows
npm run build:win

# macOS（在 client/mac 目录执行）
cd ../mac
npm run build:mac
```

这两个命令会依次准备前端、Electron 客户端和后端，然后调用
`electron-builder`。生成的文件位于对应桌面客户端的 `dist/` 目录。

## 配置说明

- 核心配置文档：[`CONFIGURATION.zh-CN.md`](./CONFIGURATION.zh-CN.md)
- Session 日志 WebSocket、保留时间和 debug 开关见 [`CONFIGURATION.zh-CN.md`](./CONFIGURATION.zh-CN.md#2环境变量)
- 贡献指南：[`CONTRIBUTING.zh-CN.md`](./CONTRIBUTING.zh-CN.md)
- 编码规范：[`CODING-STANDARD.md`](./CODING-STANDARD.md)
- 后端说明：[中文](./service/README.zh-CN.md) | [English](./service/README.md)
- 架构、协议、运行参数和测试：[文档索引](./docs/README.md)

`start.sh` 可用环境变量：

- `CADDY_ADDR`（默认 `:10060`）
- `AGENT_PROXY_UPSTREAM`（默认 `127.0.0.1:10062`）
- `PORT`（service 端口，默认 `10061`）

示例：

```bash
CADDY_ADDR=:8080 PORT=3001 AGENT_PROXY_UPSTREAM=127.0.0.1:3002 \
AGENT_PROXY_PORT=3002 ./start.sh
```

## PM2（项目内）

> 以下 PM2 命令每次只管理一个子项目，不执行项目初始化引导。首次部署、
> 安装依赖、构建前端或需要自动同步配置时，请使用 `./start.sh`。

```bash
cd service && npm run pm2:list
cd service && npm run pm2:logs
cd service && npm run pm2:stop
cd service && npm run pm2:delete

cd agent-proxy && npm run pm2:list
cd agent-proxy && npm run pm2:logs
cd agent-proxy && npm run pm2:stop
cd agent-proxy && npm run pm2:delete

cd model-proxy && npm run pm2:list
cd model-proxy && npm run pm2:logs
cd model-proxy && npm run pm2:stop
cd model-proxy && npm run pm2:delete
```

</details>

![](./docs/assets/rail-community.png)

## 参与项目

[配置文档](./CONFIGURATION.zh-CN.md) · [贡献指南](./CONTRIBUTING.zh-CN.md) · [参与讨论](https://github.com/xiayu1987/noobot/discussions) · [安全政策](./SECURITY.zh-CN.md)

共创者：Hyler · Epicur · gonglei · Z · Y · C

## 开源协议

[MIT](./LICENSE)

<p align="center"><a href="#从一份表格到一份报告">↑ 回到演示</a> · <a href="#获取-noobot">获取 Noobot</a></p>
