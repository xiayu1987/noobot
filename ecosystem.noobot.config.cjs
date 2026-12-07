/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
const {
  GLOBAL_CONFIG_PATH_ENV,
  WORKSPACE_ROOT_ENV,
  resolveConfiguredWorkspaceRoot,
  resolveGlobalConfigPath,
  toProcessEnv,
} = require("@noobot/runtime-topology-protocol");
const { readServiceStartupEnv } = require("./service/bootstrap/startup-environment.js");
const { resolvePm2Apps } = require("./scripts/lib/pm2-apps.cjs");

const root = __dirname;
const { service, agentProxy, modelProxy, client } = resolvePm2Apps(root);
const serviceDir = service.cwd;
const startupEnv = readServiceStartupEnv({ cwd: serviceDir, env: process.env });
const runtimeEnv = toProcessEnv(startupEnv);
const globalConfigPath = resolveGlobalConfigPath({ serviceDir, env: startupEnv });
const workspaceRoot = resolveConfiguredWorkspaceRoot({ globalConfigPath, serviceDir });
const serviceEnv = {
  PORT: runtimeEnv.PORT,
  [GLOBAL_CONFIG_PATH_ENV]: globalConfigPath,
  [WORKSPACE_ROOT_ENV]: workspaceRoot,
};

module.exports = {
  apps: [
    {
      ...service,
      interpreter: process.execPath,
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      kill_timeout: 5000,
      wait_ready: false,
      merge_logs: true,
      env: serviceEnv,
    },
    {
      ...agentProxy,
      interpreter: process.execPath,
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      kill_timeout: 5000,
      wait_ready: false,
      merge_logs: true,
      env: {
        AGENT_PROXY_PORT: runtimeEnv.AGENT_PROXY_PORT,
        AGENT_PROXY_HOST: runtimeEnv.AGENT_PROXY_HOST,
        AGENT_PROXY_UPSTREAM_WS_URL: runtimeEnv.AGENT_PROXY_UPSTREAM_WS_URL,
        AGENT_PROXY_UPSTREAM_HTTP_BASE: runtimeEnv.AGENT_PROXY_UPSTREAM_HTTP_BASE,
        AGENT_PROXY_TRUSTED_PROXIES: "127.0.0.1,::1",
        [WORKSPACE_ROOT_ENV]: workspaceRoot,
      },
    },
    {
      ...modelProxy,
      env: { [WORKSPACE_ROOT_ENV]: workspaceRoot },
      interpreter: process.execPath,
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      kill_timeout: 5000,
      wait_ready: false,
      merge_logs: true,
    },
    {
      ...client,
      interpreter: "/bin/bash",
      exec_mode: "fork",
      instances: 1,
      autorestart: true,
      kill_timeout: 5000,
      wait_ready: false,
      merge_logs: true,
      env: {
        CADDY_ADDR: runtimeEnv.CADDY_ADDR,
        AGENT_PROXY_UPSTREAM: runtimeEnv.AGENT_PROXY_UPSTREAM,
      },
    },
  ],
};
