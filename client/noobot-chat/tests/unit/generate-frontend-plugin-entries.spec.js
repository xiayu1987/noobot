/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import { clientFilePath as path } from "@noobot/client-shared/path-resolver";
import { PLUGIN_PROTOCOL_VERSION } from "@noobot/plugin-protocol";
import {
  discoverFrontendPluginEntries,
  generateFrontendPluginEntries,
} from "../../scripts/generate-frontend-plugin-entries.js";

const manifest = {
  protocolVersion: PLUGIN_PROTOCOL_VERSION,
  id: "declared-id",
  name: "Example Plugin",
  version: "1.0.0",
  entries: { frontend: "entry.js" },
  contributes: { frontend: {} },
  requires: {},
  enabledByDefault: true,
};

describe("frontend plugin entry discovery", () => {
  let root;
  let pluginDir;
  let manifestPath;

  beforeEach(async () => {
    root = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-frontend-entries-"));
    pluginDir = path.join(root, "directory-name");
    await fs.mkdir(pluginDir);
    manifestPath = path.join(pluginDir, "manifest.json");
  });

  afterEach(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  it("skips directories without manifests and trusts the declared id for valid entries", async () => {
    await fs.mkdir(path.join(root, "not-a-plugin"));
    await fs.writeFile(manifestPath, JSON.stringify(manifest));
    const entryPath = path.join(pluginDir, "entry.js");
    await fs.writeFile(entryPath, "");

    const entries = await discoverFrontendPluginEntries(root);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ pluginId: manifest.id, entryPath });
  });

  it.each(["{", "null", JSON.stringify({ ...manifest, entries: {} })])(
    "fails on invalid manifest input %s instead of omitting the plugin",
    async (source) => {
      await fs.writeFile(manifestPath, source);
      await expect(discoverFrontendPluginEntries(root)).rejects.toThrow(
        `invalid plugin manifest: ${manifestPath}`,
      );
    },
  );

  it("fails on a missing declared entry file", async () => {
    await fs.writeFile(manifestPath, JSON.stringify(manifest));
    await expect(discoverFrontendPluginEntries(root)).rejects.toMatchObject({
      code: "ENOENT",
      path: path.join(pluginDir, "entry.js"),
    });
  });

  it("fails on an unavailable plugin root instead of emitting an empty catalog", async () => {
    await expect(discoverFrontendPluginEntries(path.join(root, "missing"))).rejects.toMatchObject({
      code: "ENOENT",
    });
  });
  it("publishes changed entries without touching an unchanged module watched by Vite", async () => {
    await fs.writeFile(manifestPath, JSON.stringify(manifest));
    await fs.writeFile(path.join(pluginDir, "entry.js"), "");
    const target = path.join(root, "generated", "external-entries.js");
    await expect(generateFrontendPluginEntries(root, target)).resolves.toEqual({
      changed: true,
      count: 1,
    });
    const timestamp = new Date("2026-01-01T00:00:00Z");
    await fs.utimes(target, timestamp, timestamp);
    await expect(generateFrontendPluginEntries(root, target)).resolves.toEqual({
      changed: false,
      count: 1,
    });
    expect((await fs.stat(target)).mtime).toEqual(timestamp);

    await fs.writeFile(manifestPath, JSON.stringify({ ...manifest, version: "2.0.0" }));
    await expect(generateFrontendPluginEntries(root, target)).resolves.toEqual({
      changed: true,
      count: 1,
    });
    await expect(fs.readFile(target, "utf8")).resolves.toContain('version: "2.0.0"');
  });
});
