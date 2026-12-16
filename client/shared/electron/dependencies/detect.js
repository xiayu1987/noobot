/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { joinClientPath } from "../../path-resolver.js";
import fs from "node:fs";
import { desktopDependencyTimeouts } from "./specs.js";
import { sleep } from "./process.js";
import { resolveLibreOfficeExecutable } from "@noobot/platform-compatibility/process";

export function createDependencyDetector({
  backendRoot = "",
  appendEarlyLog = () => {},
  writeDependencyLog = () => {},
  runProcess,
  hasExistingFile,
  getDarwinManagedKeyForSpec = () => "",
  getMacManagedCommandPath = () => "",
  prependManagedDependencyPath = () => {},
} = {}) {
  async function hasPlaywrightChromium() {
    const script =
      "import('playwright').then(async ({chromium})=>{const fs=await import('node:fs');process.exit(fs.existsSync(chromium.executablePath())?0:1)}).catch(()=>process.exit(1))";
    const env = { ELECTRON_RUN_AS_NODE: "1" };
    const result = await runProcess(process.execPath, ["-e", script], {
      cwd: backendRoot || undefined,
      env,
      timeoutMs: desktopDependencyTimeouts.commandProbeMs,
    });
    return result.ok;
  }

  function getFileMode(filePath) {
    try {
      return fs.statSync(filePath).mode.toString(8);
    } catch {
      return "";
    }
  }

  async function hasCommand(command, versionArgs = ["--version"]) {
    if (process.platform === "darwin") prependManagedDependencyPath();
    appendEarlyLog(`[dependency:probe:start] command=${command}`);
    const result = await runProcess(command, versionArgs, {
      timeoutMs: desktopDependencyTimeouts.commandProbeMs,
    });
    appendEarlyLog(
      `[dependency:probe:finish] command=${command}; ok=${result.ok}; error=${result.error || ""}`,
    );
    return result.ok;
  }

  function hasMacAppBundle(appName) {
    if (process.platform !== "darwin") return false;
    const candidates = [
      joinClientPath("/Applications", appName),
      joinClientPath(process.env.HOME || "", "Applications", appName),
    ].filter(Boolean);
    appendEarlyLog(
      `[dependency:installed:mac-app:start] app=${appName}; candidates=${candidates.join(" | ")}`,
    );
    for (const candidate of candidates) {
      appendEarlyLog(`[dependency:installed:mac-app:path] app=${appName}; path=${candidate}`);
      const exists = hasExistingFile(candidate);
      appendEarlyLog(
        `[dependency:installed:mac-app:path-result] app=${appName}; path=${candidate}; exists=${exists}`,
      );
      if (exists) {
        appendEarlyLog(
          `[dependency:installed:mac-app:finish] app=${appName}; installed=true; path=${candidate}`,
        );
        return true;
      }
    }
    appendEarlyLog(`[dependency:installed:mac-app:finish] app=${appName}; installed=false`);
    return false;
  }

  function parseWindowsRegistryDefaultValue(output) {
    const lines = String(output || "").split(/\r?\n/);
    for (const line of lines) {
      const match =
        line.match(/^\s*\(Default\)\s+REG_\w+\s+(.+)\s*$/i) ||
        line.match(/^\s*默认\s+REG_\w+\s+(.+)\s*$/i);
      if (match?.[1]) return match[1].trim();
    }
    return "";
  }

  async function hasWindowsRegistryInstallPath(spec) {
    for (const registryKey of spec.win32RegistryKeys || []) {
      const result = await runProcess("reg", ["query", registryKey], {
        timeoutMs: desktopDependencyTimeouts.commandProbeMs,
      });
      if (!result.ok) continue;
      const installPath = parseWindowsRegistryDefaultValue(result.stdout);
      if (!installPath) continue;
      const command = resolveLibreOfficeExecutable({ platform: "win32", sourceEnv: {} });
      const candidates = [
        joinClientPath(installPath, command),
        joinClientPath(installPath, "program", command),
      ];
      if (candidates.some(hasExistingFile)) return true;
    }
    return false;
  }

  async function hasWindowsWingetPackage(spec) {
    if (!spec.win32WingetPackages?.length || !(await findAvailableCommand(["winget"])))
      return false;
    for (const packageId of spec.win32WingetPackages) {
      const result = await runProcess(
        "winget",
        ["list", "--id", packageId, "--exact", "--accept-source-agreements"],
        {
          timeoutMs: desktopDependencyTimeouts.packageQueryMs,
        },
      );
      if (
        result.ok &&
        String(result.stdout || "")
          .toLowerCase()
          .includes(packageId.toLowerCase())
      )
        return true;
    }
    return false;
  }

  async function hasWindowsInstallation(spec) {
    if (await hasWindowsRegistryInstallPath(spec)) return true;
    const roots = [
      process.env.ProgramFiles,
      process.env["ProgramFiles(x86)"],
      process.env.ProgramData,
      process.env.LOCALAPPDATA,
      process.env.APPDATA,
      "C:\\",
    ].filter(Boolean);
    for (const root of new Set(roots)) {
      for (const relative of spec.win32ExecutableCandidates || []) {
        if (hasExistingFile(joinClientPath(root, relative))) return true;
      }
    }
    return hasWindowsWingetPackage(spec);
  }

  async function isDependencyInstalled(spec) {
    if (spec.managedInstaller === "playwright") return hasPlaywrightChromium();
    const details = {
      label: spec.label || "",
      platform: process.platform,
      managedCommand: spec.managedCommand || "",
      checkCommands: (spec.checkCommands || []).join(","),
      keys: Object.keys(spec).join(","),
    };
    appendEarlyLog(
      `[dependency:installed:start] label=${details.label}; platform=${details.platform}; managedCommand=${details.managedCommand}; checkCommands=${details.checkCommands}; keys=${details.keys}`,
    );
    writeDependencyLog("installed:start", details);
    if (process.platform === "darwin" && spec.managedCommand) {
      const managedKey = getDarwinManagedKeyForSpec(spec);
      const managedPath = managedKey
        ? getMacManagedCommandPath(managedKey, spec.managedCommand)
        : "";
      const managedExists = hasExistingFile(managedPath);
      writeDependencyLog("installed:managed:path", {
        label: spec.label,
        key: managedKey,
        command: spec.managedCommand,
        path: managedPath,
        exists: managedExists,
        mode: managedExists ? getFileMode(managedPath) : "",
      });
      if (managedExists) {
        const { versionArgs = ["--version"] } = spec;
        const result = await runProcess(managedPath, versionArgs, {
          timeoutMs: desktopDependencyTimeouts.commandProbeMs,
        });
        writeDependencyLog("installed:managed:probe", {
          label: spec.label,
          key: managedKey,
          command: spec.managedCommand,
          args: versionArgs.join(" "),
          path: managedPath,
          ok: result.ok,
          code: result.code,
          error: result.error,
          stdout: String(result.stdout || "").slice(0, 500),
          stderr: String(result.stderr || "").slice(0, 1000),
        });
        appendEarlyLog(
          `[dependency:installed:managed:probe] label=${spec.label}; path=${managedPath}; ok=${result.ok}; code=${result.code ?? ""}; error=${result.error || ""}; stderr=${String(result.stderr || "").slice(0, 500)}`,
        );
        if (result.ok) {
          prependManagedDependencyPath();
          appendEarlyLog(
            `[dependency:installed:finish] label=${spec.label}; installed=true; via=managed; path=${managedPath}`,
          );
          return true;
        }
      } else if (managedPath) {
        appendEarlyLog(
          `[dependency:installed:managed:missing] label=${spec.label}; path=${managedPath}`,
        );
      }
    }
    if (process.platform === "darwin" && spec.darwinAppBundle) {
      appendEarlyLog(
        `[dependency:installed:mac-app] label=${spec.label}; app=${spec.darwinAppBundle}`,
      );
      if (hasMacAppBundle(spec.darwinAppBundle)) {
        appendEarlyLog(
          `[dependency:installed:finish] label=${spec.label}; installed=true; via=mac-app`,
        );
        return true;
      }
    }
    for (const command of spec.checkCommands || []) {
      appendEarlyLog(`[dependency:installed:command] label=${spec.label}; command=${command}`);
      const installed = await hasCommand(command, spec.versionArgs);
      appendEarlyLog(
        `[dependency:installed:command-result] label=${spec.label}; command=${command}; installed=${installed}`,
      );
      if (installed) {
        appendEarlyLog(
          `[dependency:installed:finish] label=${spec.label}; installed=true; via=command; command=${command}`,
        );
        return true;
      }
    }
    if (process.platform === "win32" && (await hasWindowsInstallation(spec))) return true;
    appendEarlyLog(`[dependency:installed:finish] label=${spec.label}; installed=false`);
    return false;
  }

  async function waitForDependencyInstalled(
    spec,
    {
      timeoutMs = TIME_THRESHOLDS.desktop.dependencyDetectTimeoutMs,
      intervalMs = TIME_THRESHOLDS.desktop.dependencyDetectIntervalMs,
    } = {},
  ) {
    appendEarlyLog(
      `[dependency:wait:start] label=${spec?.label || ""}; platform=${process.platform}; managedCommand=${spec?.managedCommand || ""}; timeoutMs=${timeoutMs}; intervalMs=${intervalMs}`,
    );
    writeDependencyLog("wait:start", {
      label: spec?.label || "",
      platform: process.platform,
      managedCommand: spec?.managedCommand || "",
      timeoutMs,
      intervalMs,
    });
    const deadline = Date.now() + timeoutMs;
    let attempt = 0;
    while (Date.now() <= deadline) {
      attempt += 1;
      appendEarlyLog(`[dependency:wait:attempt] label=${spec?.label || ""}; attempt=${attempt}`);
      writeDependencyLog("wait:attempt", { label: spec?.label || "", attempt }, { debug: true });
      if (await isDependencyInstalled(spec)) {
        appendEarlyLog(
          `[dependency:wait:finish] label=${spec?.label || ""}; installed=true; attempts=${attempt}`,
        );
        writeDependencyLog("wait:finish", {
          label: spec?.label || "",
          installed: true,
          attempts: attempt,
        });
        return true;
      }
      await sleep(intervalMs);
    }
    appendEarlyLog(
      `[dependency:wait:finish] label=${spec?.label || ""}; installed=false; attempts=${attempt}`,
    );
    writeDependencyLog("wait:finish", {
      label: spec?.label || "",
      installed: false,
      attempts: attempt,
    });
    return false;
  }

  async function findAvailableCommand(commands = []) {
    writeDependencyLog("find-command:start", { commands: commands.join(",") }, { debug: true });
    for (const command of commands) {
      writeDependencyLog("find-command:probe", { command }, { debug: true });
      if (await hasCommand(command)) {
        writeDependencyLog("find-command:found", { command });
        return command;
      }
    }
    writeDependencyLog("find-command:missing", { commands: commands.join(",") });
    return "";
  }

  return {
    findAvailableCommand,
    hasCommand,
    hasMacAppBundle,
    hasWindowsRegistryInstallPath,
    hasWindowsWingetPackage,
    hasPlaywrightChromium,
    isDependencyInstalled,
    parseWindowsRegistryDefaultValue,
    waitForDependencyInstalled,
  };
}
