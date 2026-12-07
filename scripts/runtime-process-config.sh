#!/usr/bin/env bash
# Copyright (c) 2026 xiayu
# Contact: 126240622+xiayu1987@users.noreply.github.com
# SPDX-License-Identifier: MIT

NOOBOT_SCRIPTS_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source "$NOOBOT_SCRIPTS_DIR/lib/runtime-topology-env.sh"

noobot_load_pm2_app_names() {
  local names
  names="$(node -e '
    const { resolvePm2Apps } = require(process.argv[1]);
    console.log(Object.values(resolvePm2Apps(process.argv[2])).map(({ name }) => name).join("\n"));
  ' "$NOOBOT_SCRIPTS_DIR/lib/pm2-apps.cjs" "$1")" || return
  mapfile -t NOOBOT_PM2_APP_NAMES <<< "$names"
}

noobot_check_runtime_dependencies() {
  node "$NOOBOT_SCRIPTS_DIR/check-workspace-runtime-dependencies.mjs" >/dev/null || return
  noobot_require_pm2
}

noobot_install_runtime_dependencies() {
  npm --prefix "$ROOT_DIR" install --workspaces --ignore-scripts --no-audit --no-fund --no-progress || return
  noobot_check_runtime_dependencies
}

noobot_require_pm2() {
  [[ -x "$ROOT_DIR/node_modules/.bin/pm2" ]] || {
    echo "Workspace PM2 executable missing; install the repository workspace dependencies first" >&2
    return 1
  }
}

noobot_load_runtime_environment() {
  noobot_import_runtime_environment node "$NOOBOT_SCRIPTS_DIR/lib/runtime-topology-cli.mjs" \
    --environment --service-dir "$1"
}

noobot_runtime_ports() {
  local port
  for port in $NOOBOT_RUNTIME_LISTEN_PORTS; do
    printf '%s\n' "$port"
  done
}

noobot_ports_are_listening() {
  local port listeners
  listeners="$(ss -lnt)" || return 2
  while IFS= read -r port; do
    grep -q ":${port} " <<< "$listeners" || return 1
  done < <(noobot_runtime_ports)
}

run_pm2() {
  (
    noobot_require_pm2 || exit
    cd "$SERVICE_DIR" || exit
    export PM2_HOME="$PM2_HOME_DIR"
    local pm2="$ROOT_DIR/node_modules/.bin/pm2"
    case "$1" in
      jlist|ls|logs) exec timeout --signal=KILL "${NOOBOT_STARTUP_IDLE_SECONDS}s" "$pm2" "$@" ;;
      *) exec "$pm2" "$@" ;;
    esac
  )
}

noobot_pm2_listing() {
  run_pm2 jlist --silent
}

noobot_configure_pm2_log_rotation() {
  local enabled="${PM2_LOG_ROTATE_ENABLED:-true}" listing module_state
  case "${enabled,,}" in
    1|true|yes|on) ;;
    *) return 0 ;;
  esac
  listing="$(noobot_pm2_listing)" || return
  module_state="$(node -e '
    const apps = JSON.parse(require("node:fs").readFileSync(0, "utf8"));
    console.log(apps.some(({ name }) => name === "pm2-logrotate") ? "installed" : "absent");
  ' <<< "$listing")" || return
  if [[ "$module_state" == absent ]]; then
    echo "Installing PM2 log rotation module"
    run_pm2 install pm2-logrotate || return
  fi
  run_pm2 set pm2-logrotate:max_size "${PM2_LOG_ROTATE_MAX_SIZE:-20M}" || return
  run_pm2 set pm2-logrotate:retain "${PM2_LOG_ROTATE_RETAIN:-14}" || return
  run_pm2 set pm2-logrotate:compress true || return
  run_pm2 set pm2-logrotate:workerInterval "${PM2_LOG_ROTATE_WORKER_INTERVAL:-3600}" || return
  run_pm2 set pm2-logrotate:rotateModule true
}

noobot_pm2_apps() {
  local listing
  listing="$(noobot_pm2_listing)" || return
  node -e '
    const wanted = new Set(process.argv.slice(1));
    for (const { name, pid } of JSON.parse(require("node:fs").readFileSync(0, "utf8"))) {
      if (!wanted.has(name)) continue;
      if (!Number.isSafeInteger(pid) || pid < 0) throw new Error(`Invalid PM2 PID for ${name}`);
      console.log(name, pid);
    }
  ' "${NOOBOT_PM2_APP_NAMES[@]}" <<< "$listing"
}

noobot_confirm_pids_exited() {
  node -e '
    for (const value of process.argv.slice(1)) {
      const pid = Number(value);
      if (!Number.isSafeInteger(pid) || pid <= 0) throw new Error("Invalid PM2 PID: " + value);
      try { process.kill(pid, 0); }
      catch (error) { if (error.code === "ESRCH") continue; throw error; }
      throw new Error("PM2 process still running: " + pid);
    }
  ' "$@"
}

noobot_stop_pm2_apps() {
  local existing remaining name pid
  local -a apps=() pids=()
  existing="$(noobot_pm2_apps)" || return
  [[ -n "$existing" ]] || return 0
  while read -r name pid; do
    apps+=("$name")
    if [[ "$pid" != 0 ]]; then pids+=("$pid"); fi
  done <<< "$existing"
  run_pm2 delete "${apps[@]}" || return
  remaining="$(noobot_pm2_apps)" || return
  [[ -z "$remaining" ]] || { echo "Noobot apps remain registered with PM2: $remaining" >&2; return 1; }
  if (( ${#pids[@]} )); then noobot_confirm_pids_exited "${pids[@]}" || return; fi
}

noobot_restart_pm2_apps() {
  local service_dir="$1" ecosystem="$2" configure_pm2="$3"
  command -v timeout >/dev/null 2>&1 || { echo "Noobot startup requires 'timeout' to bound PM2 queries" >&2; return 1; }
  command -v ss >/dev/null 2>&1 || { echo "Noobot startup requires 'ss' to verify runtime ports" >&2; return 1; }
  export CADDY_ADDR AGENT_PROXY_UPSTREAM PORT
  export AGENT_PROXY_PORT AGENT_PROXY_HOST AGENT_PROXY_UPSTREAM_WS_URL AGENT_PROXY_UPSTREAM_HTTP_BASE
  [[ -f "$ecosystem" ]] || { echo "PM2 ecosystem configuration not found: $ecosystem" >&2; return 1; }
  noobot_load_pm2_app_names "$(dirname "$ecosystem")" || return
  local -a migration=(node "$NOOBOT_SCRIPTS_DIR/migrate-plugin-runtime-params.mjs" --service-dir "$service_dir")
  "${migration[@]}" || return
  noobot_stop_pm2_apps || return
  "$configure_pm2" || return
  "${migration[@]}" --startup || return
  run_pm2 start "$ecosystem" --update-env
}

noobot_wait_runtime_ready() {
  local root_dir="$1"
  local apps_json readiness status baseline="-" detail last_reported=""
  local start_deadline=$((SECONDS + NOOBOT_STARTUP_IDLE_SECONDS)) ports_deadline=-1
  command -v ss >/dev/null 2>&1 || { echo "Noobot startup requires 'ss' to verify runtime ports" >&2; return 1; }
  while true; do
    apps_json="$(noobot_pm2_listing)" || { echo "Noobot readiness check could not query PM2" >&2; return 1; }
    status=0
    readiness="$(node "$NOOBOT_SCRIPTS_DIR/wait-runtime-ready.mjs" \
      "$root_dir" "$baseline" <<< "$apps_json")" || status=$?
    case "$status" in
      0 | 2)
        read -r _ baseline detail <<<"$readiness"
        ;;
      1)
        echo "Noobot startup failed: $readiness" >&2
        return 1
        ;;
      *)
        echo "Noobot readiness check error (exit $status): $readiness" >&2
        return 1
        ;;
    esac
    if [[ "$status" == 2 && "$SECONDS" -ge "$start_deadline" ]] &&
      [[ "$baseline" == - || "$detail" == waiting-for-first-heartbeat ]]; then
      echo "Noobot startup timed out: $detail" >&2
      return 1
    fi
    if [[ "$status" == 0 ]]; then
      if (( ports_deadline < 0 )); then
        ports_deadline=$((SECONDS + NOOBOT_STARTUP_IDLE_SECONDS))
      fi
      if ! node "$NOOBOT_SCRIPTS_DIR/validate-pm2-processes.mjs" "$root_dir" <<< "$apps_json"; then
        return 1
      fi
      status=0
      noobot_ports_are_listening || status=$?
      case "$status" in
        0) return 0 ;;
        1) ;;
        *) echo "Noobot readiness check could not inspect listening ports" >&2; return 1 ;;
      esac
      detail="waiting-for-ports"
      if (( SECONDS >= ports_deadline )); then
        echo "Noobot startup timed out: $detail" >&2
        return 1
      fi
    fi
    if [[ "$detail" != "$last_reported" ]]; then
      echo "Waiting for Noobot startup: $detail"
      last_reported="$detail"
    fi
    sleep 1
  done
}

noobot_report_runtime_failure() {
  local port
  run_pm2 ls >&2 || true
  while IFS= read -r port; do
    ss -lntp | grep ":${port} " >&2 || true
  done < <(noobot_runtime_ports)
  run_pm2 logs --lines 80 --nostream >&2 || true
}
