/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { normalizePlatform, PLATFORM } from "@noobot/platform-compatibility/platform";
import { dependencySpecs, desktopDependencyTimeouts } from "./specs.js";
import { createDependencyError, getDependencyErrorMeta, withTimeout } from "./process.js";
import { getDependencyProxyEnv, maskDependencyProxyUrl } from "./proxy.js";
import { joinClientPath } from "../../path-resolver.js";
import { text } from "@noobot/shared/value";

export function createDependencyInstaller({
  backendRoot = "",
  appendEarlyLog = () => {},
  writeDependencyLog = () => {},
  sendStatus = () => {},
  runProcess,
  findAvailableCommand,
  isDependencyInstalled,
  waitForDependencyInstalled,
  installLibreOfficeFromDmg,
  installManagedDependencyMac,
  getDependencyProxyUrl = () => "",
} = {}) {
  function containsDocumentFoundationDownloadOrigin(value = "") {
    const expectedHostname = "download.documentfoundation.org";
    for (const rawToken of String(value || "").split(/\s+/)) {
      const token = rawToken.replace(/^[('"<]+|[)'">,;:.]+$/g, "");
      if (token.toLowerCase() === expectedHostname) return true;
      try {
        if (new URL(token).hostname.toLowerCase() === expectedHostname) return true;
      } catch {
        void 0;
      }
    }
    return false;
  }

  function getPlaywrightInstallCommand() {
    const nodeCommand = process.execPath;
    const cliPath = joinClientPath(backendRoot, "node_modules", "playwright", "cli.js");
    return {
      command: nodeCommand,
      args: [cliPath, "install", "chromium"],
      env: {
        ELECTRON_RUN_AS_NODE: "1",
      },
    };
  }

  function getProxyRunOptions() {
    const proxyUrl = text(getDependencyProxyUrl());
    return {
      env: getDependencyProxyEnv(proxyUrl),
      masked: maskDependencyProxyUrl(proxyUrl),
      enabled: Boolean(proxyUrl),
    };
  }

  function buildWindowsWingetInstallArgs(packageId) {
    return [
      "install",
      "--id",
      packageId,
      "--exact",
      "--source",
      "winget",
      "--accept-package-agreements",
      "--accept-source-agreements",
      "--disable-interactivity",
    ];
  }

  function compactProcessOutput(result) {
    const raw = text(result?.stderr || result?.stdout || result?.error);
    if (raw.length <= 1600) return raw;
    return `${raw.slice(0, 700)}\n...\n${raw.slice(-900)}`;
  }

  function classifyInstallFailure({ result, label }) {
    const detail = compactProcessOutput(result);
    const inputText = `${detail}\n${result?.error || ""}`.toLowerCase();
    if (result?.code === -1 && inputText.includes("timed out")) {
      return {
        detail,
        failureKind: "timeout",
        retryable: true,
        message: `Failed to install ${label}. The installer timed out. Please retry, or install ${label} manually before restarting Noobot.${detail ? ` ${detail}` : ""}`,
      };
    }
    if (
      result?.code === 1602 ||
      inputText.includes("你已取消安装") ||
      inputText.includes("cancelled") ||
      inputText.includes("canceled")
    ) {
      return {
        detail,
        failureKind: "user-cancelled",
        retryable: true,
        message: `Failed to install ${label}. The installer was cancelled. Please retry and accept the installer prompts, or install ${label} manually before restarting Noobot.${detail ? ` ${detail}` : ""}`,
      };
    }
    if (
      inputText.includes("msstore") ||
      inputText.includes("source agreement") ||
      inputText.includes("source agreements") ||
      inputText.includes("协议")
    ) {
      return {
        detail,
        failureKind: "source-agreement",
        retryable: true,
        message: `Failed to install ${label}. The Windows package source requires an agreement or region confirmation. Please retry, or run winget once manually to accept the source agreement.${detail ? ` ${detail}` : ""}`,
      };
    }
    if (
      inputText.includes("downloading") ||
      inputText.includes("download failed") ||
      inputText.includes("正在下载") ||
      inputText.includes("下载失败") ||
      containsDocumentFoundationDownloadOrigin(detail)
    ) {
      return {
        detail,
        failureKind: "download",
        retryable: true,
        message: `Failed to download ${label}. Please check the network or configure a dependency download proxy, then retry.${detail ? ` ${detail}` : ""}`,
      };
    }
    return {
      detail,
      failureKind: "installer",
      retryable: false,
      message: `Failed to install ${label}.${detail ? ` ${detail}` : ""}`,
    };
  }

  function brewInstallArgs({ brew, cask }) {
    return cask ? ["install", "--cask", brew] : ["install", brew];
  }

  async function buildDependencyInstallCommand(spec) {
    writeDependencyLog(
      "install-command:build:start",
      { label: spec.label, platform: process.platform },
      { debug: true },
    );
    if (spec.managedInstaller === "playwright") return getPlaywrightInstallCommand();
    const packages = spec.packages?.[process.platform] || {};
    const platform = normalizePlatform(process.platform);
    if (platform === PLATFORM.WINDOWS) {
      if (packages.winget && (await findAvailableCommand(["winget"])))
        return { command: "winget", args: buildWindowsWingetInstallArgs(packages.winget) };
      if (packages.choco && (await findAvailableCommand(["choco"])))
        return { command: "choco", args: ["install", packages.choco, "-y"] };
    }
    if (platform === PLATFORM.MACOS) {
      if (packages.brew && (await findAvailableCommand(["brew"])))
        return { command: "brew", args: brewInstallArgs(packages) };
    }
    if (platform === PLATFORM.LINUX) {
      if (packages.apt && (await findAvailableCommand(["apt-get"]))) {
        const isRoot = typeof process.getuid === "function" && process.getuid() === 0;
        return isRoot
          ? { command: "apt-get", args: ["install", "-y", packages.apt] }
          : { command: "sudo", args: ["-n", "apt-get", "install", "-y", packages.apt] };
      }
      const isRoot = typeof process.getuid === "function" && process.getuid() === 0;
      if (packages.dnf && (await findAvailableCommand(["dnf"])))
        return isRoot
          ? { command: "dnf", args: ["install", "-y", packages.dnf] }
          : { command: "sudo", args: ["-n", "dnf", "install", "-y", packages.dnf] };
      if (packages.yum && (await findAvailableCommand(["yum"])))
        return isRoot
          ? { command: "yum", args: ["install", "-y", packages.yum] }
          : { command: "sudo", args: ["-n", "yum", "install", "-y", packages.yum] };
      if (packages.pacman && (await findAvailableCommand(["pacman"])))
        return isRoot
          ? { command: "pacman", args: ["-S", "--noconfirm", packages.pacman] }
          : { command: "sudo", args: ["-n", "pacman", "-S", "--noconfirm", packages.pacman] };
    }
    writeDependencyLog("install-command:build:missing", {
      label: spec.label,
      platform: process.platform,
    });
    return null;
  }

  async function installLibreOfficeWithoutManager(key, spec) {
    writeDependencyLog("dmg:install:start", { key, label: spec.label });
    try {
      await installLibreOfficeFromDmg(spec);
      writeDependencyLog("dmg:install:finish", { key, label: spec.label });
      sendStatus({
        phase: "dependency",
        message: `${spec.label} DMG installer finished. Verifying availability...`,
      });
      if (!(await waitForDependencyInstalled(spec))) {
        throw createDependencyError(
          `${spec.label} DMG installation finished, but it is not available yet. Please restart Noobot or install it manually if /Applications/LibreOffice.app is still missing.`,
          { failureKind: "verification" },
        );
      }
      writeDependencyLog("verify:finish", { key, label: spec.label, method: "dmg" });
      sendStatus({ phase: "dependency", message: `${spec.label} installed.` });
      return { key, ok: true, installed: true, method: "dmg" };
    } catch (error) {
      const meta = getDependencyErrorMeta(error);
      const message = `Failed to auto-install ${spec.label} without Homebrew. ${error?.message || String(error)}`;
      writeDependencyLog("dmg:install:error", { key, label: spec.label, error });
      sendStatus({
        phase: "dependency-missing",
        message,
        dependency: key,
        retryable: meta.retryable,
        failureKind: meta.failureKind,
      });
      throw createDependencyError(message, meta);
    }
  }

  async function installManagedMacWithoutManager(key, spec) {
    writeDependencyLog("managed:install:start", { key, label: spec.label });
    try {
      const result = await installManagedDependencyMac(key, spec);
      writeDependencyLog("managed:install:finish", {
        key,
        label: spec.label,
        ok: result?.ok === true,
        method: result?.method || "managed",
        path: result?.path || "",
      });
      if (result?.ok !== true && !(await waitForDependencyInstalled(spec))) {
        throw createDependencyError(
          `${spec.label} managed installation finished, but it is not available yet. Please restart Noobot or install it manually.`,
          { failureKind: "verification" },
        );
      }
      sendStatus({ phase: "dependency", message: `${spec.label} installed.` });
      return {
        key,
        ok: true,
        installed: true,
        method: result?.method || "managed",
        path: result?.path || "",
      };
    } catch (error) {
      const meta = getDependencyErrorMeta(error);
      const envHint =
        key === "ffmpeg"
          ? "NOOBOT_FFMPEG_MAC_URL"
          : "NOOBOT_NODEJS_MAC_URL / NOOBOT_NODEJS_MAC_VERSION";
      const message = `Failed to auto-install ${spec.label} without Homebrew. ${error?.message || String(error)} You can override the download with ${envHint}.`;
      writeDependencyLog("managed:install:error", { key, label: spec.label, error });
      sendStatus({
        phase: "dependency-missing",
        message,
        dependency: key,
        retryable: meta.retryable,
        failureKind: meta.failureKind,
      });
      throw createDependencyError(message, meta);
    }
  }

  function installerUnavailable(key, spec) {
    const message =
      normalizePlatform(process.platform) === PLATFORM.MACOS && spec.packages?.darwin?.brew
        ? `Cannot auto-install ${spec.label}: Homebrew was not found. Please install ${spec.label} manually or install Homebrew and run: brew ${brewInstallArgs(spec.packages.darwin).join(" ")}`
        : `Cannot auto-install ${spec.label}: no supported package manager was found.`;
    writeDependencyLog("missing:no-installer", { key, label: spec.label, message });
    sendStatus({
      phase: "dependency-missing",
      message,
      dependency: key,
      retryable: false,
      failureKind: "installer-unavailable",
    });
    throw createDependencyError(message, { failureKind: "installer-unavailable" });
  }

  function installWithoutPackageManager(key, spec) {
    const isMac = normalizePlatform(process.platform) === PLATFORM.MACOS;
    if (isMac && key === "libreoffice") return installLibreOfficeWithoutManager(key, spec);
    if (isMac && (key === "ffmpeg" || key === "nodejs"))
      return installManagedMacWithoutManager(key, spec);
    return installerUnavailable(key, spec);
  }

  async function runInstallCommand(key, spec, installCommand) {
    writeDependencyLog("install:start", {
      key,
      label: spec.label,
      command: [installCommand.command, ...(installCommand.args || [])].join(" "),
      timeoutMs: desktopDependencyTimeouts.installMs,
    });
    const proxy = getProxyRunOptions();
    writeDependencyLog("proxy:install-command", {
      key,
      label: spec.label,
      enabled: proxy.enabled,
      proxy: proxy.masked,
    });
    const promptHint =
      normalizePlatform(process.platform) === PLATFORM.WINDOWS
        ? " Please accept any Windows installer prompts if they appear."
        : "";
    const installerName = installCommand.command;
    sendStatus({
      phase: "dependency",
      message: `Installing ${spec.label} via ${installerName}... This may take several minutes.${promptHint}`,
    });
    const installStartedAt = Date.now();
    const heartbeat = setInterval(() => {
      const elapsedSeconds = Math.max(1, Math.round((Date.now() - installStartedAt) / 1000));
      sendStatus({
        phase: "dependency",
        message: `Installing ${spec.label} via ${installerName}... still running after ${elapsedSeconds}s. Please leave Noobot open.${promptHint}`,
      });
    }, TIME_THRESHOLDS.desktop.installerProgressIntervalMs);
    let result;
    try {
      result = await runProcess(installCommand.command, installCommand.args, {
        timeoutMs: desktopDependencyTimeouts.installMs,
        env: { ...proxy.env, ...(installCommand.env || {}) },
      });
    } finally {
      clearInterval(heartbeat);
    }
    writeDependencyLog("install:finish", {
      key,
      label: spec.label,
      ok: result.ok,
      code: result.code,
      error: result.error,
    });
    if (!result.ok) {
      const failure = classifyInstallFailure({ result, label: spec.label });
      writeDependencyLog("install:error:classified", {
        key,
        label: spec.label,
        code: result.code,
        failureKind: failure.failureKind,
        retryable: failure.retryable,
        detail: failure.detail,
      });
      sendStatus({
        phase: "dependency-missing",
        message: failure.message,
        dependency: key,
        retryable: failure.retryable,
        failureKind: failure.failureKind,
      });
      throw createDependencyError(failure.message, {
        failureKind: failure.failureKind,
        retryable: failure.retryable,
      });
    }
    sendStatus({
      phase: "dependency",
      message: `${spec.label} installer finished. Verifying availability...`,
    });
    writeDependencyLog("verify:start", { key, label: spec.label });
    if (!(await waitForDependencyInstalled(spec))) {
      writeDependencyLog("verify:failed", { key, label: spec.label });
      throw createDependencyError(
        `${spec.label} installation finished, but it is not available yet. Please restart Noobot or install it manually if the command is still missing from PATH.`,
        { failureKind: "verification" },
      );
    }
    writeDependencyLog("verify:finish", { key, label: spec.label });
    sendStatus({ phase: "dependency", message: `${spec.label} installed.` });
    return { key, ok: true, installed: true };
  }

  async function ensureDependency(key, spec) {
    writeDependencyLog("ensure:start", { key, label: spec.label });
    sendStatus({ phase: "dependency", message: `Checking ${spec.label}...` });
    let installed = false;
    try {
      writeDependencyLog("check:start", {
        key,
        label: spec.label,
        timeoutMs: desktopDependencyTimeouts.checkMs,
      });
      installed = await withTimeout(
        isDependencyInstalled(spec),
        desktopDependencyTimeouts.checkMs,
        `dependency check ${spec.label}`,
        { appendEarlyLog },
      );
      writeDependencyLog("check:finish", { key, label: spec.label, installed });
    } catch (error) {
      writeDependencyLog("check:error", { key, label: spec.label, error });
      sendStatus({
        phase: "dependency",
        message: `${spec.label} check timed out or failed. Continuing with installer lookup...`,
      });
    }
    if (installed) {
      writeDependencyLog("ensure:installed", { key, label: spec.label });
      sendStatus({
        phase: "dependency",
        message: `${spec.label} is already installed. Skipping.`,
      });
      return { key, ok: true, skipped: true };
    }
    writeDependencyLog("missing:start", { key, label: spec.label, platform: process.platform });
    sendStatus({
      phase: "dependency",
      message: `${spec.label} is not installed. Looking for an installer...`,
    });
    writeDependencyLog("install-command:start", {
      key,
      label: spec.label,
      timeoutMs: desktopDependencyTimeouts.installCommandMs,
    });
    const installCommand = await withTimeout(
      buildDependencyInstallCommand(spec),
      desktopDependencyTimeouts.installCommandMs,
      `dependency installer lookup ${spec.label}`,
      { appendEarlyLog },
    );
    writeDependencyLog("install-command:finish", {
      key,
      label: spec.label,
      command: installCommand
        ? [installCommand.command, ...(installCommand.args || [])].join(" ")
        : "",
    });
    if (!installCommand) return installWithoutPackageManager(key, spec);
    return runInstallCommand(key, spec, installCommand);
  }

  async function ensureSelectedDependencies(dependencies = {}) {
    const selected = Object.entries(dependencySpecs).filter(
      ([key]) => dependencies?.[key] === true,
    );
    const results = [];
    for (const [key, spec] of selected) {
      results.push(await ensureDependency(key, spec));
    }
    return results;
  }

  return { buildDependencyInstallCommand, classifyInstallFailure, ensureSelectedDependencies };
}
