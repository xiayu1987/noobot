#!/usr/bin/env bash
# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
source "$ROOT_DIR/scripts/runtime-process-config.sh"
SERVICE_DIR="$ROOT_DIR/service"
AGENT_PROXY_DIR="$ROOT_DIR/agent-proxy"
MODEL_PROXY_DIR="$ROOT_DIR/model-proxy"
PM2_HOME_DIR="$ROOT_DIR/.pm2"
PM2_PID_FILE="$PM2_HOME_DIR/pm2.pid"

log() {
  echo "[$(date '+%F %T')] $*"
}

kill_pm2_daemon() {
  local daemon_pid
  [[ -e "$PM2_PID_FILE" ]] || return 0
  daemon_pid="$(cat "$PM2_PID_FILE")" || return
  [[ "$daemon_pid" =~ ^[1-9][0-9]*$ ]] || { echo "Invalid PM2 daemon PID" >&2; return 1; }
  if noobot_confirm_pids_exited "$daemon_pid" 2>/dev/null; then return 0; fi
  noobot_require_pm2 || return
  noobot_load_runtime_environment "$SERVICE_DIR" || return
  noobot_load_pm2_app_names "$ROOT_DIR" || return
  noobot_stop_pm2_apps || return
  log "关闭 PM2 守护进程..."
  run_pm2 kill || return
  noobot_confirm_pids_exited "$daemon_pid"
}

collect_executable_pids() {
  local executable="$1"
  local proc_exe resolved_executable

  for proc_exe in /proc/[0-9]*/exe; do
    resolved_executable="$(readlink "$proc_exe" 2>/dev/null || true)"
    if [[ "$resolved_executable" == "$executable" || "$resolved_executable" == "$executable (deleted)" ]]; then
      basename "$(dirname "$proc_exe")"
    fi
  done
}

terminate_executable_processes() {
  local label="$1"
  local executable="$2"
  local -a pids=()
  local deadline

  mapfile -t pids < <(collect_executable_pids "$executable")
  ((${#pids[@]} > 0)) || return 0

  log "停止遗留${label}进程: ${pids[*]}"
  kill -TERM "${pids[@]}" 2>/dev/null || true
  deadline=$((SECONDS + 5))
  while ((SECONDS < deadline)); do
    mapfile -t pids < <(collect_executable_pids "$executable")
    ((${#pids[@]} == 0)) && return 0
    sleep 0.1
  done

  log "${label}进程未在 5 秒内退出，强制终止: ${pids[*]}"
  kill -KILL "${pids[@]}" 2>/dev/null || true
}

cleanup_orphaned_client_processes() {
  log "清理遗留前端进程..."
  terminate_executable_processes "Caddy" "$ROOT_DIR/client/noobot-chat/deploy/bin/caddy"
}

cleanup_orphaned_service_processes() {
  log "清理遗留后端进程..."
  pkill -f "$ROOT_DIR/service/app.js" || true
}

cleanup_orphaned_agent_proxy_processes() {
  log "清理遗留代理进程..."
  pkill -f "$ROOT_DIR/agent-proxy/agent-proxy.js" || true
}

cleanup_orphaned_model_proxy_processes() {
  log "清理遗留模型代理进程..."
  pkill -f "$ROOT_DIR/model-proxy/src/index.js" || true
}

main() {
  [[ -d "$SERVICE_DIR" ]] || { echo "后端目录不存在: $SERVICE_DIR" >&2; exit 1; }
  [[ -d "$AGENT_PROXY_DIR" ]] || { echo "代理目录不存在: $AGENT_PROXY_DIR" >&2; exit 1; }
  [[ -d "$MODEL_PROXY_DIR" ]] || { echo "模型代理目录不存在: $MODEL_PROXY_DIR" >&2; exit 1; }

  log "关闭 noobot 服务..."
  kill_pm2_daemon
  cleanup_orphaned_client_processes
  cleanup_orphaned_service_processes
  cleanup_orphaned_agent_proxy_processes
  cleanup_orphaned_model_proxy_processes

  log "已完成关闭。"
}

main "$@"
