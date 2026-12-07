/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { app, dialog, ipcMain } from "electron";
import { runBestEffort } from "@noobot/shared/best-effort";
import { resolveRuntimeTopology } from "@noobot/runtime-topology-protocol/ports";
import { WORKSPACE_ROOT_LAYOUT } from "@noobot/workspace-protocol/layout";
import { initializeRuntimeParams } from "@noobot/shared/runtime-params-node";
import { clientFilePath as path } from "../path-resolver.js";
import { fileURLToPath, pathToFileURL } from "node:url";
import { inspect } from "node:util";
import { appendEarlyLog, createStartupLogger, installEarlyDiagnostics } from "./runtime/logging.js";
import { createDesktopConfigManager } from "./runtime/config.js";
import { registerFileIpcHandlers } from "./ipc/files.js";
import { createDesktopDependencyManager } from "./dependencies/manager.js";
import { createDesktopServiceManager } from "./runtime/services.js";
import { createDesktopWindowManager } from "./runtime/window.js";
import { createDesktopBootstrap } from "./runtime/bootstrap.js";
import { createStartupConfigRequesters, registerStartupIpcHandlers } from "./ipc/startup.js";
import { createDependencyProcessTools } from "./dependencies/process.js";
import { resolveDesktopClientUrl } from "./runtime/topology.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(
  process.env.NOOBOT_DESKTOP_REPO_ROOT || path.resolve(__dirname, "../../.."),
);
const packagedBackendRoot = path.join(process.resourcesPath, "backend");

installEarlyDiagnostics({ app, filename: __filename, dirname: __dirname });

const runtimeTopology = resolveRuntimeTopology(process.env);
const servicePort = Number.parseInt(
  process.env.NOOBOT_SERVICE_PORT || runtimeTopology.servicePort,
  10,
);
const agentProxyPort = Number.parseInt(
  process.env.AGENT_PROXY_PORT || runtimeTopology.agentProxyPort,
  10,
);
const serviceOrigin = String(
  process.env.NOOBOT_SERVICE_URL || `http://127.0.0.1:${servicePort}`,
).replace(/\/$/, "");
const healthUrl = `${serviceOrigin}/health`;
const agentProxyOrigin = String(
  process.env.NOOBOT_AGENT_PROXY_URL || `http://127.0.0.1:${agentProxyPort}`,
).replace(/\/$/, "");
const agentProxyHealthUrl = `${agentProxyOrigin}/health`;
const defaultClientUrl = resolveDesktopClientUrl(process.env);
const agentProxyStartupTimeoutMs = TIME_THRESHOLDS.desktop.agentProxyStartupTimeoutMs;
const pollIntervalMs = TIME_THRESHOLDS.desktop.startupPollIntervalMs;
const startupDebugEnabled = /^(1|true|yes|on)$/i.test(
  String(process.env.NOOBOT_STARTUP_DEBUG || ""),
);
const {
  appendDesktopLog,
  appendStartupLog,
  appendServiceLog,
  appendAgentProxyLog,
  writeDependencyLog,
  writeStartupLog,
  getLogFilePath,
} = createStartupLogger({ app, startupDebugEnabled });

let pendingConfigResolve = null;
let pendingSuperAdminResolve = null;
let pendingDependencyResolve = null;
let desktopConfigState = null;
let initializedRuntimeWorkspace;

function resolveDesktopLanguage() {
  return desktopConfigState?.superAdmin?.language === "en-US" ? "en-US" : "zh-CN";
}

const startupStatuses = [];

const {
  createWindow,
  resolveNoobotUrl,
  loadNoobotUrl,
  isShowingStartupPage,
  reloadWebContents,
  getMainWindow,
  allowQuit,
  showMainWindow,
  refreshTrayMenu,
} = createDesktopWindowManager({
  app,
  getLanguage: resolveDesktopLanguage,
  dirname: __dirname,
  agentProxyOrigin,
  defaultClientUrl,
  appendEarlyLog,
  appendDesktopLog,
  sendStatus,
});

const setDesktopConfigState = (state) => {
  desktopConfigState = state;
  refreshTrayMenu();
};

async function prepareDesktopRuntimeParams({ workspaceRootPath, globalConfigPath }, { offline }) {
  if (initializedRuntimeWorkspace === workspaceRootPath) return;
  if (initializedRuntimeWorkspace !== undefined) {
    throw new Error("Restart Noobot before switching the runtime parameter workspace.");
  }
  if (offline) {
    const backendRoot = app.isPackaged ? packagedBackendRoot : repoRoot;
    const migrationEntry = pathToFileURL(
      path.join(backendRoot, "service/runtime-params-migration.js"),
    );
    const { migrateServiceRuntimeParams } = await import(migrationEntry.href);
    await migrateServiceRuntimeParams({
      workspaceRoot: workspaceRootPath,
      globalConfigPath,
      startup: true,
    });
  }
  initializeRuntimeParams(path.join(workspaceRootPath, WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE));
  initializedRuntimeWorkspace = workspaceRootPath;
}

function sendStatus(status) {
  const language = resolveDesktopLanguage();
  const localizedStatus = { ...status, language };
  writeStartupLog("main", "status", {
    phase: localizedStatus?.phase,
    dependency: localizedStatus?.dependency,
    message: String(localizedStatus?.message || "").slice(0, 500),
  });
  startupStatuses.push(localizedStatus);
  if (startupStatuses.length > 300) startupStatuses.shift();
  if (status?.message) {
    if (status.phase !== "service-log" && status.phase !== "agent-proxy-log") {
      appendStartupLog(`[${status.phase || "status"}] ${status.message}`);
    }
  }
  const currentWindow = getMainWindow();
  if (!currentWindow || currentWindow.isDestroyed()) {
    writeStartupLog("main", "status:no-window", { phase: status?.phase }, { debug: true });
    return;
  }
  setImmediate(() => {
    try {
      const targetWindow = getMainWindow();
      if (!targetWindow || targetWindow.isDestroyed()) {
        writeStartupLog("main", "status:ipc-no-window", { phase: status?.phase }, { debug: true });
        return;
      }
      targetWindow.webContents.send("noobot:startup-status", localizedStatus);
    } catch (error) {
      writeStartupLog("main", "status:error", { error });
    }
  });
}

const { ensureDesktopGlobalConfig, saveConfigParamValues, saveSuperAdminConfig } =
  createDesktopConfigManager({ repoRoot, packagedBackendRoot, appendDesktopLog });
const { runProcess: runDependencyProcess } = createDependencyProcessTools({ appendEarlyLog });

const { ensureSelectedDependencies, inspectDependencies } = createDesktopDependencyManager({
  app,
  backendRoot: app.isPackaged ? packagedBackendRoot : repoRoot,
  appendEarlyLog,
  writeDependencyLog,
  sendStatus,
  getDependencyProxyUrl: () => String(desktopConfigState?.superAdmin?.dependencyProxyUrl || ""),
});

const { requestSuperAdminConfig, requestMissingConfigParams, requestDependencySetup } =
  createStartupConfigRequesters({
    sendStatus,
    setPendingConfigResolve: (resolve) => {
      pendingConfigResolve = resolve;
    },
    setPendingSuperAdminResolve: (resolve) => {
      pendingSuperAdminResolve = resolve;
    },
    setPendingDependencyResolve: (resolve) => {
      pendingDependencyResolve = resolve;
    },
  });

const { ensureServiceStarted, stopManagedService, setBackendRecoveredHandler } =
  createDesktopServiceManager({
    app,
    repoRoot,
    packagedBackendRoot,
    servicePort,
    agentProxyPort,
    serviceOrigin,
    healthUrl,
    agentProxyHealthUrl,
    agentProxyStartupTimeoutMs,
    pollIntervalMs,
    sendStatus,
    getLogFilePath,
    appendServiceLog,
    appendAgentProxyLog,
    ensureDesktopGlobalConfig,
    getDesktopConfigState: () => desktopConfigState,
    setDesktopConfigState,
    prepareRuntimeParams: prepareDesktopRuntimeParams,
    requestSuperAdminConfig,
    requestMissingConfigParams,
    requestDependencySetup,
    inspectDependencies,
  });

const { boot, openNoobot, recoverNoobot, hasBootStarted } = createDesktopBootstrap({
  createWindow,
  ensureServiceStarted,
  resolveNoobotUrl,
  loadNoobotUrl,
  isShowingStartupPage,
  sendStatus,
  appendEarlyLog,
  appendDesktopLog,
  appendStartupLog,
  healthUrl,
  defaultClientUrl,
});
setBackendRecoveredHandler(recoverNoobot);

async function startBoot(reason) {
  appendEarlyLog(
    `[main:startBoot] requested; reason=${reason}; isReady=${app.isReady()}; bootStarted=${hasBootStarted()}`,
  );
  try {
    await boot();
    appendEarlyLog(`[main:startBoot] completed; reason=${reason}`);
  } catch (error) {
    appendEarlyLog(
      `[main:startBoot] failed; reason=${reason}; error=${error?.stack || error?.message || String(error)}`,
    );
    throw error;
  }
}

registerFileIpcHandlers({ app, dialog, ipcMain, appendDesktopLog, getMainWindow });
registerStartupIpcHandlers({
  app,
  getStartupStatuses: () => startupStatuses,
  setDesktopConfigState,
  getPendingConfigResolve: () => pendingConfigResolve,
  setPendingConfigResolve: (resolve) => {
    pendingConfigResolve = resolve;
  },
  getPendingSuperAdminResolve: () => pendingSuperAdminResolve,
  setPendingSuperAdminResolve: (resolve) => {
    pendingSuperAdminResolve = resolve;
  },
  getPendingDependencyResolve: () => pendingDependencyResolve,
  setPendingDependencyResolve: (resolve) => {
    pendingDependencyResolve = resolve;
  },
  ensureDesktopGlobalConfig,
  saveConfigParamValues,
  saveSuperAdminConfig,
  ensureSelectedDependencies,
  reloadWebContents,
  openNoobot,
  sendStatus,
  runProcess: runDependencyProcess,
});

app
  .whenReady()
  .then(() => startBoot("whenReady"))
  .catch((error) =>
    appendEarlyLog(`[main:whenReady] failed: ${error?.stack || error?.message || String(error)}`),
  );

app.once("ready", () => {
  setImmediate(() => {
    if (!hasBootStarted()) {
      void runBestEffort(() => startBoot("ready-event-fallback"), {
        operationName: "desktop.startBoot.readyEvent",
      });
    }
  });
});

setTimeout(() => {
  if (app.isReady() && !hasBootStarted()) {
    void runBestEffort(() => startBoot("timer-fallback"), {
      operationName: "desktop.startBoot.timer",
    });
  }
}, TIME_THRESHOLDS.desktop.windowRecoveryDelayMs);
app.on("activate", () => {
  if (getMainWindow() && !getMainWindow().isDestroyed()) {
    showMainWindow();
  }
});
app.on("window-all-closed", () => {});
let backendStopped = false;
let backendStopping = false;
app.on("before-quit", (event) => {
  allowQuit();
  if (backendStopped) return;
  event.preventDefault();
  if (backendStopping) return;
  backendStopping = true;
  void stopManagedService().then(
    () => {
      backendStopped = true;
      app.quit();
    },
    (error) => {
      backendStopping = false;
      appendDesktopLog(
        `Backend shutdown failed: ${inspect(error, { depth: null, colors: false })}`,
      );
      dialog.showErrorBox("Noobot backend shutdown failed", error.message);
    },
  );
});
