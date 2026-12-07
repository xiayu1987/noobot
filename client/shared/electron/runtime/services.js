/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { HEALTH_PROBE_STATE, probeHealth } from "./health-probe.js";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import {
  SERVICE_STARTUP_LIVENESS,
  SERVICE_STARTUP_STATES,
  STARTUP_LAUNCH_ID_ENV,
  assessServiceStartupLiveness,
  readServiceStartupState,
} from "@noobot/runtime-events";
import { WORKSPACE_ROOT_ENV } from "@noobot/runtime-topology-protocol/workspace-root";
import {
  terminateProcessTree,
  usesDetachedProcessGroup,
} from "@noobot/platform-compatibility/process";
import { clientFilePath as path } from "../../path-resolver.js";
import {
  buildDependencyRuntimeEnv,
  summarizeDependencyRuntimeEnv,
  summarizeDependencySources,
} from "../dependencies/runtime-env.js";
import { getDependencyProxyEnv } from "../dependencies/proxy.js";
import { text } from "@noobot/shared/value";

export function createDesktopServiceManager({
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
  sendStatus = () => {},
  getLogFilePath = () => "",
  appendServiceLog = () => {},
  appendAgentProxyLog = () => {},
  ensureDesktopGlobalConfig,
  getDesktopConfigState = () => null,
  setDesktopConfigState = () => {},
  prepareRuntimeParams,
  requestSuperAdminConfig,
  requestMissingConfigParams,
  requestDependencySetup,
  inspectDependencies = async () => [],
  spawnProcess = spawn,
  terminateProcess = terminateProcessTree,
  fetchImpl = fetch,
  readStartupState = readServiceStartupState,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  crashRestartDelaysMs = [
    TIME_THRESHOLDS.desktop.crashRestartInitialDelayMs,
    TIME_THRESHOLDS.desktop.crashRestartSecondDelayMs,
    TIME_THRESHOLDS.desktop.crashRestartFinalDelayMs,
  ],
  crashRestartWindowMs = TIME_THRESHOLDS.desktop.crashRestartWindowMs,
  now = () => Date.now(),
} = {}) {
  let managedServiceProcess = null;
  let managedAgentProxyProcess = null;
  const managedProcessTrees = new Set();
  let serviceStartupPromise = null;
  let backendReadinessPromise = null;
  let stopping = false;
  let stopPromise = null;
  let crashRestartPromise = null;
  let crashRestartPending = false;
  let crashRestartSpawning = false;
  let startupInterruption = "";
  let serviceLaunch = null;
  const crashRestartTimes = [];
  let onBackendRecovered = async () => {};

  function setBackendRecoveredHandler(handler) {
    onBackendRecovered = handler;
  }

  function scheduleCrashRestart(reason) {
    if (stopping) return;
    if (crashRestartPromise) {
      if (crashRestartSpawning) crashRestartPending = true;
      return;
    }
    const currentTime = now();
    while (crashRestartTimes.length && currentTime - crashRestartTimes[0] > crashRestartWindowMs) {
      crashRestartTimes.shift();
    }
    if (crashRestartTimes.length >= crashRestartDelaysMs.length) {
      sendStatus({
        phase: "error",
        retryable: true,
        message: `Noobot backend crashed repeatedly; automatic restart stopped (${reason}).`,
      });
      return;
    }
    const delayMs = crashRestartDelaysMs[crashRestartTimes.length];
    crashRestartPromise = (async () => {
      sendStatus({
        phase: "starting",
        message: `Restarting Noobot backend in ${delayMs}ms (${reason})...`,
      });
      await sleep(delayMs);
      if (stopping || serviceStartupPromise) return;
      crashRestartTimes.push(currentTime);
      crashRestartSpawning = true;
      startupInterruption = "";
      await restartCrashedProcesses();
      throwIfStartupInterrupted();
      sendStatus({ phase: "ready", message: "Noobot backend restarted after crash." });
      await onBackendRecovered();
    })()
      .catch((error) => {
        sendStatus({
          phase: "error",
          retryable: true,
          message: `Noobot backend restart failed: ${error?.message || String(error)}`,
        });
        crashRestartPending = true;
      })
      .finally(() => {
        crashRestartPromise = null;
        crashRestartSpawning = false;
        if (crashRestartPending) {
          crashRestartPending = false;
          scheduleCrashRestart(reason);
        }
      });
  }

  async function restartCrashedProcesses() {
    await Promise.all(
      [...managedProcessTrees]
        .filter((child) => child !== managedServiceProcess && child !== managedAgentProxyProcess)
        .map(stopManagedChildProcess),
    );
    await ensureBackendProcessesReady();
  }

  async function stopManagedChildProcess(child) {
    if (!child) return;
    await terminateProcess(child.pid, {
      graceMs: TIME_THRESHOLDS.tools.processForceKillGraceMs,
      settleMs: TIME_THRESHOLDS.tools.processSettleGraceMs,
      controlTimeoutMs: TIME_THRESHOLDS.tools.processControlTimeoutMs,
    });
    managedProcessTrees.delete(child);
  }

  function handleManagedChildExit(label, code, signal) {
    if (stopping) return;
    if (code === 0 && !signal) return;
    const detail = `code=${code ?? ""}, signal=${signal || ""}`;
    sendStatus({ phase: "error", message: `Noobot ${label} exited unexpectedly (${detail}).` });
    if (serviceStartupPromise) {
      startupInterruption = `Noobot ${label} exited during startup (${detail}).`;
      return;
    }
    scheduleCrashRestart(`${label} exit ${detail}`);
  }

  function syncPackagedProxyConfig(proxyName) {
    if (!app.isPackaged) return;
    const examplePath = path.join(
      packagedBackendRoot,
      proxyName,
      `${proxyName}.config.example.json`,
    );
    const configPath = path.join(packagedBackendRoot, proxyName, `${proxyName}.config.json`);
    if (fs.existsSync(configPath)) return;
    if (!fs.existsSync(examplePath)) {
      sendStatus({
        phase: "warning",
        message: `Skipped ${proxyName} config sync; example config not found: ${examplePath}`,
      });
      return;
    }
    fs.copyFileSync(examplePath, configPath);
    sendStatus({
      phase: "config",
      message: `Synced ${proxyName} config from example: ${examplePath} -> ${configPath}`,
    });
  }

  function syncPackagedProxyConfigs() {
    syncPackagedProxyConfig("agent-proxy");
    syncPackagedProxyConfig("model-proxy");
  }

  function writeStartupContext({ isPackaged, userDataPath, cwd, configState } = {}) {
    const runtimeDir = path.join(userDataPath, "runtime");
    fs.mkdirSync(runtimeDir, { recursive: true });
    const backendRoot = isPackaged ? packagedBackendRoot : repoRoot;
    const frontendRoot = isPackaged ? path.join(process.resourcesPath, "frontend") : "";
    const startupContextPath = path.join(runtimeDir, "startup-context.json");
    const dependencyProxyEnv = getDependencyProxyEnv(
      text(configState?.superAdmin?.dependencyProxyUrl),
    );
    const dependencyEnv = {
      ...buildDependencyRuntimeEnv({ app, backendRoot }),
      ...dependencyProxyEnv,
    };
    const dependencySummary = {
      ...summarizeDependencyRuntimeEnv(dependencyEnv),
      sourceSummary: summarizeDependencySources({ runtimeEnv: dependencyEnv, app }),
    };
    sendStatus({
      phase: "dependency",
      message: `Resolved startup dependency environment: ${JSON.stringify(dependencySummary)}`,
    });
    const startupContext = {
      schemaVersion: 1,
      app: {
        name: "Noobot",
        platform: "desktop",
        channel: process.platform,
        packaged: Boolean(isPackaged),
      },
      paths: {
        backendRoot,
        frontendRoot,
        pluginRootDir: path.join(backendRoot, "plugin"),
        userDataDir: userDataPath,
      },
      service: {
        port: Number(servicePort),
        host: "127.0.0.1",
        origin: serviceOrigin,
      },
      runtime: {
        node: process.version,
        cwd,
        execPath: process.execPath,
        resourcesPath: process.resourcesPath || "",
        env: dependencyEnv,
        dependencies: dependencySummary,
      },
      createdAt: new Date().toISOString(),
    };
    fs.writeFileSync(startupContextPath, `${JSON.stringify(startupContext, null, 2)}\n`, "utf8");
    return { startupContextPath, dependencyEnv, dependencySummary };
  }

  const healthStates = new Map();
  async function checkHealth(url) {
    const result = await probeHealth(url, fetchImpl);
    throwIfStartupInterrupted();
    if (healthStates.get(url) !== result.state) {
      healthStates.set(url, result.state);
      sendStatus({ phase: "service-log", message: JSON.stringify({ url, health: result.state }) });
    }
    return result.state;
  }

  async function isHealthy(url) {
    return (await checkHealth(url)) === HEALTH_PROBE_STATE.READY;
  }

  async function ensureServiceProcessReady() {
    const state = await checkHealth(healthUrl);
    const config = getDesktopConfigState();
    if (state === HEALTH_PROBE_STATE.READY) {
      await prepareRuntimeParams(config, { offline: false });
      throwIfStartupInterrupted();
      sendStatus({ phase: "ready", message: "Noobot service is already running." });
      return;
    }
    if (!managedServiceProcess) {
      if (state !== HEALTH_PROBE_STATE.CONNECTION_REFUSED) {
        throw new Error(`Cannot start Noobot service: endpoint state is ${state}.`);
      }
      await prepareRuntimeParams(config, { offline: true });
      sendStatus({ phase: "starting", message: "Starting Noobot service..." });
      startNoobotService(config);
    }
    await waitForHealthyService();
    sendStatus({ phase: "ready", message: "Noobot service is ready." });
  }

  function startNoobotService(configState) {
    throwIfStartupInterrupted();
    const isPackaged = app.isPackaged;
    const command = process.execPath;
    const cwd = isPackaged ? packagedBackendRoot : repoRoot;
    const userDataPath = app.getPath("userData");
    const globalConfigPath = configState.globalConfigPath;
    const launchId = randomUUID();
    serviceLaunch = {
      launchId,
      env: { [WORKSPACE_ROOT_ENV]: configState.workspaceRootPath },
    };
    const { startupContextPath, dependencyEnv, dependencySummary } = writeStartupContext({
      isPackaged,
      userDataPath,
      cwd,
      configState,
    });
    const args = [path.join(cwd, "service", "app.js"), "--startup-context", startupContextPath];
    sendStatus({
      phase: "starting",
      message: [
        `Starting Noobot service process...`,
        `command=${command}`,
        `args=${args.join(" ")}`,
        `cwd=${cwd}`,
        `log=${getLogFilePath("service.log")}`,
        `globalConfig=${globalConfigPath}`,
        `dependencies=${JSON.stringify(dependencySummary)}`,
        `startupContext=${startupContextPath}`,
      ].join("\n"),
    });
    managedServiceProcess = spawnProcess(command, args, {
      cwd,
      env: {
        ...process.env,
        ...dependencyEnv,
        ELECTRON_RUN_AS_NODE: "1",
        PORT: String(servicePort),
        NOOBOT_USER_DATA_DIR: userDataPath,
        NOOBOT_CONFIG_DIR: configState.configDir,
        NOOBOT_DATA_DIR: path.join(userDataPath, "data"),
        NOOBOT_LOG_DIR: path.join(userDataPath, "logs"),
        NOOBOT_GLOBAL_CONFIG_PATH: globalConfigPath,
        NOOBOT_WORKSPACE_ROOT: configState.workspaceRootPath,
        NOOBOT_WORKSPACE_TEMPLATE_PATH: configState.workspaceTemplatePath,
        [STARTUP_LAUNCH_ID_ENV]: launchId,
      },
      stdio: "pipe",
      detached: usesDetachedProcessGroup(),
      windowsHide: true,
    });
    managedProcessTrees.add(managedServiceProcess);

    managedServiceProcess.stdout?.on("data", (chunk) => {
      const message = chunk.toString();
      appendServiceLog(message);
      sendStatus({ phase: "service-log", message });
    });
    managedServiceProcess.stderr?.on("data", (chunk) => {
      const message = chunk.toString();
      appendServiceLog(message);
      sendStatus({ phase: "service-log", message });
    });
    managedServiceProcess.once("error", (error) => {
      managedServiceProcess = null;
      sendStatus({
        phase: "error",
        message: `Failed to start Noobot service process: ${error?.message || String(error)}`,
      });
    });
    managedServiceProcess.once("exit", (code, signal) => {
      const wasManaged = managedServiceProcess;
      managedServiceProcess = null;
      if (wasManaged) handleManagedChildExit("service", code, signal);
    });
  }

  function startAgentProxy() {
    throwIfStartupInterrupted();
    if (managedAgentProxyProcess) return;
    const isPackaged = app.isPackaged;
    const command = process.execPath;
    const cwd = isPackaged ? packagedBackendRoot : repoRoot;
    const args = [path.join(cwd, "agent-proxy", "agent-proxy.js")];
    const frontendRoot = isPackaged ? path.join(process.resourcesPath, "frontend") : "";
    const configState =
      getDesktopConfigState() ||
      ensureDesktopGlobalConfig({ isPackaged, userDataPath: app.getPath("userData") });
    setDesktopConfigState(configState);
    const dependencyEnv = buildDependencyRuntimeEnv({
      app,
      backendRoot: isPackaged ? packagedBackendRoot : repoRoot,
    });
    const dependencySummary = {
      ...summarizeDependencyRuntimeEnv(dependencyEnv),
      sourceSummary: summarizeDependencySources({ runtimeEnv: dependencyEnv, app }),
    };
    sendStatus({
      phase: "starting",
      message: [
        `Starting Noobot agent proxy process...`,
        `command=${command}`,
        `args=${args.join(" ")}`,
        `cwd=${cwd}`,
        `health=${agentProxyHealthUrl}`,
        `log=${getLogFilePath("agent-proxy.log")}`,
        `frontend=${frontendRoot || "dev-server"}`,
        `dependencies=${JSON.stringify(dependencySummary)}`,
      ].join("\n"),
    });
    managedAgentProxyProcess = spawnProcess(command, args, {
      cwd,
      env: {
        ...process.env,
        ...dependencyEnv,
        ELECTRON_RUN_AS_NODE: "1",
        AGENT_PROXY_PORT: String(agentProxyPort),
        AGENT_PROXY_HOST: "127.0.0.1",
        AGENT_PROXY_UPSTREAM_HTTP_BASE: serviceOrigin,
        AGENT_PROXY_UPSTREAM_WS_URL: `ws://127.0.0.1:${servicePort}/chat/ws`,
        AGENT_PROXY_FRONTEND_ROOT: frontendRoot,
        AGENT_PROXY_HTTP_RATE_LIMIT_ENABLED: "0",
        AGENT_PROXY_WS_RATE_LIMIT_ENABLED: "0",
        NOOBOT_WORKSPACE_ROOT: configState.workspaceRootPath,
      },
      stdio: "pipe",
      detached: usesDetachedProcessGroup(),
      windowsHide: true,
    });
    managedProcessTrees.add(managedAgentProxyProcess);
    managedAgentProxyProcess.stdout?.on("data", (chunk) => {
      const message = chunk.toString();
      appendAgentProxyLog(message);
      sendStatus({ phase: "agent-proxy-log", message });
    });
    managedAgentProxyProcess.stderr?.on("data", (chunk) => {
      const message = chunk.toString();
      appendAgentProxyLog(message);
      sendStatus({ phase: "agent-proxy-log", message });
    });
    managedAgentProxyProcess.once("error", (error) => {
      managedAgentProxyProcess = null;
      sendStatus({
        phase: "error",
        message: `Failed to start Noobot agent proxy process: ${error?.message || String(error)}`,
      });
    });
    managedAgentProxyProcess.once("exit", (code, signal) => {
      const wasManaged = managedAgentProxyProcess;
      managedAgentProxyProcess = null;
      if (wasManaged) handleManagedChildExit("agent proxy", code, signal);
    });
  }

  async function waitForHealthyService() {
    let lastStatusKey = "";
    while (managedServiceProcess) {
      throwIfStartupInterrupted();
      const healthy = await isHealthy(healthUrl);
      throwIfStartupInterrupted();
      if (healthy) return;
      const startup = await readStartupState(serviceLaunch);
      if (startup.state === SERVICE_STARTUP_STATES.FAILED) {
        throw new Error(`Noobot service startup failed (${startup.event}).`);
      }
      const { liveness, idleMs } = assessServiceStartupLiveness(startup, {
        now: now(),
      });
      if (liveness === SERVICE_STARTUP_LIVENESS.UNRESPONSIVE) {
        throw new Error(
          `Noobot service stopped responding during startup (no heartbeat for ${Math.round(idleMs / 1000)}s).`,
        );
      }
      if (startup.progress) {
        const stalledMinutes =
          liveness === SERVICE_STARTUP_LIVENESS.STALLED ? Math.floor(idleMs / 60000) : 0;
        const statusKey = JSON.stringify([startup.progress, stalledMinutes]);
        if (statusKey !== lastStatusKey) {
          lastStatusKey = statusKey;
          sendStatus({ phase: "upgrading", progress: startup.progress, stalledMinutes });
        }
      }
      await sleep(pollIntervalMs);
    }
    throwIfStartupInterrupted();
    throw new Error("Noobot service exited before becoming healthy.");
  }

  async function waitForHealthyAgentProxy() {
    const startedAt = Date.now();
    while (Date.now() - startedAt < agentProxyStartupTimeoutMs) {
      throwIfStartupInterrupted();
      const healthy = await isHealthy(agentProxyHealthUrl);
      throwIfStartupInterrupted();
      if (healthy) return true;
      await sleep(pollIntervalMs);
    }
    return false;
  }

  function throwIfStartupInterrupted() {
    if (stopping) throw new Error("Noobot backend startup stopped.");
    if (startupInterruption) throw new Error(startupInterruption);
  }

  async function ensureAgentProxyStarted() {
    throwIfStartupInterrupted();
    sendStatus({ phase: "starting", message: "Starting Noobot agent proxy..." });
    syncPackagedProxyConfigs();
    if (!(await isHealthy(agentProxyHealthUrl))) {
      startAgentProxy();
      if (!(await waitForHealthyAgentProxy())) {
        throw new Error(
          `Noobot agent proxy did not become healthy within ${agentProxyStartupTimeoutMs}ms.`,
        );
      }
    }
    throwIfStartupInterrupted();
    sendStatus({ phase: "ready", message: "Noobot agent proxy is ready." });
  }

  function ensureBackendProcessesReady() {
    backendReadinessPromise ??= (async () => {
      await ensureServiceProcessReady();
      if (app.isPackaged) await ensureAgentProxyStarted();
    })().finally(() => {
      backendReadinessPromise = null;
    });
    return backendReadinessPromise;
  }

  async function ensureServiceStarted() {
    if (serviceStartupPromise) return serviceStartupPromise;
    startupInterruption = "";
    throwIfStartupInterrupted();
    serviceStartupPromise = (async () => {
      setDesktopConfigState(
        ensureDesktopGlobalConfig({
          isPackaged: app.isPackaged,
          userDataPath: app.getPath("userData"),
        }),
      );
      sendStatus({ phase: "checking", message: `Checking ${healthUrl}` });
      if (getDesktopConfigState().superAdmin?.missing) {
        await requestSuperAdminConfig(getDesktopConfigState().superAdmin);
        setDesktopConfigState(
          ensureDesktopGlobalConfig({
            isPackaged: app.isPackaged,
            userDataPath: app.getPath("userData"),
          }),
        );
      }
      if (getDesktopConfigState().missingParams.length) {
        await requestMissingConfigParams(getDesktopConfigState().missingParams);
        setDesktopConfigState(
          ensureDesktopGlobalConfig({
            isPackaged: app.isPackaged,
            userDataPath: app.getPath("userData"),
          }),
        );
      }
      const dependencies = await inspectDependencies();
      if (dependencies.some((dependency) => !dependency.available)) {
        await requestDependencySetup(dependencies);
      }
      throwIfStartupInterrupted();
      await ensureBackendProcessesReady();
      throwIfStartupInterrupted();
    })().finally(() => {
      serviceStartupPromise = null;
    });
    return serviceStartupPromise;
  }

  function stopManagedService() {
    stopping = true;
    stopPromise ??= Promise.allSettled([...managedProcessTrees].map(stopManagedChildProcess)).then(
      (results) => {
        const errors = results
          .filter((result) => result.status === "rejected")
          .map((r) => r.reason);
        if (errors.length) {
          stopPromise = null;
          throw new AggregateError(errors, "Noobot backend process cleanup failed");
        }
        managedAgentProxyProcess = null;
        managedServiceProcess = null;
      },
    );
    return stopPromise;
  }

  return { ensureServiceStarted, stopManagedService, setBackendRecoveredHandler };
}
