/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
const fs = require("node:fs");
const { fileURLToPath, pathToFileURL } = require("node:url");
const home = pathToFileURL(__dirname + "/");
const root = fileURLToPath(new URL("../", home));
const contract = require("./startup-contract.json");
let failureReason = contract.STARTUP_BACKEND;
let modelErrorCode;
const startupDescriptor = Number(process.env[contract.STARTUP_PIPE]);
delete process.env[contract.STARTUP_PIPE];
function sendStartup(frame) {
  fs.writeSync(startupDescriptor, `${frame}\n`);
}
async function start() {
  process.env.NOOBOT_PLATFORM = "android";

  for (const [name, dir] of Object.entries(require("./links.json"))) {
    linkWorkspace(name, dir);
  }
  const path = require("@noobot/path-resolver").default;
  process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE = path.join(root, "execution-bridge");
  process.chdir(path.join(__dirname, "service"));
  const { firstRun, androidProfile } = await import("./first-run.mjs");
  const config = await firstRun(
    root,
    () => require("./service/config/global.config.example.json"),
    () => sendStartup(contract.STARTUP_SETUP),
  );
  process.env.NOOBOT_GLOBAL_CONFIG_PATH = config;
  const { createDefaultStartupContext } =
    await import("./service/services/startup-context-service.js");
  const ctx = createDefaultStartupContext({ cwd: process.cwd(), env: process.env });
  Object.assign(ctx.app, { platform: "android", packaged: true });
  Object.assign(ctx.paths, { frontendRoot: path.join(__dirname, "web"), userDataDir: root });
  Object.assign(ctx.service, { port: 0, host: "127.0.0.1" });
  const file = path.join(root, "context.json");
  fs.writeFileSync(file, JSON.stringify(ctx));
  process.argv.push("--startup-context", file);
  const { initializeServiceRuntimeParams } =
    await import("./service/bootstrap/initialize-runtime-params.js");
  const { CONFIG_ERROR_CODE, normalizeKnownConfigKeys } =
    await import("@noobot/agent-config-protocol");
  modelErrorCode = CONFIG_ERROR_CODE.INVALID_MODEL_LIBRARY_CONFIG;
  const request = path.join(root, contract.RESTORE_REQUEST);
  const initialize = () =>
    initializeServiceRuntimeParams({ argv: process.argv, cwd: process.cwd(), env: process.env });
  const { monitorStartup, consumeRestoreRequest } = await import("./startup.mjs");
  failureReason = contract.STARTUP_PARAMS;
  try {
    await initialize();
  } catch (error) {
    if (!(error instanceof SyntaxError) && !(error.code === "ENOENT" && error.path === config))
      throw error;
    failureReason = contract.STARTUP_CONFIG;
    const { recoverUnreadableConfig } =
      await import("./service/bootstrap/upgrade-global-config.js");
    const { createServiceGlobalConfigSource } =
      await import("./service/services/global-config-source.js");
    const source = createServiceGlobalConfigSource({ filePath: config });
    const result = await consumeRestoreRequest(request, (approval) =>
      recoverUnreadableConfig(source, approval, (document) => {
        androidProfile(normalizeKnownConfigKeys(document));
        const local = fs.statSync(path.join(root, "workspace"), { bigint: true });
        const saved = fs.statSync(document.workspace_root, { bigint: true });
        if (!saved.isDirectory() || local.dev !== saved.dev || local.ino !== saved.ino)
          throw new Error("Backup workspace mismatch");
      }),
    );
    if (!result) {
      failureReason = contract.STARTUP_PARAMS;
      throw error;
    }
    if (!result.restored) {
      sendStartup(
        result.fingerprint ? contract.RESTORE_PREFIX + result.fingerprint : contract.STARTUP_CONFIG,
      );
      return;
    }
    failureReason = contract.STARTUP_PARAMS;
    await initialize();
  }
  failureReason = contract.STARTUP_BACKEND;
  fs.rmSync(request, { force: true });
  const unsubscribe = monitorStartup(sendStartup);
  const { httpServer, getGlobalConfig } = await import("./service/app-runtime.js").finally(
    unsubscribe,
  );
  const { server } = httpServer;
  const profile = JSON.stringify(androidProfile(getGlobalConfig())).replaceAll("<", "\\u003c");
  const upstream = `127.0.0.1:${server.address().port}`;
  Object.assign(process.env, {
    AGENT_PROXY_HOST: "127.0.0.1",
    AGENT_PROXY_FRONTEND_ROOT: ctx.paths.frontendRoot,
    AGENT_PROXY_UPSTREAM_HTTP_BASE: `http://${upstream}`,
    AGENT_PROXY_UPSTREAM_WS_URL: `ws://${upstream}/chat/ws`,
  });
  const { startAgentProxy } = await import("./agent-proxy/src/server/main.js");
  const portFile = path.join(root, "webview-port");
  let port = 0;
  try {
    port = Number(fs.readFileSync(portFile, "utf8"));
    if (!Number.isInteger(port) || port < 1024 || port > 65535)
      throw new Error("Invalid WebView port");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const proxy = await startAgentProxy({ port }).catch((error) => {
    if (!port || error.code !== "EADDRINUSE") throw error;
    return startAgentProxy({ port: 0 });
  });
  if (port !== proxy.address().port) {
    fs.writeFileSync(`${portFile}.tmp`, String(proxy.address().port), { mode: 0o600 });
    fs.renameSync(`${portFile}.tmp`, portFile);
  }
  const origin = `http://127.0.0.1:${proxy.address().port}`;
  const bootstrap = `<script>const profile=${profile};localStorage.setItem('noobot_user_id',profile.userId);localStorage.setItem('noobot_connection_profile',JSON.stringify(profile));location.replace('/')</script>`;
  fs.writeFileSync(path.join(root, "ready.tmp"), origin + "/\n" + bootstrap, { mode: 0o600 });
  fs.renameSync(path.join(root, "ready.tmp"), path.join(root, "ready"));
  sendStartup(contract.STARTUP_READY);
}
start().catch((error) => {
  console.error("Android startup failed", error.code ?? error.name);
  process.exitCode = 1;
  if (error.code === "ENOSPC") return sendStartup(contract.STARTUP_STORAGE);
  if (modelErrorCode && error.code === modelErrorCode) return sendStartup(contract.STARTUP_MODEL);
  sendStartup(failureReason);
});

function linkWorkspace(name, dir) {
  const location = new URL("node_modules/" + name, home);
  const link = fileURLToPath(location);
  fs.mkdirSync(new URL(".", location), { recursive: true });
  const target = fileURLToPath(new URL(dir.replaceAll("\\", "/"), home));
  let existing;
  try {
    existing = fs.lstatSync(link);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  if (existing?.isSymbolicLink() && fs.readlinkSync(link) !== target) {
    fs.unlinkSync(link);
    existing = undefined;
  }
  if (!existing) fs.symlinkSync(target, link);
}
