/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { readFile, access } from "node:fs/promises";
import path from "node:path";
import { isObjectLike } from "@noobot/shared/value";
import {
  getFirstPartyCodeFiles,
  isFirstPartyProductionPath,
  readRootWorkspacePaths,
} from "./source-inventory.mjs";

const RUNTIME_ENTRIES = Object.freeze({
  ".": [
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
  let source;
  try {
    source = await readFile(path.join(root, directory, "manifest.json"), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const manifest = JSON.parse(source);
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
