<div align="center">

<h1><img src="./docs/assets/noobot-banner.png" width="100%" alt="Noobot — AI agent workspace for Android, desktop and web" /></h1>

**Say goodbye to the $1 Hello World.**

Noobot is an open-source, self-hosted workspace for general-purpose AI agents. Run it on your desktop, host it on your server, or run it directly on Android with Ubuntu built in.

**Harness · Workflow · Long-running tasks · Transparent execution · Real-time monitoring**

**[↓ Download](https://github.com/xiayu1987/noobot/releases/latest)** · [Android](#android) · [Packages](#get-noobot) · [Self-host](#quick-start) · [Docs](./docs/README.md) · [简体中文](./README.zh-CN.md)

[![Release](https://img.shields.io/github/v/release/xiayu1987/noobot?labelColor=101d34&color=51f6cf)](https://github.com/xiayu1987/noobot/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/xiayu1987/noobot/total?labelColor=101d34&color=85baff)](https://github.com/xiayu1987/noobot/releases)
[![Stars](https://img.shields.io/github/stars/xiayu1987/noobot?labelColor=101d34&color=51f6cf)](https://github.com/xiayu1987/noobot/stargazers)
[![Quality Checks](https://github.com/xiayu1987/noobot/actions/workflows/quality-checks.yml/badge.svg)](https://github.com/xiayu1987/noobot/actions/workflows/quality-checks.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-85baff?labelColor=101d34)](./LICENSE)

</div>

Give Noobot a goal. It can edit files, run commands, and use the results to decide what to do next. For larger tasks, use Workflow to split the work across agents and Harness to plan and check the results against your requirements. Set a default model and choose a different one for skills that need it.

<a id="demos"></a>

![](./docs/assets/rail-workspace.png)

![Noobot tool workflow analyzing a fictional stock portfolio](./docs/assets/noobot-tool-workflow-v2.gif)

<a id="android"></a>

![](./docs/assets/rail-android.png)

<p align="center">
  <img src="./docs/assets/noobot-android.gif" width="320" alt="Enable Ubuntu on Android, ask Noobot to create a one-page Word introduction to Noobot, then open the document on the phone." />
  <img src="./docs/assets/noobot-android-environment.gif" width="320" alt="Switching execution environments and checking Ubuntu 24.04.5 LTS and aarch64 in the terminal." />
</p>

<img src="./docs/assets/noobot-voxel.gif" width="100%" alt="The Noobot logo breaks into cubes and reassembles." />

![](./docs/assets/rail-install.png)

## Get Noobot

Pick the file for your device under **Assets** in the [latest release](https://github.com/xiayu1987/noobot/releases/latest).

| Platform                | Package or command                                         | First step                                    |
| ----------------------- | ---------------------------------------------------------- | --------------------------------------------- |
| **Android 12+ · ARM64** | `Noobot-<version>-android-arm64.apk`                       | Install and configure your model on the phone |
| **Windows**             | `Noobot.Setup.<version>.exe` or `Noobot-<version>-win.zip` | Run the installer or extract the ZIP          |
| **macOS**               | `Noobot-<version>-mac.zip`                                 | [Open the app](#opening-the-macos-app)        |
| **Web · Linux / macOS** | `./start.sh`                                               | [Deploy from source](#quick-start)            |

**Android runs independently.** The release APK bundles Node.js and Ubuntu, so you don't need a separate Noobot server. Model requests still go to your configured provider. Choose Android, Termux, or Ubuntu for execution. ADB Shell and accessibility are optional. Grant accessibility by app and capability; visible text and approved screenshots may reach the model. [APK verification, builds, and permissions](./client/android/README.md)

## Opening the macOS app

The macOS release is not signed with an Apple Developer ID or notarized. After extracting the ZIP, move `Noobot.app` to Applications. If macOS blocks it, try opening it once, then go to **System Settings > Privacy & Security** and click **Open Anyway**. See [Apple's Gatekeeper guidance](https://support.apple.com/en-us/102445).

![](./docs/assets/rail-develop.png)

## Quick Start

For self-hosted Web only. Check the [requirements](#requirements), run the following commands, then open the [local workspace](http://127.0.0.1:10060).

```bash
git clone https://github.com/xiayu1987/noobot.git
cd noobot

chmod +x start.sh
./start.sh
```

<details>
<summary>First-run setup, unattended installation, ports, and shutdown</summary>

- `start.sh` runs the project launcher first (`scripts/project-launcher.mjs`).
- If `service/config/global.config.json` does not exist, an interactive setup wizard will create it.
- The wizard lets you pick the model from the built-in model library. `api_key` and `base_url` are optional; when left empty, the model library's `${ENV}` references are kept so you can fill them in later via `config-params.json`. It also asks for the execution isolation mode (`sandbox` runs commands in Docker, `host` runs them directly on this machine).
- For non-interactive environments, initialize with env vars (example):

```bash
NOOBOT_MODEL_NAME='<model-library-alias>' \
NOOBOT_MODEL_API_KEY=xxx \
NOOBOT_MODEL_BASE_URL=https://example.com/v1 \
NOOBOT_EXECUTION_ISOLATION_MODE=sandbox \
./start.sh
```

`NOOBOT_MODEL_NAME` accepts a model library key or model name. `NOOBOT_MODEL_API_KEY` and `NOOBOT_MODEL_BASE_URL` are optional. `NOOBOT_EXECUTION_ISOLATION_MODE` is `sandbox` (default) or `host`.

Optional: `NOOBOT_SETUP_WORKSPACE_ROOT` (initial `workspace_root`, relative to `service/`, default `../workspace`). Optional: `NOOBOT_SETUP_LANG=zh|en` (controls setup wizard language and synchronizes `preferences.language` plus built-in config copy text localization).

Default endpoints:

- Frontend: `http://127.0.0.1:10060`
- Backend: `http://127.0.0.1:10061`
- Agent Proxy: `http://127.0.0.1:10062`
- Model proxy endpoints are generated from your configured providers.

Stop all services:

```bash
chmod +x stop-services.sh
./stop-services.sh
```

</details>

## Requirements

- Node.js `^24.21.0 || ^26.9.0` (Node.js 24 recommended; see root `package.json`)
- npm `>=12.0.2 <13` (the repository pins npm 12.0.2)
- Linux/macOS

## Why Noobot

- `MODEL` Choose models from multiple providers and override the default per skill. Noobot adapts requests to the model family and supports streaming, tool calls, and multimodal input.
- `WORKSPACE` Keep each user’s workspace and sessions separate. Resume saved conversations with attachments and execution history intact.
- `MEDIA` Analyze images, documents, audio, and video. Generate images and videos with compatible models.
- `TOOLS` Work with files, run native or sandboxed scripts, automate browsers, and process documents and media with LibreOffice and FFmpeg. Save repeatable steps as skills.
- `AGENTS` Delegate tasks to other agents, build semantic workflows with the Workflow plugin, and use Harness for planning, guidance, and review.
- `MCP` Connect to MCP servers or use connectors for databases, terminals, email, and custom services.
- `3D` Import animated GLB models with the [character plugin](./plugin/noobot-plugin-character/README.md). Direct one or more characters in plain language. Reopen the saved scene in the same conversation to adjust timing, movement, or camera angles.
- `APPS` Use the Vue 3 web app, Electron clients for Windows and macOS, or run Noobot and Ubuntu directly on Android without a separate server.
- `HOST` Deploy the Node.js backend and web app with PM2 and Caddy using `./start.sh`. Audit events, replay runs, and sanitize data. The interface and configuration support English and Chinese.

<details>
<summary>Developer guide · Dependencies, builds, model tests, CLI, packaging, and PM2</summary>

## Workspace Dependency Management

This repository uses npm workspaces from the root `package.json`.

```bash
cd noobot
npm ci
npm run install:mcp-test-service
```

Useful commands:

```bash
# run repository quality checks
npm run check:quality

# run all test scripts that exist
npm run test

# development servers
npm run dev:service
npm run dev:agent-proxy
npm run dev:client

# build the startup UI and web client
npm run build
```

The root `package.json` is the source of truth for the current workspace list and
repository-wide scripts. Package-specific scripts can also be run with
`npm run -w <workspace> <script>`.

Optional system deps:

- `libreoffice` (Office document conversion)
- `ffmpeg` (audio/video processing)
- `docker` (programmable workspace compute sandbox)

## Model Access Testing

Run `npm run test:model-access` for a local visual tester that reuses existing model configuration and the model runtime. Toggle and edit request parameters, import model-proxy logs, and inspect actual requests and raw responses. See the [usage guide](./agent/scripts/model-access-test/README.md).

## CLI

The `noobot` command runs a turn in-process against the same workspace and configuration as the service. Run it with `npm run cli -- <args>` inside `service/`, or install the command with `npm link` in `service/`. `noobot --help` prints the authoritative option list.

```bash
noobot -p "Summarize README.md" -f README.md        # new session, attach a file
echo "continue" | noobot -c                         # message from stdin, most recent session
noobot -r <sessionId> "next step"                   # existing session
noobot resume-turn -r <sessionId> --dialog <dialogProcessId> --turn <turnScopeId>
noobot sessions                                     # list sessions
noobot -o json -p "hi"                              # text | json | stream-json
```

- `-r/--resume <sessionId>` is the only session selector; `-c/--continue` picks the most recent session. They are mutually exclusive, and `--connector` is only allowed for new sessions.
- `resume-turn` continues a specific turn and requires `-r`, `--dialog` and `--turn`.
- Attachment MIME types are resolved from the file extension; unknown extensions are sent as `application/octet-stream`.
- Exit codes: `0` done, `1` failed, `2` usage or protocol error, `3` interaction unavailable, `130` stopped.
- The CLI runs its own runtime. While the service is running, the UI cannot stop or resume CLI-started turns.

## Client Packaging

For Android, follow the [Android build guide](./client/android/README.md) for SDK prerequisites, runtime assets, and Full vs. Lite builds.

### Desktop Packaging

Install dependencies first from the repository root:

```bash
npm install --workspaces
```

Then choose one of the following equivalent approaches.

From the repository root (the root scripts already select the workspace with
`-w`):

```bash
# Build the Windows desktop package
npm run build:windows

# Build the macOS desktop package
npm run build:mac
```

Or run the workspace script from the corresponding desktop client directory:

```bash
# Windows (run from client/windows)
cd client/windows
npm run build:win

# macOS (run from client/mac)
cd ../mac
npm run build:mac
```

The commands prepare the frontend, Electron client, and backend before invoking
`electron-builder`. The generated artifacts are written to the corresponding
desktop client's `dist/` directory.

## Config

- Main config doc: [`CONFIGURATION.md`](./CONFIGURATION.md)
- Session log WebSocket, retention, and debug switches are documented in [`CONFIGURATION.md`](./CONFIGURATION.md#2-environment-variables).
- Contributing guide: [`CONTRIBUTING.md`](./CONTRIBUTING.md)
- Coding standard: [`CODING-STANDARD.md`](./CODING-STANDARD.md)
- Backend docs: [English](./service/README.md) | [中文](./service/README.zh-CN.md)
- Architecture, protocols, runtime parameters, and testing: [documentation index](./docs/README.md)

Environment variables for `start.sh`:

- `CADDY_ADDR` (default `:10060`)
- `AGENT_PROXY_UPSTREAM` (default `127.0.0.1:10062`)
- `PORT` (service port, default `10061`)

Example:

```bash
CADDY_ADDR=:8080 PORT=3001 AGENT_PROXY_UPSTREAM=127.0.0.1:3002 \
AGENT_PROXY_PORT=3002 ./start.sh
```

## PM2 (local)

> The PM2 scripts below manage one package at a time and do not run the project
> initialization launcher. For first-time deployment, dependency installation,
> frontend build, or config auto-sync, use `./start.sh`.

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

## Community

[Configuration](./CONFIGURATION.md) · [Contributing](./CONTRIBUTING.md) · [Discussions](https://github.com/xiayu1987/noobot/discussions) · [Security](./SECURITY.md)

Co-creators: Hyler · Epicur · gonglei · Z · Y · C

## License

[MIT](./LICENSE)

<p align="center"><a href="#demos">↑ Back to demos</a> · <a href="#get-noobot">Get Noobot</a></p>
