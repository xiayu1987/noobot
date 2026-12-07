/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { WORKSPACE_ROOT_LAYOUT } from "@noobot/workspace-protocol/layout";
import { RUNTIME_PARAMS_SCHEMA_VERSION } from "@noobot/shared/runtime-params";
import {
  RUNTIME_EVENT_CATEGORIES,
  RUNTIME_EVENT_SCOPES,
  SERVICE_STARTUP_EVENTS,
  SERVICE_STARTUP_PROGRESS_STAGES,
  SERVICE_STARTUP_SOURCE,
  resolveRuntimeEventFile,
  resolveRuntimeEventsConfig,
} from "@noobot/runtime-events";
import { readServiceStartupEnv } from "../service/bootstrap/startup-environment.js";

const require = createRequire(import.meta.url);

const TOPOLOGY_ENV_KEYS = [
  "PORT",
  "CADDY_ADDR",
  "AGENT_PROXY_HOST",
  "AGENT_PROXY_PORT",
  "AGENT_PROXY_UPSTREAM",
  "AGENT_PROXY_UPSTREAM_WS_URL",
  "AGENT_PROXY_UPSTREAM_HTTP_BASE",
  "NOOBOT_GLOBAL_CONFIG_PATH",
  "NOOBOT_WORKSPACE_ROOT",
  "DOTENV_PATH",
];

test("startup environment honors explicit paths and preserves process overrides", (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "noobot-startup-env-"));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  assert.deepEqual(readServiceStartupEnv({ cwd, env: {} }), {});
  fs.writeFileSync(path.join(cwd, "custom.env"), "PORT=31061\nAGENT_PROXY_PORT=31062\n");
  const env = { DOTENV_PATH: "custom.env", PORT: "31063" };
  assert.deepEqual(readServiceStartupEnv({ cwd, env }), { ...env, AGENT_PROXY_PORT: "31062" });
  assert.deepEqual(env, { DOTENV_PATH: "custom.env", PORT: "31063" });
  assert.throws(() => readServiceStartupEnv({ cwd, env: { DOTENV_PATH: "missing.env" } }), {
    code: "ENOENT",
  });
  assert.throws(
    () => readServiceStartupEnv({ cwd, env: { DOTENV_PATH: "" } }),
    /must not be empty/,
  );
});

function captureTopologyEnv() {
  const snapshot = new Map();
  for (const key of TOPOLOGY_ENV_KEYS) {
    snapshot.set(key, process.env[key]);
    delete process.env[key];
  }
  return snapshot;
}

function restoreTopologyEnv(snapshot) {
  for (const [key, value] of snapshot) {
    if (value === undefined) {
      delete process.env[key];
      continue;
    }
    process.env[key] = value;
  }
}

test("environment file selects the same workspace for preflight, bootstrap, PM2 and readiness", () => {
  const previous = captureTopologyEnv();
  const configDir = fs.mkdtempSync(path.join(os.tmpdir(), "noobot-ecosystem-config-"));
  const workspaceRoot = path.join(configDir, "workspace");
  try {
    const globalConfigPath = path.join(configDir, "global.config.json");
    fs.mkdirSync(workspaceRoot);
    fs.writeFileSync(globalConfigPath, JSON.stringify({ workspace_root: workspaceRoot }));
    const envPath = path.join(configDir, ".env");
    fs.writeFileSync(
      envPath,
      `NOOBOT_GLOBAL_CONFIG_PATH='${globalConfigPath}'\nPORT=31061\nCADDY_ADDR=:31060\nAGENT_PROXY_PORT=31062\n`,
    );
    process.env.DOTENV_PATH = envPath;
    const ecosystemPath = require.resolve("../ecosystem.noobot.config.cjs");
    delete require.cache[ecosystemPath];
    const apps = new Map(require(ecosystemPath).apps.map((app) => [app.name, app]));
    assert.equal(apps.get("noobot-service")?.env?.PORT, "31061");
    assert.equal(apps.get("noobot-service")?.env?.NOOBOT_GLOBAL_CONFIG_PATH, globalConfigPath);
    assert.equal(apps.get("noobot-service")?.env?.NOOBOT_WORKSPACE_ROOT, workspaceRoot);
    assert.equal(
      apps.get("noobot-agent-proxy")?.env?.AGENT_PROXY_UPSTREAM_WS_URL,
      "ws://127.0.0.1:31061/chat/ws",
    );
    assert.equal(
      apps.get("noobot-agent-proxy")?.env?.AGENT_PROXY_UPSTREAM_HTTP_BASE,
      "http://127.0.0.1:31061",
    );
    assert.equal(apps.get("noobot-client")?.env?.CADDY_ADDR, ":31060");
    assert.equal(apps.get("noobot-client")?.env?.AGENT_PROXY_UPSTREAM, "127.0.0.1:31062");
    assert.deepEqual(apps.get("noobot-model-proxy")?.env, { NOOBOT_WORKSPACE_ROOT: workspaceRoot });

    const options = { cwd: new URL("../", import.meta.url), encoding: "utf8", timeout: 10000 };
    const serviceDir = apps.get("noobot-service").cwd;
    const file = path.join(workspaceRoot, WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE);
    const legacy = JSON.stringify({ schemaVersion: 3, revision: 0, overrides: {}, history: [] });
    fs.writeFileSync(file, legacy);
    const preflight = spawnSync(
      process.execPath,
      ["scripts/migrate-plugin-runtime-params.mjs", "--service-dir", serviceDir],
      options,
    );
    assert.equal(preflight.status, 0, preflight.stderr);
    assert.deepEqual(JSON.parse(preflight.stdout).checkedSources, [globalConfigPath]);
    assert.equal(fs.readFileSync(file, "utf8"), legacy);

    const bootstrap = spawnSync(
      process.execPath,
      [
        "--input-type=module",
        "-e",
        `import { initializeServiceRuntimeParams, readInitializedStartupContext } from './service/bootstrap/initialize-runtime-params.js';
         await initializeServiceRuntimeParams({ argv: [], cwd: process.argv[1], env: process.env });
         console.log(JSON.stringify([process.env.NOOBOT_WORKSPACE_ROOT, readInitializedStartupContext().service.port]));`,
        serviceDir,
      ],
      options,
    );
    assert.equal(bootstrap.status, 0, bootstrap.stderr);
    assert.deepEqual(JSON.parse(bootstrap.stdout), [workspaceRoot, 31061]);
    assert.equal(
      JSON.parse(fs.readFileSync(file, "utf8")).schemaVersion,
      RUNTIME_PARAMS_SCHEMA_VERSION,
    );

    const pid = process.pid;
    const progress = {
      stage: SERVICE_STARTUP_PROGRESS_STAGES.TURN_RECOVERY,
      userIndex: 1,
      userCount: 2,
      sessionIndex: 3,
      sessionCount: 4,
    };
    const log = resolveRuntimeEventFile(
      {
        scope: RUNTIME_EVENT_SCOPES.STARTUP,
        source: SERVICE_STARTUP_SOURCE,
        category: RUNTIME_EVENT_CATEGORIES.STATE,
      },
      resolveRuntimeEventsConfig({ env: { NOOBOT_WORKSPACE_ROOT: workspaceRoot } }),
    );
    fs.mkdirSync(path.dirname(log), { recursive: true });
    const record = (event, data) =>
      JSON.stringify({ event, data, time: new Date().toISOString(), process: { pid } }) + "\n";
    fs.writeFileSync(
      log,
      record(SERVICE_STARTUP_EVENTS.HEARTBEAT, {}) +
        record(SERVICE_STARTUP_EVENTS.WORKSPACE_PREPARATION_PROGRESS, progress),
    );
    const readiness = spawnSync(process.execPath, ["scripts/wait-runtime-ready.mjs", ".", "-"], {
      ...options,
      input: JSON.stringify(
        [...apps.keys()].map((name, index) => ({
          name,
          pid: pid + index,
          pm2_env: { status: "online" },
        })),
      ),
    });
    assert.equal(readiness.status, 2, readiness.stderr);
    assert.match(readiness.stdout, /recovering: user 1\/2 · sessions 3\/4/);
  } finally {
    restoreTopologyEnv(previous);
    fs.rmSync(configDir, { recursive: true, force: true });
  }
});

test(
  "shell startup imports dotenv ports and preserves literal values",
  { skip: process.platform === "win32" },
  (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "noobot-topology-env-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const envPath = path.join(root, ".env");
    const clientAddr = ":31060";
    const servicePort = "31061";
    const proxyPort = "31062";
    fs.writeFileSync(
      envPath,
      `CADDY_ADDR=${clientAddr}\nPORT=${servicePort}\nAGENT_PROXY_PORT=${proxyPort}\n`,
    );
    const literal = "ws://host/path?query=$HOME&value='quoted'\\suffix";
    const options = {
      cwd: new URL("../", import.meta.url),
      encoding: "utf8",
      timeout: 5000,
      env: {
        ...process.env,
        PORT: undefined,
        CADDY_ADDR: undefined,
        AGENT_PROXY_PORT: undefined,
        DOTENV_PATH: envPath,
        AGENT_PROXY_UPSTREAM_WS_URL: literal,
      },
    };
    const args = [
      "-eu",
      "-c",
      'source scripts/runtime-process-config.sh; noobot_load_runtime_environment service; printf "%s\\n" "$AGENT_PROXY_UPSTREAM_WS_URL"; noobot_runtime_ports',
    ];
    const result = spawnSync("bash", args, options);
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, `${literal}\n31060\n31061\n31062\n`);

    const malformed = spawnSync("bash", args, {
      ...options,
      env: { ...options.env, AGENT_PROXY_UPSTREAM_WS_URL: "first\nsecond" },
    });
    assert.equal(malformed.status, 1, malformed.stderr);
    assert.equal(malformed.stdout, "");
    assert.match(malformed.stderr, /AGENT_PROXY_UPSTREAM_WS_URL must be a single-line value/);
  },
);

for (const scenario of [
  "conflict",
  "stop-failure",
  "still-registered",
  "still-running",
  "write-failure",
  "success",
]) {
  test(
    `PM2 restart gates side effects for ${scenario}`,
    { skip: process.platform === "win32" },
    (t) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "noobot-pm2-migration-"));
      t.after(() => fs.rmSync(root, { recursive: true, force: true }));
      const configPath = path.join(root, "global.json");
      const envPath = path.join(root, ".env");
      const store = path.join(root, WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE);
      const calls = path.join(root, "pm2.log");
      const stored = JSON.stringify({ schemaVersion: 3, revision: 0, overrides: {}, history: [] });
      const config = { workspace_root: root };
      if (scenario === "conflict") config.plugins = { workflow: { nodeAgentTimeoutMs: 1000 } };
      fs.writeFileSync(configPath, JSON.stringify(config));
      fs.writeFileSync(envPath, `NOOBOT_GLOBAL_CONFIG_PATH=${JSON.stringify(configPath)}\n`);
      fs.writeFileSync(store, stored);
      fs.writeFileSync(calls, "");
      const result = spawnSync(
        "bash",
        [
          "-euo",
          "pipefail",
          "-c",
          `
      source scripts/runtime-process-config.sh
      noobot_load_runtime_environment service
      ss() { return 0; }
      run_pm2() {
        echo "$1" >> "$PM2_CALLS"
        case "$1" in
          jlist)
            [[ "$*" == 'jlist --silent' ]] || return 94
            if [[ ! -e "$STORE.stopped" || "$SCENARIO" == still-registered ]]; then
              pid=0
              if [[ "$SCENARIO" == still-running ]]; then pid=$$; fi
              printf '[{"name":"noobot-service","pid":%d},{"name":"unrelated","pid":%d}]\\n' "$pid" "$$"
            else
              printf '[{"name":"unrelated","pid":%d}]\\n' "$$"
            fi
            ;;
          delete)
            [[ "$*" == 'delete noobot-service' ]] || return 90
            [[ "$SCENARIO" != stop-failure ]] || return 91
            touch "$STORE.stopped"
            if [[ "$SCENARIO" == write-failure ]]; then printf busy > "$STORE.lock"; fi
            ;;
          start) node -e 'if (JSON.parse(require("node:fs").readFileSync(process.env.STORE)).schemaVersion !== Number(process.env.EXPECTED_SCHEMA)) process.exit(92)' ;;
          *) return 93 ;;
        esac
      }
      prepare_pm2() { echo prepare >> "$PM2_CALLS"; }
      noobot_restart_pm2_apps service ecosystem.noobot.config.cjs prepare_pm2
    `,
        ],
        {
          cwd: new URL("../", import.meta.url),
          encoding: "utf8",
          timeout: 10000,
          env: {
            ...process.env,
            NOOBOT_GLOBAL_CONFIG_PATH: undefined,
            DOTENV_PATH: envPath,
            PM2_CALLS: calls,
            SCENARIO: scenario,
            STORE: store,
            EXPECTED_SCHEMA: String(RUNTIME_PARAMS_SCHEMA_VERSION),
          },
        },
      );
      const invoked = fs.readFileSync(calls, "utf8");
      const document = fs.readFileSync(store, "utf8");
      if (scenario === "success") {
        assert.equal(result.status, 0, result.stderr);
        assert.equal(invoked, "jlist\ndelete\njlist\nprepare\nstart\n");
        assert.equal(JSON.parse(document).schemaVersion, RUNTIME_PARAMS_SCHEMA_VERSION);
        return;
      }
      assert.equal(document, stored);
      assert.equal(result.status, scenario === "stop-failure" ? 91 : 1, result.stderr);
      if (scenario === "conflict") {
        assert.equal(invoked, "");
        assert.match(result.stderr, /Resolve scoped plugin runtime options/);
        return;
      }
      if (scenario === "stop-failure") {
        assert.equal(invoked, "jlist\ndelete\n");
      } else if (scenario === "write-failure") {
        assert.equal(invoked, "jlist\ndelete\njlist\nprepare\n");
        assert.match(result.stderr, /RUNTIME_PARAMS_BUSY/);
      } else {
        assert.equal(invoked, "jlist\ndelete\njlist\n");
        assert.match(result.stderr, /remain registered with PM2|PM2 process still running/);
      }
    },
  );
}

for (const scenario of [
  "disabled",
  "missing",
  "installed",
  "query-failure",
  "install-failure",
  "set-failure",
  "readiness-failure",
  "apps-timeout",
  "heartbeat-timeout",
  "ports-timeout",
  "ports-failure",
]) {
  test(`PM2 shared startup handles ${scenario}`, { skip: process.platform === "win32" }, (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "noobot-pm2-startup-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const configPath = path.join(root, "global.json");
    const envPath = path.join(root, ".env");
    fs.writeFileSync(configPath, JSON.stringify({ workspace_root: root }));
    fs.writeFileSync(envPath, `NOOBOT_GLOBAL_CONFIG_PATH=${JSON.stringify(configPath)}\n`);
    const result = spawnSync(
      "bash",
      [
        "-euo",
        "pipefail",
        "-c",
        `
        source scripts/runtime-process-config.sh
        noobot_load_runtime_environment service
        noobot_load_pm2_app_names "$PWD"
        run_pm2() {
          echo "$1" >&2
          case "$1" in
            jlist)
              case "$1:$2:$SCENARIO" in
                jlist:--silent:query-failure|jlist:--silent:readiness-failure) return 91 ;;
                jlist:--silent:apps-timeout|jlist:--silent:ports-*) echo '[]' ;;
                jlist:--silent:heartbeat-timeout)
                  node -e 'console.log(JSON.stringify(process.argv.slice(1).map(name => ({name, pid: process.pid, pm2_env: {status: "online"}}))))' "\${NOOBOT_PM2_APP_NAMES[@]}"
                  ;;
                jlist:--silent:missing|jlist:--silent:install-failure) echo '[]' ;;
                jlist:--silent:*) echo '[{"name":"pm2-logrotate"}]' ;;
                *) return 95 ;;
              esac
              ;;
            install) [[ "$SCENARIO" != install-failure ]] || return 92 ;;
            set) [[ "$SCENARIO" != set-failure ]] || return 93 ;;
          esac
        }
        ss() { [[ "$SCENARIO" != ports-failure ]]; }
        node() {
          case "$1:$SCENARIO" in
            */wait-runtime-ready.mjs:ports-*) echo 'ready noobot-service:42 listen-started' ;;
            */validate-pm2-processes.mjs:ports-*) return 0 ;;
            *) command node "$@" ;;
          esac
        }
        case "$SCENARIO" in
          readiness-failure|apps-timeout|heartbeat-timeout|ports-*)
            NOOBOT_STARTUP_IDLE_SECONDS=0
            noobot_wait_runtime_ready "$PWD"
            ;;
          *) noobot_configure_pm2_log_rotation ;;
        esac
        `,
      ],
      {
        cwd: new URL("../", import.meta.url),
        encoding: "utf8",
        timeout: 5000,
        env: {
          ...process.env,
          NOOBOT_GLOBAL_CONFIG_PATH: undefined,
          DOTENV_PATH: envPath,
          SCENARIO: scenario,
          PM2_LOG_ROTATE_ENABLED: scenario === "disabled" ? "false" : "TrUe",
        },
      },
    );
    const expected = {
      disabled: [0, ""],
      missing: [0, "jlist\ninstall\n" + "set\n".repeat(5)],
      installed: [0, "jlist\n" + "set\n".repeat(5)],
      "query-failure": [91, "jlist\n"],
      "install-failure": [92, "jlist\ninstall\n"],
      "set-failure": [93, "jlist\nset\n"],
      "readiness-failure": [1, "jlist\nNoobot readiness check could not query PM2\n"],
      "apps-timeout": [1, "jlist\nNoobot startup timed out: apps-not-online\n"],
      "heartbeat-timeout": [1, "jlist\nNoobot startup timed out: waiting-for-first-heartbeat\n"],
      "ports-timeout": [1, "jlist\nNoobot startup timed out: waiting-for-ports\n"],
      "ports-failure": [1, "jlist\nNoobot readiness check could not inspect listening ports\n"],
    };
    assert.ifError(result.error);
    assert.deepEqual([result.status, result.stderr], expected[scenario]);
  });
}

test(
  "PM2 query terminates when the CLI stops responding",
  { skip: process.platform !== "linux" },
  (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "noobot-pm2-query-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const bin = path.join(root, "node_modules", ".bin");
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, "pm2"), "#!/bin/sh\nexec sleep 30\n", { mode: 0o700 });
    const result = spawnSync(
      "bash",
      [
        "-euo",
        "pipefail",
        "-c",
        `
      source scripts/runtime-process-config.sh
      ROOT_DIR="$1"
      SERVICE_DIR="$1"
      PM2_HOME_DIR="$1"
      NOOBOT_STARTUP_IDLE_SECONDS=1
      ss() { return 0; }
      noobot_wait_runtime_ready "$PWD"
    `,
        "noobot-test",
        root,
      ],
      { cwd: new URL("../", import.meta.url), encoding: "utf8", timeout: 5000 },
    );
    assert.ifError(result.error);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Noobot readiness check could not query PM2/);
  },
);
