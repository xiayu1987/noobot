/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import fs, { lstat, open, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { PLUGIN_PROTOCOL_VERSION, PLUGIN_SURFACE } from "./activation.js";
import { parsePluginManifest } from "./manifest.js";

export const PLUGIN_MANIFEST_FILENAME = "manifest.json";
export const PLUGIN_MANIFEST_FORMAT_VERSION = 1;

const nonblank = z.string().trim().min(1);
const reference = z
  .string()
  .regex(/^\.\/(?:[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\/)*[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.json$/u);
const surfaces = Object.values(PLUGIN_SURFACE);
const surfaceFragment = z.strictObject({
  entry: nonblank,
  contributes: z.record(z.string(), z.unknown()).optional(),
});
const indexSchema = z.strictObject({
  manifestFormatVersion: z.literal(PLUGIN_MANIFEST_FORMAT_VERSION),
  protocolVersion: z.literal(PLUGIN_PROTOCOL_VERSION),
  id: nonblank,
  name: nonblank,
  version: nonblank,
  description: z.string().optional(),
  enabledByDefault: z.boolean(),
  fragments: z.strictObject({
    ...Object.fromEntries(surfaces.map((surface) => [surface, reference.optional()])),
    requires: reference,
    configuration: reference.optional(),
    runtimeParams: z.array(reference).min(1).optional(),
  }),
});

function manifestError(file, cause) {
  return new Error(`invalid plugin manifest: ${file}: ${cause.message}`, { cause });
}

async function readRegularFile(file) {
  await using handle = await open(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  if (!(await handle.stat()).isFile()) throw new TypeError("expected a regular JSON file");
  return handle.readFile("utf8");
}

function assertPluginFileInside(root, file, kind) {
  const relative = path.relative(root, file);
  if (
    !relative ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error(`${kind} escapes plugin directory`);
  }
}

async function requirePluginFile(root, file, kind) {
  assertPluginFileInside(root, file, kind);
  const canonical = await realpath(file);
  assertPluginFileInside(root, canonical, kind);
  if (canonical !== file) throw new Error(`symbolic ${kind} paths are not supported`);
  if (!(await lstat(canonical)).isFile()) throw new TypeError(`expected a regular ${kind} file`);
  return canonical;
}

export async function resolvePluginLocalModule(pluginDir, modulePath) {
  try {
    if (
      typeof modulePath !== "string" ||
      path.win32.isAbsolute(modulePath) ||
      /[:\\]/u.test(modulePath)
    ) {
      throw new TypeError("expected a plugin-relative module path");
    }
    const root = await realpath(pluginDir);
    return await requirePluginFile(root, path.resolve(root, modulePath), "module");
  } catch (cause) {
    throw new Error(`invalid plugin module: ${pluginDir} (${modulePath}): ${cause.message}`, {
      cause,
    });
  }
}

async function readFragment(root, ref) {
  const file = path.join(root, ref);
  try {
    return JSON.parse(await readRegularFile(await requirePluginFile(root, file, "fragment")));
  } catch (cause) {
    throw manifestError(file, cause);
  }
}

async function assemble(root, { manifestFormatVersion, fragments, ...identity }) {
  const refs = Object.values(fragments).flat();
  if (refs.includes(`./${PLUGIN_MANIFEST_FILENAME}`) || new Set(refs).size !== refs.length) {
    throw new Error("duplicate or self-referencing manifest fragment");
  }
  const files = new Map(
    await Promise.all(refs.map(async (ref) => [ref, await readFragment(root, ref)])),
  );
  const manifest = {
    ...identity,
    entries: {},
    contributes: {},
    requires: files.get(fragments.requires),
  };
  for (const surface of surfaces) {
    const ref = fragments[surface];
    if (!ref) continue;
    const { success, data, error } = surfaceFragment.safeParse(files.get(ref));
    if (!success) throw manifestError(path.join(root, ref), error);
    manifest.entries[surface] = data.entry;
    if (data.contributes !== undefined) manifest.contributes[surface] = data.contributes;
  }
  if (fragments.configuration !== undefined)
    manifest.configuration = files.get(fragments.configuration);
  if (fragments.runtimeParams !== undefined) {
    manifest.contributes.runtimeParams = fragments.runtimeParams.flatMap((ref) => {
      const items = files.get(ref);
      if (!Array.isArray(items) || items.length === 0) {
        throw manifestError(
          path.join(root, ref),
          new TypeError("expected a nonempty runtime parameter array"),
        );
      }
      return items;
    });
  }
  try {
    return parsePluginManifest(manifest);
  } catch (cause) {
    throw new Error(`plugin ${identity.id} fragments (${refs.join(", ")}): ${cause.message}`, {
      cause,
    });
  }
}

export async function loadPluginManifest(pluginDir, { optional = false } = {}) {
  const file = path.join(pluginDir, PLUGIN_MANIFEST_FILENAME);
  let source;
  try {
    source = await readRegularFile(file);
  } catch (cause) {
    if (optional && cause.code === "ENOENT") return null;
    throw manifestError(file, cause);
  }
  try {
    return await assemble(await realpath(pluginDir), indexSchema.parse(JSON.parse(source)));
  } catch (cause) {
    throw manifestError(file, cause);
  }
}

async function scanPluginDirectory(root, directoryName) {
  const pluginDir = path.join(root, directoryName);
  const location = {
    directoryName,
    pluginDir,
    manifestPath: path.join(pluginDir, PLUGIN_MANIFEST_FILENAME),
  };
  try {
    const manifest = await loadPluginManifest(pluginDir, { optional: true });
    return manifest ? { ...location, manifest } : null;
  } catch (error) {
    return { ...location, error };
  }
}

export async function scanPluginManifests(pluginRootDir) {
  const root = path.resolve(pluginRootDir);
  const directories = await fs.readdir(root, { withFileTypes: true });
  const names = directories
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right));
  const items = (await Promise.all(names.map((name) => scanPluginDirectory(root, name)))).filter(
    Boolean,
  );
  const pathsById = new Map();
  for (const { manifest, manifestPath } of items) {
    if (!manifest) continue;
    const previous = pathsById.get(manifest.id);
    if (previous)
      throw new Error(`duplicate plugin id: ${manifest.id} (${previous}, ${manifestPath})`);
    pathsById.set(manifest.id, manifestPath);
  }
  return items;
}

export async function loadPluginManifestCatalog(pluginRootDir) {
  const items = await scanPluginManifests(pluginRootDir);
  for (const { error } of items) if (error) throw error;
  return items;
}
