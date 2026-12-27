/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { readFile, access } from "node:fs/promises";
import path from "node:path";
import { loadPluginManifest } from "@noobot/plugin-protocol/manifest-node";
import { isObjectLike } from "@noobot/shared/value";
import {
  getFirstPartyCodeFiles,
  isFirstPartyProductionPath,
  readRootWorkspacePaths,
} from "./source-inventory.mjs";

const RUNTIME_ENTRIES = Object.freeze({
  ".": [
    "scripts/quality/android/inventory.mjs",
    "client/android/check-recovery.mjs",
    "client/android/termux-command.mjs",
    "client/android/verify-agent.mjs",
    "client/android/verify-background.mjs",
    "client/android/verify-capabilities.mjs",
    "client/android/check-capabilities.mjs",
    "client/android/check-termux.mjs",
    "client/android/verify-recovery.mjs",
    "client/android/verify-runtime.mjs",
    "client/android/verify-termux.mjs",
    "client/android/verify-ubuntu.mjs",
    "client/android/tests/accessibility/verify-ui.mjs",
    "client/android/tests/accessibility/verify-accessibility-script.mjs",
    "client/android/tests/accessibility/verify-accessibility-agent.mjs",
    "client/android/tests/accessibility/check-accessibility-script.mjs",
    "scripts/analyze-log-duplicates.mjs",
    "scripts/capture-character-animation-runtime.mjs",
    "scripts/generate-character-animation-demo.mjs",
    "scripts/migrate-attachment-record-v1.mjs",
    "scripts/remove-source-comments.mjs",
    "scripts/e2e-docker/prepare-workspace.mjs",
  ],
  agent: ["scripts/model-access-test/public/app.js"],
});

const PRODUCTION_ENTRIES = Object.freeze({
  ".": [
    "client/android/start.cjs",
    "ecosystem.noobot.config.cjs",
    "scripts/lib/runtime-topology-cli.mjs",
    "scripts/validate-pm2-processes.mjs",
    "scripts/wait-runtime-ready.mjs",
    "user-template/default-user/services/weather-service-handler.js",
    "user-template/default-user/services/web-search-service-handler.js",
  ],
  service: ["scripts/project-launcher.js"],
  "client/mac": ["src/main.js"],
  "client/noobot-chat": ["vite.config.js"],
  "client/shared": ["electron/preload.cjs"],
  "client/windows": ["src/main.js"],
});

const CONVENTIONAL_ENTRY = /^(?:index|cli|main|src\/(?:index|main))\.[cm]?js$/u;

export function isProductionAuditPath(file) {
  const productLauncher = file.startsWith("service/scripts/project-launcher/");
  return (
    isFirstPartyProductionPath(file) &&
    (productLauncher || !/(?:^|\/)(?:scripts|examples)\//u.test(file)) &&
    !/\.e2e\.[cm]?js$/iu.test(file)
  );
}

function manifestModules(value) {
  if (!isObjectLike(value)) return [];
  return Object.entries(value).flatMap(([key, child]) =>
    key === "module" && typeof child === "string" ? [child] : manifestModules(child),
  );
}

async function pluginEntries(root, directory) {
  const manifest = await loadPluginManifest(path.join(root, directory), { optional: true });
  if (!manifest) return [];
  return [...Object.values(manifest.entries), ...manifestModules(manifest.contributes)];
}

export async function createDeadCodeConfig(root) {
  const workspacePaths = await readRootWorkspacePaths(root);
  const files = await getFirstPartyCodeFiles({ repositoryRoot: root, includeTests: true });
  const workspaces = {};
  for (const directory of [".", ...workspacePaths]) {
    const prefix = directory === "." ? "" : `${directory}/`;
    const workspaceFiles = files.filter((file) =>
      prefix
        ? file.startsWith(prefix)
        : !workspacePaths.some((entry) => file.startsWith(`${entry}/`)),
    );
    const project = workspaceFiles.map(
      (file) => `${file.slice(prefix.length)}${isProductionAuditPath(file) ? "!" : ""}`,
    );
    const manifest = JSON.parse(await readFile(path.join(root, directory, "package.json"), "utf8"));
    const runtimeEntries = RUNTIME_ENTRIES[directory] ?? [];
    const productionEntries = [
      ...(PRODUCTION_ENTRIES[directory] ?? []),
      manifest.build?.afterPack,
    ].filter(Boolean);
    for (const entry of [...runtimeEntries, ...productionEntries]) {
      await access(path.join(root, directory, entry));
    }
    const conventionalEntries = workspaceFiles
      .map((file) => file.slice(prefix.length))
      .filter((file) => CONVENTIONAL_ENTRY.test(file) && !productionEntries.includes(file));
    workspaces[directory] = {
      entry: [
        ...conventionalEntries,
        "**/*.{test,spec,e2e}.{js,mjs,cjs}",
        ...runtimeEntries,
        ...["index.html", ...productionEntries, ...(await pluginEntries(root, directory))].map(
          (entry) => `${entry}!`,
        ),
      ],
      project,
    };
  }
  return { include: ["files", "exports", "nsExports", "dependencies"], workspaces };
}
