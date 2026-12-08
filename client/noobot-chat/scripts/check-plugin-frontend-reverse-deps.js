#!/usr/bin/env node
/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import fs from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { init, parse } from "es-module-lexer";
import { clientFilePath as path } from "@noobot/client-shared/path-resolver";
import { vueScriptRegions } from "../../../scripts/lib/vue-script-regions.mjs";
import { discoverPluginFrontendDirectories } from "./plugin-frontend-directories.js";
import clientPackage from "../package.json" with { type: "json" };

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(projectRoot, "../..");
const clientSourceRoot = path.resolve(projectRoot, "src");
const pluginRoot = path.resolve(repoRoot, "plugin");
const targetExtensions = new Set([".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".vue"]);
const ignoredDirectories = new Set(["build", "coverage", "dist", "node_modules"]);
const clientPackagePrefix = `${clientPackage.name}/`;

function isInside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function stripResourceSuffix(specifier) {
  const suffixAt = specifier.search(/[?#]/);
  return suffixAt < 0 ? specifier : specifier.slice(0, suffixAt);
}

function classifyFrontendImport(importer, specifier) {
  if (typeof specifier !== "string" || !specifier) return null;
  if (specifier.startsWith("./") || specifier.startsWith("../")) {
    const target = path.resolve(path.dirname(importer), stripResourceSuffix(specifier));
    if (isInside(clientSourceRoot, target)) {
      return "plugin frontend must not import client source by relative file path";
    }
    return null;
  }
  if (specifier !== clientPackage.name && !specifier.startsWith(clientPackagePrefix)) return null;
  const exportKey = `.${specifier.slice(clientPackage.name.length)}`;
  if (Object.hasOwn(clientPackage.exports, exportKey)) return null;
  return "plugin frontend must use an exported noobot-chat/plugin-api subpath";
}

export async function inspectFrontendSource(filePath, content) {
  await init;
  const violations = [];
  let regions;
  try {
    regions = vueScriptRegions(filePath, content);
  } catch (error) {
    return [{ specifier: "", reason: error.message }];
  }
  for (const { source: script } of regions) {
    let imports;
    try {
      [imports] = parse(script, filePath);
    } catch (error) {
      violations.push({ specifier: "", reason: `module parse failed: ${error.message}` });
      continue;
    }
    for (const moduleImport of imports) {
      const specifier = moduleImport.specifier;
      const reason = classifyFrontendImport(filePath, specifier);
      if (reason) violations.push({ specifier, reason });
    }
  }
  return violations;
}

async function visitFrontendFiles(rootDir, visit) {
  const entries = await fs.readdir(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory() && ignoredDirectories.has(entry.name)) continue;
    const absolute = path.resolve(rootDir, entry.name);
    if (entry.isDirectory()) await visitFrontendFiles(absolute, visit);
    else if (entry.isFile() && targetExtensions.has(path.extname(entry.name).toLowerCase()))
      await visit(absolute);
  }
}

export async function checkPluginFrontendBoundaries(pluginDirectory) {
  const violations = [];
  const inspectFile = async (filePath) => {
    const content = await fs.readFile(filePath, "utf8");
    for (const violation of await inspectFrontendSource(filePath, content)) {
      violations.push({ filePath, ...violation });
    }
  };
  for (const frontendDir of discoverPluginFrontendDirectories(pluginDirectory)) {
    await visitFrontendFiles(frontendDir, inspectFile);
  }
  return violations;
}

async function main() {
  const violations = await checkPluginFrontendBoundaries(pluginRoot);
  if (!violations.length) {
    console.log("[plugin-frontend-boundary] ok: package exports are the only client API boundary");
    return;
  }
  console.error("[plugin-frontend-boundary] found forbidden imports:");
  for (const { filePath, specifier, reason } of violations) {
    const relativeFile = path.relative(repoRoot, filePath).replaceAll("\\", "/");
    console.error(`- ${relativeFile}: ${reason}: ${JSON.stringify(specifier)}`);
  }
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error("[plugin-frontend-boundary] failed:", error?.message || error);
    process.exitCode = 1;
  });
}
