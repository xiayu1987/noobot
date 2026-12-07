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
OPENVSCODE_SERVER_BIN="$SERVICE_DIR/vendor/openvscode-server/bin/openvscode-server"
OPENVSCODE_SERVER_AUTO_DOWNLOAD="${OPENVSCODE_SERVER_AUTO_DOWNLOAD:-1}"
OPENVSCODE_SERVER_REQUIRED="${OPENVSCODE_SERVER_REQUIRED:-0}"
OPENVSCODE_SERVER_CHECK_UPDATE="${OPENVSCODE_SERVER_CHECK_UPDATE:-1}"
OPENVSCODE_SERVER_SKIP_UPDATE_CHECK_IF_UNREACHABLE="${OPENVSCODE_SERVER_SKIP_UPDATE_CHECK_IF_UNREACHABLE:-1}"
PM2_HOME_DIR="$ROOT_DIR/.pm2"
PM2_CLEAN_START="${PM2_CLEAN_START:-0}"
CLIENT_CADDY_BIN="$CLIENT_DIR/deploy/bin/caddy"
CLIENT_CADDY_CONFIG="$CLIENT_DIR/deploy/Caddyfile"
PM2_ECOSYSTEM_FILE="$ROOT_DIR/ecosystem.noobot.config.cjs"
CLIENT_DIST_DIR="$CLIENT_DIR/dist"
PROJECT_LAUNCHER_SCRIPT="$ROOT_DIR/scripts/project-launcher.mjs"
NOOBOT_LANG="${NOOBOT_LANG:-${LANG:-}}"
if [[ "$NOOBOT_LANG" == zh* || "$NOOBOT_LANG" == *"zh_CN"* || "$NOOBOT_LANG" == *"zh-CN"* ]]; then
  NOOBOT_LANG="zh"
else
  NOOBOT_LANG="en"
fi
AUTO_INSTALL_RIPGREP="${AUTO_INSTALL_RIPGREP:-0}"

msg() {
  local key="$1"
  case "${key}_${NOOBOT_LANG}" in
    missing_cmd_zh) echo "缺少命令: $2" ;;
    missing_cmd_en) echo "Missing command: $2" ;;
    optional_missing_title_zh) echo "检测到以下可选依赖未安装（不会自动安装，请按提示手动安装）:" ;;
    optional_missing_title_en) echo "Detected missing optional dependencies (won't be auto-installed, please install manually):" ;;
    install_hint_title_zh) echo "建议安装命令（按你的系统选择执行）：" ;;
    install_hint_title_en) echo "Suggested install commands (choose one for your system):" ;;
    install_ripgrep_try_zh) echo "尝试自动安装 ripgrep (rg)..." ;;
    install_ripgrep_try_en) echo "Trying to auto-install ripgrep (rg)..." ;;
    install_ripgrep_ok_zh) echo "ripgrep 安装成功" ;;
    install_ripgrep_ok_en) echo "ripgrep installed successfully" ;;
    install_ripgrep_fail_zh) echo "ripgrep 自动安装失败，请按提示手动安装" ;;
    install_ripgrep_fail_en) echo "Auto-install ripgrep failed, please install manually with the hint command" ;;
    client_dir_missing_zh) echo "前端目录不存在: $2" ;;
    client_dir_missing_en) echo "Frontend directory not found: $2" ;;
    service_dir_missing_zh) echo "后端目录不存在: $2" ;;
    service_dir_missing_en) echo "Backend directory not found: $2" ;;
    agent_proxy_dir_missing_zh) echo "代理目录不存在: $2" ;;
    agent_proxy_dir_missing_en) echo "Agent proxy directory not found: $2" ;;
    model_proxy_dir_missing_zh) echo "模型代理目录不存在: $2" ;;
    model_proxy_dir_missing_en) echo "Model proxy directory not found: $2" ;;
    step_launcher_zh) echo "2/5 执行项目启动引导" ;;
    step_launcher_en) echo "2/5 Run project launcher" ;;
    step_install_zh) echo "1/5 安装依赖" ;;
    step_install_en) echo "1/5 Install dependencies" ;;
    step_openvscode_zh) echo "准备 OpenVSCode Server 二进制" ;;
    step_openvscode_en) echo "Prepare OpenVSCode Server binary" ;;
    openvscode_skip_zh) echo "跳过 OpenVSCode Server 自动下载" ;;
    openvscode_skip_en) echo "Skip OpenVSCode Server auto-download" ;;
    openvscode_ready_zh) echo "OpenVSCode Server 二进制已存在: $2" ;;
    openvscode_ready_en) echo "OpenVSCode Server binary already exists: $2" ;;
    openvscode_failed_zh) echo "OpenVSCode Server 二进制准备失败（聊天服务仍会继续启动）: $2" ;;
    openvscode_failed_en) echo "Failed to prepare OpenVSCode Server binary (chat service will still start): $2" ;;
    step_build_zh) echo "3/5 构建前端" ;;
    step_build_en) echo "3/5 Build frontend" ;;
    step_rebuild_zh) echo "4/5 重建 PM2 服务" ;;
    step_rebuild_en) echo "4/5 Rebuild PM2 services" ;;
    step_start_zh) echo "5/5 用 PM2 启动服务" ;;
    step_start_en) echo "5/5 Start services with PM2" ;;
    step_clean_pm2_zh) echo "清理 PM2 缓存与旧进程" ;;
    step_clean_pm2_en) echo "Clean PM2 cache and stale processes" ;;
    done_list_zh) echo "完成。当前 PM2 进程列表:" ;;
    done_list_en) echo "Done. Current PM2 process list:" ;;
    path_info_zh) echo "路径信息:" ;;
    path_info_en) echo "Path info:" ;;
    frontend_url_zh) echo "前端访问地址: http://$2" ;;
    frontend_url_en) echo "Frontend URL: http://$2" ;;
    api_url_zh) echo "后端 API(供前端反代): http://$2" ;;
    api_url_en) echo "Backend API (for frontend reverse proxy): http://$2" ;;
    *) echo "$key" ;;
  esac
}

log() {
  echo "[$(date '+%F %T')] $*"
}

require_cmd() {
  if ! command -v "$1" >/dev/null 2>&1; then
    echo "$(msg missing_cmd "$1")" >&2
    exit 1
  fi
}

run_with_optional_sudo() {
  if [[ "$(id -u)" -eq 0 ]]; then
    "$@"
    return $?
  fi
  if command -v sudo >/dev/null 2>&1; then
    sudo "$@"
    return $?
  fi
  return 127
}

detect_pkg_manager() {
  if command -v apt-get >/dev/null 2>&1; then
    echo "apt"
    return
  fi
  if command -v dnf >/dev/null 2>&1; then
    echo "dnf"
    return
  fi
  if command -v yum >/dev/null 2>&1; then
    echo "yum"
    return
  fi
  if command -v pacman >/dev/null 2>&1; then
    echo "pacman"
    return
  fi
  if command -v brew >/dev/null 2>&1; then
    echo "brew"
    return
  fi
  echo "unknown"
}

print_missing_dependency_hints() {
  local missing=("$@")
  [[ "${#missing[@]}" -gt 0 ]] || return 0

  local pm
  pm="$(detect_pkg_manager)"

  echo ""
  log "$(msg optional_missing_title)"
  for dep in "${missing[@]}"; do
    case "$dep" in
      libreoffice)
        echo "- libreoffice：未安装将影响 Office 文档（doc/docx/xls/ppt 等）转换能力。"
        ;;
      ffmpeg)
        echo "- ffmpeg：未安装将影响音视频处理与相关解析能力。"
        ;;
      ripgrep)
        echo "- ripgrep(rg)：未安装不影响系统启动，但会降低 search 工具在大项目中的搜索性能。"
        ;;
      docker)
        echo "- docker：未安装本身不影响系统启动；当 security.execution_isolation.mode=sandbox 时，工作区文件与脚本工具不可用。"
        echo "  官方安装文档: https://docs.docker.com/engine/install/"
        ;;
    esac
  done

  echo ""
  log "$(msg install_hint_title)"
  case "$pm" in
    apt)
      echo "  sudo apt-get update && sudo apt-get install -y libreoffice ffmpeg ripgrep"
      ;;
    dnf)
      echo "  sudo dnf install -y libreoffice ffmpeg ripgrep"
      ;;
    yum)
      echo "  sudo yum install -y libreoffice ffmpeg ripgrep"
      ;;
    pacman)
      echo "  sudo pacman -Sy --noconfirm libreoffice-fresh ffmpeg ripgrep"
      ;;
    brew)
      echo "  brew install --cask libreoffice"
      echo "  brew install ffmpeg ripgrep"
      ;;
    *)
      echo "  请使用你的系统包管理器安装：libreoffice ffmpeg ripgrep"
      ;;
  esac
  echo ""
}

is_truthy() {
  case "${1:-}" in
    1|true|TRUE|yes|YES|on|ON) return 0 ;;
    *) return 1 ;;
  esac
}

try_auto_install_ripgrep_if_requested() {
  is_truthy "$AUTO_INSTALL_RIPGREP" || return 0
  command -v rg >/dev/null 2>&1 && return 0

  log "$(msg install_ripgrep_try)"
  local pm
  pm="$(detect_pkg_manager)"

  set +e
  case "$pm" in
    apt)
      run_with_optional_sudo apt-get update &&
        run_with_optional_sudo apt-get install -y ripgrep
      ;;
    dnf)
      run_with_optional_sudo dnf install -y ripgrep
      ;;
    yum)
      run_with_optional_sudo yum install -y ripgrep
      ;;
    pacman)
      run_with_optional_sudo pacman -Sy --noconfirm ripgrep
      ;;
    brew)
      brew install ripgrep
      ;;
    *)
      false
      ;;
  esac
  local install_exit=$?
  set -e

  if [[ "$install_exit" -eq 0 ]] && command -v rg >/dev/null 2>&1; then
    log "$(msg install_ripgrep_ok)"
    return 0
  fi
  log "$(msg install_ripgrep_fail)"
  return 0
}

ensure_openvscode_server_binary() {
  if ! is_truthy "$OPENVSCODE_SERVER_AUTO_DOWNLOAD"; then
    log "$(msg openvscode_skip)"
    return 0
  fi

  if [[ -x "$OPENVSCODE_SERVER_BIN" ]] && ! is_truthy "$OPENVSCODE_SERVER_CHECK_UPDATE"; then
    log "$(msg openvscode_ready "$OPENVSCODE_SERVER_BIN")"
    return 0
  fi

  log "$(msg step_openvscode)"
  local exit_code=0
  OPENVSCODE_SERVER_CHECK_UPDATE="$OPENVSCODE_SERVER_CHECK_UPDATE" \
     OPENVSCODE_SERVER_SKIP_UPDATE_CHECK_IF_UNREACHABLE="$OPENVSCODE_SERVER_SKIP_UPDATE_CHECK_IF_UNREACHABLE" \
     npm --prefix "$SERVICE_DIR" run install:openvscode-server || exit_code=$?
  (( exit_code != 0 )) || return 0
  if is_truthy "$OPENVSCODE_SERVER_REQUIRED"; then
    echo "OpenVSCode Server installation failed (exit $exit_code)" >&2
    return "$exit_code"
  fi
  log "$(msg openvscode_failed "exit_code=$exit_code")"
  return 0
}

ensure_playwright_chromium() {
  local browser_path
  browser_path="$(cd "$SERVICE_DIR" && node --input-type=module -e '
import { chromium } from "playwright";
process.stdout.write(chromium.executablePath());
' 2>/dev/null || true)"
  if [[ -n "$browser_path" && -x "$browser_path" ]]; then
    return 0
  fi

  log "Chromium browser is missing; installing it once"
  (cd "$SERVICE_DIR" && npm exec --no -- playwright install chromium)
}

clean_pm2_cache() {
  local daemon_pid
  log "$(msg step_clean_pm2)"
  daemon_pid="$(cat "$PM2_HOME_DIR/pm2.pid")" || return
  [[ "$daemon_pid" =~ ^[1-9][0-9]*$ ]] || { echo "Invalid PM2 daemon PID" >&2; return 1; }
  run_pm2 kill || return
  noobot_confirm_pids_exited "$daemon_pid" || return
  rm -rf "$PM2_HOME_DIR" || return
  mkdir -p "$PM2_HOME_DIR"
}

configure_pm2_start() {
  if is_truthy "$PM2_CLEAN_START"; then
    clean_pm2_cache || return
  fi
  noobot_configure_pm2_log_rotation || return
  log "$(msg step_start)"
}

main() {
  require_cmd node
  require_cmd npm
  try_auto_install_ripgrep_if_requested
  local missing_deps=()
  command -v libreoffice >/dev/null 2>&1 || missing_deps+=("libreoffice")
  command -v ffmpeg >/dev/null 2>&1 || missing_deps+=("ffmpeg")
  command -v rg >/dev/null 2>&1 || missing_deps+=("ripgrep")
  command -v docker >/dev/null 2>&1 || missing_deps+=("docker")

  [[ -d "$CLIENT_DIR" ]] || { echo "$(msg client_dir_missing "$CLIENT_DIR")" >&2; exit 1; }
  [[ -d "$SERVICE_DIR" ]] || { echo "$(msg service_dir_missing "$SERVICE_DIR")" >&2; exit 1; }
  [[ -d "$AGENT_PROXY_DIR" ]] || { echo "$(msg agent_proxy_dir_missing "$AGENT_PROXY_DIR")" >&2; exit 1; }
  [[ -d "$MODEL_PROXY_DIR" ]] || { echo "$(msg model_proxy_dir_missing "$MODEL_PROXY_DIR")" >&2; exit 1; }
  [[ -f "$PROJECT_LAUNCHER_SCRIPT" ]] || { echo "Project launcher script not found: $PROJECT_LAUNCHER_SCRIPT" >&2; exit 1; }
  mkdir -p "$PM2_HOME_DIR"

  log "$(msg step_install)"
  noobot_install_runtime_dependencies
  noobot_load_runtime_environment "$SERVICE_DIR"

  log "$(msg step_launcher)"
  (cd "$ROOT_DIR" && node "./scripts/project-launcher.mjs")

  ensure_playwright_chromium

  ensure_openvscode_server_binary

  log "$(msg step_build)"
  npm --prefix "$CLIENT_DIR" run build

  log "$(msg step_rebuild)"
  noobot_restart_pm2_apps "$SERVICE_DIR" "$PM2_ECOSYSTEM_FILE" configure_pm2_start
  noobot_wait_runtime_ready "$ROOT_DIR" || { noobot_report_runtime_failure; return 1; }

  log "$(msg done_list)"
  run_pm2 ls

  log "$(msg path_info)"
  log "ROOT_DIR=$ROOT_DIR"
  log "CLIENT_DIR=$CLIENT_DIR"
  log "SERVICE_DIR=$SERVICE_DIR"
  log "AGENT_PROXY_DIR=$AGENT_PROXY_DIR"
  log "MODEL_PROXY_DIR=$MODEL_PROXY_DIR"
  log "PM2_HOME_DIR=$PM2_HOME_DIR"
  log "CLIENT_DIST_DIR=$CLIENT_DIST_DIR"
  log "CLIENT_CADDY_CONFIG=$CLIENT_CADDY_CONFIG"
  log "CLIENT_CADDY_BIN=$CLIENT_CADDY_BIN"
  local frontend_url_addr="$CADDY_ADDR"
  if [[ "$frontend_url_addr" == :* ]]; then frontend_url_addr="127.0.0.1$frontend_url_addr"; fi
  log "$(msg frontend_url "$frontend_url_addr")"
  log "$(msg api_url "${AGENT_PROXY_UPSTREAM}")"

  print_missing_dependency_hints "${missing_deps[@]}"
}

main "$@"
