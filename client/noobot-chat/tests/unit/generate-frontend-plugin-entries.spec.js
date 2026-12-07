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

  async function writeIndexedManifest({ entries, contributes, requires, ...identity } = manifest) {
    const fragments = { requires: "./requires.json" };
    const write = (name, value) => fs.writeFile(path.join(pluginDir, name), JSON.stringify(value));
    await write(fragments.requires, requires);
    for (const [surface, entry] of Object.entries(entries)) {
      fragments[surface] = `./${surface}.json`;
      await write(fragments[surface], { entry, contributes: contributes[surface] });
    }
    if (contributes.runtimeParams) {
      fragments.runtimeParams = ["./parameters.json"];
      await write(fragments.runtimeParams[0], contributes.runtimeParams);
    }
    await write("manifest.json", { manifestFormatVersion: 1, ...identity, fragments });
  }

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
    await writeIndexedManifest();
    const entryPath = path.join(pluginDir, "entry.js");
    await fs.writeFile(entryPath, "");

    const entries = await discoverFrontendPluginEntries(root);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ manifest: { id: manifest.id }, entryPath });
    expect(entries[0]).not.toHaveProperty("pluginId");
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
    await writeIndexedManifest();
    await expect(discoverFrontendPluginEntries(root)).rejects.toMatchObject({
      message: expect.stringContaining(`invalid plugin module: ${pluginDir} (entry.js)`),
      cause: { code: "ENOENT", path: path.join(await fs.realpath(pluginDir), "entry.js") },
    });
  });

  it("fails on an unavailable plugin root instead of emitting an empty catalog", async () => {
    await expect(discoverFrontendPluginEntries(path.join(root, "missing"))).rejects.toMatchObject({
      code: "ENOENT",
    });
  });

  it("rejects duplicate ids before surface filtering and leaves generated output untouched", async () => {
    await writeIndexedManifest();
    await fs.writeFile(path.join(pluginDir, "entry.js"), "");
    const target = path.join(root, "generated", "external-entries.js");
    await generateFrontendPluginEntries(root, target);
    const original = await fs.readFile(target, "utf8");

    const previousPluginDir = pluginDir;
    pluginDir = path.join(root, "backend-only");
    await fs.mkdir(pluginDir);
    await writeIndexedManifest({ ...manifest, entries: { agent: "agent.js" }, contributes: {} });

    await expect(generateFrontendPluginEntries(root, target)).rejects.toThrow(
      `duplicate plugin id: ${manifest.id} (${path.join(pluginDir, "manifest.json")}, ${path.join(previousPluginDir, "manifest.json")})`,
    );
    await expect(fs.readFile(target, "utf8")).resolves.toBe(original);
  });
  it("publishes changed entries without touching an unchanged module watched by Vite", async () => {
    await writeIndexedManifest();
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

    await writeIndexedManifest({
      ...manifest,
      entries: { ...manifest.entries, agent: "server.js" },
      contributes: {
        ...manifest.contributes,
        agent: {},
        runtimeParams: [
          {
            kind: "operatorSetting",
            id: "backendLimit",
            type: "integer",
            unit: "count",
            minimum: 1,
            maximum: 10,
            defaultValue: 2,
            consumers: ["agent"],
            messages: {
              "en-US": { name: "Limit", description: "Operation limit" },
              "zh-CN": { name: "上限", description: "操作上限" },
            },
          },
        ],
      },
    });
    await generateFrontendPluginEntries(root, target);
    await expect(fs.readFile(target, "utf8")).resolves.not.toContain('"runtimeParams"');

    await writeIndexedManifest({ ...manifest, version: "2.0.0" });
    await expect(generateFrontendPluginEntries(root, target)).resolves.toEqual({
      changed: true,
      count: 1,
    });
    const source = await fs.readFile(target, "utf8");
    expect(source.match(/"version":"2\.0\.0"/g)).toHaveLength(1);
    expect(source).not.toMatch(/^    (?:pluginId|name|version):/m);
  });
});
