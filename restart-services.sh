#!/usr/bin/env bash
# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$ROOT_DIR/scripts/runtime-process-config.sh"
CLIENT_DIR="$ROOT_DIR/client/noobot-chat"
SERVICE_DIR="$ROOT_DIR/service"
AGENT_PROXY_DIR="$ROOT_DIR/agent-proxy"
MODEL_PROXY_DIR="$ROOT_DIR/model-proxy"
PM2_HOME_DIR="$ROOT_DIR/.pm2"

PM2_ECOSYSTEM_FILE="$ROOT_DIR/ecosystem.noobot.config.cjs"

[[ -d "$CLIENT_DIR" ]] || { echo "前端目录不存在: $CLIENT_DIR" >&2; exit 1; }
[[ -d "$SERVICE_DIR" ]] || { echo "后端目录不存在: $SERVICE_DIR" >&2; exit 1; }
[[ -d "$AGENT_PROXY_DIR" ]] || { echo "代理目录不存在: $AGENT_PROXY_DIR" >&2; exit 1; }
[[ -d "$MODEL_PROXY_DIR" ]] || { echo "模型代理目录不存在: $MODEL_PROXY_DIR" >&2; exit 1; }
mkdir -p "$PM2_HOME_DIR"

if ! noobot_check_runtime_dependencies; then
  echo "Installing the repository workspace dependencies."
  noobot_install_runtime_dependencies
fi

noobot_load_runtime_environment "$SERVICE_DIR"
noobot_restart_pm2_apps "$SERVICE_DIR" "$PM2_ECOSYSTEM_FILE" noobot_configure_pm2_log_rotation
noobot_wait_runtime_ready "$ROOT_DIR" || { noobot_report_runtime_failure; exit 1; }

run_pm2 ls
