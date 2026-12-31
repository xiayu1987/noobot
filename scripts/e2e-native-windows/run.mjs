#!/usr/bin/env node
/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import net from "node:net";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { toProcessEnv } from "../../runtime-topology-protocol/src/ports.js";
import { DEVELOPMENT_THRESHOLDS } from "../lib/development-thresholds.mjs";
import { prepareProtocolRuntimeParams } from "../lib/prepare-protocol-runtime-params.mjs";
import { protocolTestServiceConfig } from "../mcp-test-service/config.mjs";
import { WORKSPACE_ROOT_LAYOUT } from "@noobot/workspace-protocol/layout";

const { values } = parseArgs({
  options: {
    config: { type: "string" },
    "model-alias": { type: "string" },
    executable: { type: "string" },
    "wsl-distribution": { type: "string" },
    grep: { type: "string" },
    list: { type: "boolean" },
    help: { type: "boolean" },
  },
});
const readJson = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2));

async function reservePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return server;
}

function templateHashes(root) {
  const result = {};
  function visit(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(file);
      else {
        assert(entry.isFile(), "Unsupported template entry");
        result[path.relative(root, file)] = crypto
          .createHash("sha256")
          .update(fs.readFileSync(file))
          .digest("hex");
      }
    }
  }
  visit(root);
  return result;
}

async function prepareRun() {
  assert.equal(process.platform, "win32", "This entry requires native Windows Node.js");
  for (const key of ["config", "executable"]) {
    assert(values[key] && path.isAbsolute(values[key]), `--${key} must be an absolute path`);
    assert(fs.statSync(values[key]).isFile(), `--${key} must name a file`);
  }
  const repo = fileURLToPath(new URL("../../", import.meta.url));
  const suiteRunner = path.join(repo, "client/noobot-chat/tests/e2e/protocol/run-suite.js");
  const suite = values.grep ? "all" : "full";
  const suiteArgs = [
    suiteRunner,
    suite,
    "--project=chromium-protocol",
    "--retries=0",
    "--workers=1",
  ];
  if (values.grep) suiteArgs.push("--grep", values.grep);
  if (values.list) {
    const result = spawnSync(process.execPath, [...suiteArgs, "--list"], {
      cwd: repo,
      stdio: "inherit",
    });
    if (result.error) throw result.error;
    assert.equal(result.signal, null, "Suite listing terminated by signal");
    process.exitCode = result.status;
    return;
  }
  const current = readJson(values.config);
  if (values["model-alias"] !== undefined) current.default_provider = values["model-alias"];
  const alias = current.default_provider;
  assert(typeof alias === "string" && alias.trim(), "Model alias must be configured");
  assert(current.providers[alias]?.enabled, `Model not configured or disabled: ${alias}`);
  assert(path.isAbsolute(current.workspace_root), "Current workspace_root must be absolute");
  const sourceParams = readJson(path.join(current.workspace_root, "config-params.json"));
  const model = current.providers[alias];
  const reference = /^\$\{([^}]+)\}$/.exec(model.base_url);
  assert(reference, "Model base_url must reference config-params.json");
  const upstream = new URL(sourceParams.values[reference[1]]);
  const packagedBackend = path.join(path.dirname(values.executable), "resources/backend");
  const packagedTemplate = path.join(packagedBackend, "user-template/default-user");
  assert.deepEqual(
    templateHashes(packagedTemplate),
    templateHashes(current.workspace_template_path),
    "Packaged and current workspace templates differ; rebuild the desktop application",
  );
  const resultsRoot = path.join(repo, "test-results");
  fs.mkdirSync(resultsRoot, { recursive: true });
  const resultPrefix = path.join(resultsRoot, "native-windows-e2e-");
  const out = fs.mkdtempSync(resultPrefix);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "noobot-native-e2e-"));
  const profile = path.join(root, "profile");
  const workspace = path.join(profile, "workspace");
  const configPath = path.join(profile, "config/global.config.json");
  const status = {
    runId: out.slice(resultPrefix.length),
    startedAt: new Date().toISOString(),
    platform: process.platform,
    executable: values.executable,
    fixture: root,
    suite,
    filtered: Boolean(values.grep),
    model: { alias, model: model.model },
    state: "preparing",
  };
  const save = () => writeJson(path.join(out, "status.json"), status);
  process.stdout.write(`RESULTS_DIR=${out}\n`);
  save();
  const distribution = values["wsl-distribution"];
  const dockerCommand = distribution ? "wsl.exe" : "docker.exe";
  const dockerPrefix = distribution ? ["-d", distribution, "--", "docker"] : [];
  const dockerEnv = distribution ? { ...process.env, WSL_UTF8: "1" } : process.env;
  function invokeDocker(launch, args, options) {
    return launch(dockerCommand, [...dockerPrefix, ...args], {
      env: dockerEnv,
      windowsHide: true,
      ...options,
    });
  }
  function docker(args, input) {
    const result = invokeDocker(spawnSync, args, {
      input,
      encoding: "utf8",
      timeout: DEVELOPMENT_THRESHOLDS.time.nativeE2eCommandTimeoutMs,
    });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      const diagnostic = [result.stderr.trim(), result.stdout.trim()]
        .filter(Boolean)
        .join("\n")
        .replaceAll(password, "[Redacted]")
        .replaceAll(rootPassword, "[Redacted]");
      throw new Error(
        `${dockerCommand} ${args[0]} failed (${result.signal ?? result.status}): ${diagnostic}`,
      );
    }
    return result.stdout.trim();
  }
  const container = `noobot-native-e2e-${crypto.randomBytes(8).toString("hex")}`;
  const owner = crypto.randomUUID();
  const password = crypto.randomBytes(24).toString("hex");
  const rootPassword = crypto.randomBytes(24).toString("hex");
  const code = crypto.randomBytes(32).toString("hex");
  const rootShell = 'export MYSQL_PWD="$MYSQL_ROOT_PASSWORD"\n';
  const reservations = [];
  const cleanupErrors = [];
  async function cleanup(label, action) {
    try {
      await action();
    } catch (error) {
      cleanupErrors.push({ label, message: error.message });
    }
  }
  return {
    repo,
    suiteArgs,
    current,
    alias,
    sourceParams,
    upstream,
    reference,
    packagedBackend,
    packagedTemplate,
    out,
    profile,
    workspace,
    configPath,
    status,
    save,
    invokeDocker,
    docker,
    container,
    owner,
    password,
    rootPassword,
    code,
    rootShell,
    reservations,
    cleanupErrors,
    cleanup,
    proxies: [],
    containerCreated: false,
  };
}

async function startTestService(context) {
  const { out } = context;
  const { createMcpTestHttpServer } = await import("../mcp-test-service/server.mjs");
  const mcp = createMcpTestHttpServer({
    audit: (line) => fs.appendFileSync(path.join(out, "mcp-audit.jsonl"), `${line}\n`),
  });
  context.mcp = mcp;
  await new Promise((resolve, reject) => {
    mcp.once("error", reject);
    mcp.listen(0, "127.0.0.1", resolve);
  });
  const { address, port } = mcp.address();
  context.testServiceOrigin = `http://${address}:${port}`;
}

async function provisionDatabase(context) {
  const { docker, container, owner, rootPassword, rootShell, password, invokeDocker } = context;
  docker([
    "run",
    "-d",
    "--name",
    container,
    "--label",
    `noobot.owner=${owner}`,
    "--label",
    "noobot.purpose=native-e2e",
    "-p",
    "127.0.0.1::3306",
    "-e",
    `MYSQL_ROOT_PASSWORD=${rootPassword}`,
    "mysql:8.0",
  ]);
  context.containerCreated = true;
  context.status.container = container;
  const watcher = invokeDocker(spawn, ["wait", container], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  let result = "";
  watcher.stdout.setEncoding("utf8").on("data", (chunk) => {
    result += chunk;
  });
  context.watcher = watcher;
  context.watcherDone = new Promise((resolve) => {
    watcher.once("error", (error) => resolve(error));
    watcher.once("close", (code) => {
      const expected = context.removingContainer && code === 0 && /^\d+$/.test(result.trim());
      resolve(
        expected
          ? null
          : new Error(`Unexpected MySQL exit: docker wait=${code}, container=${result.trim()}`),
      );
    });
  });
  const mysqlPort = Number(
    docker(["port", container, "3306/tcp"]).match(/^127\.0\.0\.1:(\d+)$/)?.[1],
  );
  assert(mysqlPort > 0, "Docker must publish one loopback MySQL endpoint");
  let ready = false;
  const deadline = Date.now() + DEVELOPMENT_THRESHOLDS.time.nativeE2eDatabaseReadyTimeoutMs;
  while (Date.now() < deadline) {
    const probe = invokeDocker(spawnSync, ["exec", "-i", container, "sh"], {
      input: `${rootShell}exec mysql -uroot -h127.0.0.1 --protocol=tcp -Nse 'SELECT 1'\n`,
      encoding: "utf8",
      timeout: DEVELOPMENT_THRESHOLDS.time.nativeE2eDatabaseProbeTimeoutMs,
    });
    if (probe.error && probe.error.code !== "ETIMEDOUT") throw probe.error;
    if (probe.status === 0 && probe.stdout.trim() === "1") {
      ready = true;
      break;
    }
    await new Promise((resolve) =>
      setTimeout(resolve, DEVELOPMENT_THRESHOLDS.time.nativeE2eDatabasePollIntervalMs),
    );
  }
  assert(ready, "Isolated MySQL startup timed out");
  docker(
    ["exec", "-i", container, "sh"],
    `${rootShell}exec mysql -uroot <<'NOOBOT_SQL'\nCREATE DATABASE noobot_e2e; CREATE TABLE noobot_e2e.users (id INT PRIMARY KEY, name VARCHAR(100), email VARCHAR(200)); INSERT INTO noobot_e2e.users VALUES (1,'Alice','alice@example.test'),(2,'Bob','bob@example.test'),(3,'Carol','carol@example.test'); CREATE USER 'e2e_reader'@'%' IDENTIFIED BY '${password}'; GRANT SELECT ON noobot_e2e.* TO 'e2e_reader'@'%';\nNOOBOT_SQL\n`,
  );
  const publicKey = crypto
    .createPublicKey(docker(["exec", container, "cat", "/var/lib/mysql/public_key.pem"]))
    .export({ type: "spki", format: "pem" });
  const mysql = await import("mysql2/promise");
  const { authPlugins } = await import("mysql2");
  const cachingSha2 = authPlugins.caching_sha2_password;
  const connection = await mysql.createConnection({
    host: "127.0.0.1",
    port: mysqlPort,
    user: "e2e_reader",
    password,
    database: "noobot_e2e",
    authPlugins: { caching_sha2_password: cachingSha2({ serverPublicKey: publicKey }) },
  });
  try {
    const [rows] = await connection.query("SELECT COUNT(*) AS total FROM users");
    assert.equal(rows[0].total, 3);
    await assert.rejects(
      connection.query("INSERT INTO users VALUES(4,'Denied','denied@example.test')"),
      { code: "ER_TABLEACCESS_DENIED_ERROR" },
    );
  } finally {
    await connection.end();
  }
  context.status.mysqlPreflight = "passed";
  Object.assign(context, { mysqlPort, publicKey });
}

async function prepareSuiteConfig({
  current,
  code,
  testServiceOrigin,
  workspace,
  configPath,
  packagedBackend,
  status,
}) {
  const example = readJson(
    new URL("../../service/config/global.config.example.json", import.meta.url),
  );
  const fixtures = protocolTestServiceConfig(example.services.weather_service, testServiceOrigin);
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  fs.mkdirSync(workspace, { recursive: true });
  const config = structuredClone(current);
  config.super_admin = { user_id: "native_e2e", connect_code: code };
  config.mcp_servers = { ...config.mcp_servers, ...fixtures.mcp_servers };
  config.services = { ...config.services, ...fixtures.services };
  config.workspace_root = workspace;
  writeJson(configPath, config);
  const runtimeFilename = WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE;
  const sourceRuntimePath = path.join(current.workspace_root, runtimeFilename);
  if (fs.statSync(sourceRuntimePath, { throwIfNoEntry: false })) {
    fs.copyFileSync(
      sourceRuntimePath,
      path.join(workspace, runtimeFilename),
      fs.constants.COPYFILE_EXCL,
    );
  }
  const runtimeParams = await prepareProtocolRuntimeParams({
    workspaceRoot: workspace,
    globalConfigPath: configPath,
    pluginRootDir: path.join(packagedBackend, "plugin"),
    suite: status.suite,
  });
  return { config, runtimeParams };
}

async function executeSuite(context) {
  const {
    code,
    workspace,
    configPath,
    out,
    upstream,
    sourceParams,
    reservations,
    alias,
    mysqlPort,
    password,
    publicKey,
    profile,
    status,
    save,
    suiteArgs,
    repo,
    packagedTemplate,
    reference,
  } = context;
  const { config, runtimeParams } = await prepareSuiteConfig(context);
  const requestLogs = path.join(out, "model-proxy-logs");
  process.env.NOOBOT_MODEL_PROXY_LOG_DIR = requestLogs;
  const { loadConfig } = await import("../../model-proxy/src/config.js");
  const { startModelProxy } = await import("../../model-proxy/src/main.js");
  const proxies = startModelProxy({
    ...loadConfig(),
    proxyHost: "127.0.0.1",
    proxies: [{ localPort: 0, targetUrl: upstream.origin }],
  });
  context.proxies = proxies;
  await Promise.all(
    proxies.map(
      (server) =>
        new Promise((resolve, reject) => {
          server.once("error", reject);
          server.once("listening", resolve);
        }),
    ),
  );
  const { startRequestLogBarrier } = await import("../../model-proxy/src/log-barrier.js");
  context.barrier = await startRequestLogBarrier(requestLogs, proxies);
  const params = structuredClone(sourceParams);
  params.values[reference[1]] =
    `http://127.0.0.1:${proxies[0].address().port}${upstream.pathname}${upstream.search}`;
  writeJson(path.join(workspace, "config-params.json"), params);
  reservations.push(await reservePort());
  reservations.push(await reservePort());
  const [servicePort, proxyPort] = reservations.map((server) => String(server.address().port));
  const baseUrl = `http://127.0.0.1:${proxyPort}`;
  const env = {
    ...process.env,
    ...toProcessEnv({ PORT: servicePort, AGENT_PROXY_PORT: proxyPort }),
    NOOBOT_SERVICE_PORT: servicePort,
    NOOBOT_CLIENT_URL: baseUrl,
    NOOBOT_E2E_BASE_URL: baseUrl,
    NOOBOT_E2E_RUN_ID: status.runId,
    NOOBOT_E2E_USER_ID: "native_e2e",
    NOOBOT_E2E_CONNECT_CODE: code,
    NOOBOT_E2E_MODEL_ALIAS: alias,
    NOOBOT_WORKSPACE_ROOT: workspace,
    NOOBOT_E2E_DESKTOP_EXECUTABLE: values.executable,
    NOOBOT_E2E_DESKTOP_USER_DATA_DIR: profile,
    NOOBOT_GLOBAL_CONFIG_PATH: configPath,
    NOOBOT_RUNTIME_EVENT_PLUGIN_RUN_CONFIG_DEBUG: "true",
    NOOBOT_RUNTIME_EVENT_MODEL_CONTEXT_TRACE_DEBUG: "true",
    NOOBOT_E2E_MYSQL_HOST: "127.0.0.1",
    NOOBOT_E2E_MYSQL_PORT: String(mysqlPort),
    NOOBOT_E2E_MYSQL_USER: "e2e_reader",
    NOOBOT_E2E_MYSQL_PASSWORD: password,
    NOOBOT_E2E_MYSQL_DATABASE: "noobot_e2e",
    NOOBOT_E2E_MYSQL_SERVER_PUBLIC_KEY: publicKey,
    PLAYWRIGHT_HTML_OUTPUT_DIR: path.join(out, "report"),
  };
  delete env.ELECTRON_RUN_AS_NODE;
  await Promise.all(
    reservations.map(
      (server) =>
        new Promise((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve())),
        ),
    ),
  );
  const log = fs.openSync(path.join(out, "run.log"), "w");
  try {
    status.state = "running";
    save();
    const child = spawn(process.execPath, [...suiteArgs, `--output=${path.join(out, "raw")}`], {
      cwd: repo,
      env,
      stdio: ["ignore", log, log],
      windowsHide: true,
    });
    status.pid = child.pid;
    save();
    const exitCode = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code, signal) =>
        signal ? reject(new Error(`Suite terminated by ${signal}`)) : resolve(code),
      );
    });
    status.exitCode = exitCode;
  } finally {
    fs.closeSync(log);
  }
  const effective = readJson(configPath);
  const expected = { ...config, workspace_template_path: packagedTemplate };
  assert(
    isDeepStrictEqual(effective, expected),
    "Desktop changed configuration beyond its documented template path",
  );
  assert(
    isDeepStrictEqual(readJson(path.join(workspace, "config-params.json")), params),
    "Unexpected runtime parameter changes",
  );
  const runtimeParamsPath = path.join(workspace, WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE);
  assert.deepEqual(
    readJson(runtimeParamsPath),
    runtimeParams.expected,
    "Unexpected desktop runtime parameter document",
  );
  writeJson(path.join(out, "configuration-audit.json"), {
    status: "passed",
    model: alias,
    providersIdentical: true,
    multimodalIdentical: true,
    parametersIdenticalExceptAuditProxy: true,
    runtimeParamsSourceSchemaVersion: runtimeParams.sourceSchemaVersion,
    runtimeParamsEffectiveSchemaVersion: runtimeParams.expected.schemaVersion,
    templateContentsIdentical: true,
  });
  assert.equal(
    status.exitCode,
    0,
    `Native protocol suite exited with ${status.exitCode}; inspect run.log`,
  );
  status.state = "passed";
}

async function cleanupRun(context) {
  const {
    barrier,
    cleanup,
    proxies,
    mcp,
    reservations,
    containerCreated,
    docker,
    container,
    owner,
    status,
    configPath,
    workspace,
    cleanupErrors,
    save,
    out,
  } = context;
  if (barrier)
    await cleanup(
      "log barrier",
      () =>
        new Promise((resolve, reject) =>
          barrier.close((error) => (error ? reject(error) : resolve())),
        ),
    );
  for (const proxy of proxies)
    await cleanup("model proxy", async () => {
      await proxy.flushRequestLogs();
      await new Promise((resolve, reject) =>
        proxy.close((error) => (error ? reject(error) : resolve())),
      );
    });
  if (mcp)
    await cleanup(
      "MCP service",
      () =>
        new Promise((resolve, reject) => mcp.close((error) => (error ? reject(error) : resolve()))),
    );
  for (const server of reservations)
    if (server.listening)
      await cleanup(
        "reserved port",
        () =>
          new Promise((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve())),
          ),
      );
  if (containerCreated)
    await cleanup("MySQL container", () => {
      const labels = JSON.parse(
        docker(["inspect", "--format", "{{json .Config.Labels}}", container]),
      );
      assert.equal(labels["noobot.owner"], owner, "Container ownership mismatch");
      context.removingContainer = true;
      docker(["rm", "-f", container]);
      status.containerCleanup = "passed";
    });
  if (context.watcher)
    await cleanup("MySQL lifetime", async () => {
      if (!status.containerCleanup) context.watcher.kill();
      const error = await context.watcherDone;
      if (error) throw error;
    });
  await cleanup("credentials", () => {
    for (const file of [
      configPath,
      path.join(workspace, "config-params.json"),
      path.join(workspace, "native_e2e/config.json"),
    ])
      fs.rmSync(file, { force: true });
    status.credentialCleanup = "passed";
  });
  if (cleanupErrors.length) {
    status.cleanupErrors = cleanupErrors;
    status.state = "failed";
    process.exitCode = 1;
  }
  status.endedAt = new Date().toISOString();
  save();
  process.stdout.write(`Native Windows E2E ${status.state}: ${out}\n`);
}

async function run() {
  const context = await prepareRun();
  if (!context) return;
  try {
    await startTestService(context);
    await provisionDatabase(context);
    await executeSuite(context);
  } catch (error) {
    context.status.state = "failed";
    context.status.error = error.stack;
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await cleanupRun(context);
  }
}

if (values.help) {
  process.stdout.write(
    "npm run e2e:native:windows -- --config <absolute global.config.json> --executable <absolute Noobot.exe> [--model-alias <alias>] [--wsl-distribution <name>] [--grep <pattern>] [--list]\n",
  );
} else {
  await run();
}
