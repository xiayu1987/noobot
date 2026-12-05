#!/usr/bin/env node
/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { clientFilePath as path } from "@noobot/client-shared/path-resolver";
import { parsePluginManifest } from "@noobot/plugin-protocol/manifest";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, "..");
const repoRoot = path.resolve(projectRoot, "../..");
const pluginRoot = path.resolve(repoRoot, "plugin");
const outputFile = path.resolve(projectRoot, "src/plugins/generated/external-entries.js");

async function readOptionalSourceFile(filePath) {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function parseManifestFile(source, filePath) {
  try {
    return parsePluginManifest(JSON.parse(source));
  } catch (cause) {
    throw new Error(`invalid plugin manifest: ${filePath}`, { cause });
  }
}
function normalizeEntryImportPath(fromDir = "", targetFile = "") {
  let relativePath = path.relative(fromDir, targetFile).replaceAll("\\", "/");
  if (!relativePath.startsWith(".")) relativePath = `./${relativePath}`;
  return relativePath;
}

function toEntryModuleItem(item = {}, outputDir = "") {
  const entryImportPath = normalizeEntryImportPath(outputDir, item.entryPath);
  return {
    pluginId: item.pluginId,
    name: item.name,
    version: item.version,
    manifest: item.manifest,
    entryImportPath,
    componentImports: Object.fromEntries(
      Object.entries(item.componentModulePaths || {}).map(([id, modulePath]) => [
        id,
        modulePath.startsWith("./")
          ? normalizeEntryImportPath(outputDir, path.resolve(item.pluginDir, modulePath))
          : modulePath,
      ]),
    ),
  };
}

const UNSAFE_SOURCE_CHARS = {
  "<": "\\u003C",
  ">": "\\u003E",
  "\u2028": "\\u2028",
  "\u2029": "\\u2029",
};

function toSafeSourceLiteral(value) {
  return String(JSON.stringify(value ?? null)).replace(
    /[<>\u2028\u2029]/g,
    (char) => UNSAFE_SOURCE_CHARS[char],
  );
}

function buildOutputSource(entries = []) {
  const objectLines = entries.map((item) => {
    const componentLoaderLines = Object.entries(item.componentImports)
      .map(
        ([id, modulePath]) =>
          `      ${toSafeSourceLiteral(id)}: () => import(${toSafeSourceLiteral(modulePath)})`,
      )
      .join(",\n");
    return `  {
    pluginId: ${toSafeSourceLiteral(item.pluginId)},
    name: ${toSafeSourceLiteral(item.name)},
    version: ${toSafeSourceLiteral(item.version)},
    manifest: Object.freeze(${toSafeSourceLiteral(item.manifest)}),
    loadModule: () => import(${toSafeSourceLiteral(item.entryImportPath)}),
    componentLoaders: Object.freeze({${componentLoaderLines ? `\n${componentLoaderLines}\n    ` : ""}}),
  }`;
  });
  return `/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export const externalFrontendPluginEntries = [
${objectLines.join(",\n")}
];
`;
}

async function requireLocalComponentModule(pluginDir, modulePath) {
  const absoluteModulePath = path.resolve(pluginDir, modulePath);
  const relativeModulePath = path.relative(pluginDir, absoluteModulePath);
  if (
    !relativeModulePath ||
    relativeModulePath.startsWith("..") ||
    path.isAbsolute(relativeModulePath)
  ) {
    throw new Error(`frontend component module escapes plugin root: ${modulePath}`);
  }
  await fs.access(absoluteModulePath);
}

async function resolveComponentModulePaths(pluginDir, { extensions = [] }) {
  const moduleEntries = [];
  for (const { id, component } of extensions) {
    if (!component) continue;
    const modulePath = component.module;
    if (modulePath.startsWith("./")) await requireLocalComponentModule(pluginDir, modulePath);
    moduleEntries.push([id, modulePath]);
  }
  return Object.fromEntries(moduleEntries);
}

export async function discoverFrontendPluginEntries(rootDir) {
  const dirEntries = await fs.readdir(rootDir, { withFileTypes: true });
  const output = [];
  for (const dirent of dirEntries) {
    if (!dirent.isDirectory()) continue;
    const pluginDir = path.resolve(rootDir, dirent.name);
    const manifestPath = path.resolve(pluginDir, "manifest.json");
    const source = await readOptionalSourceFile(manifestPath);
    if (source === null) continue;
    const manifest = parseManifestFile(source, manifestPath);
    if (!manifest.contributes.frontend) continue;
    const entryPath = path.resolve(pluginDir, manifest.entries.frontend);
    await fs.access(entryPath);
    const componentModulePaths = await resolveComponentModulePaths(
      pluginDir,
      manifest.contributes.frontend,
    );
    output.push({
      pluginId: manifest.id,
      name: manifest.name,
      version: manifest.version,
      manifest,
      entryPath,
      pluginDir,
      componentModulePaths,
    });
  }
  return output.sort((a, b) => a.pluginId.localeCompare(b.pluginId));
}

export async function generateFrontendPluginEntries(root, target) {
  const entries = await discoverFrontendPluginEntries(root);
  const outputDir = path.dirname(target);
  const normalized = entries.map((item) => toEntryModuleItem(item, outputDir));
  const content = buildOutputSource(normalized);
  const changed = (await readOptionalSourceFile(target)) !== content;
  if (changed) {
    await fs.mkdir(outputDir, { recursive: true });
    await fs.writeFile(target, content, "utf8");
  }
  return { changed, count: entries.length };
}

async function main() {
  const { changed, count } = await generateFrontendPluginEntries(pluginRoot, outputFile);
  console.log(
    `[frontend-plugin-entries] ${changed ? "generated" : "unchanged"} ${path.relative(projectRoot, outputFile)} (${count} entries)`,
  );
}

if (import.meta.main) {
  main().catch((error) => {
    console.error("[frontend-plugin-entries] failed:", error);
    process.exitCode = 1;
  });
}
