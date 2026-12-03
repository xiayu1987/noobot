/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { registerWorkspaceRoutes } from "../../routes/workspace-routes.js";
import { withTestServer } from "./session-routes.helpers.js";
import { mergeConfig } from "@noobot/agent-config-protocol";

test("workspace scenario writes validate the declared catalog and preserve wildcard and explicit empty selections", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "workspace-scenario-selections-"));
  const userRoot = path.join(root, "alice");
  await mkdir(userRoot);
  const configPath = path.join(userRoot, "config.json");
  await writeFile(configPath, "{}");
  const localizations = {
    "zh-CN": { name: "审阅", description: "审阅代码" },
    "en-US": { name: "Review", description: "Review code" },
  };
  const globalConfig = {
    services: { weather: { handler: "http", endpoints: {} } },
    mcpServers: { docs: { type: "sse", baseUrl: "https://example.test" } },
    scenarios: { definitions: { inherited: { localizations } } },
  };
  const app = express();
  app.use(express.json());
  registerWorkspaceRoutes(app, {
    workspaceService: { ensureUserWorkspace: async () => userRoot },
    workspaceRootPath: () => root,
    requireApiKey: (_req, _res, next) => next(),
    requireSuperAdmin: (_req, _res, next) => next(),
    globalConfig,
    translateText: (key) => key,
  });
  try {
    await withTestServer(app, async (baseUrl) => {
      const write = (document) =>
        fetch(`${baseUrl}/internal/workspace/alice/file`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ path: "config.json", content: JSON.stringify(document) }),
        });
      for (const selections of [
        {
          tools: ["read_file"],
          context: ["scenario"],
          services: ["weather"],
          mcpServers: ["docs"],
        },
        { tools: ["*"], context: ["*"], services: ["*"], mcpServers: ["*"] },
        { tools: [], context: [], services: [], mcpServers: [] },
      ]) {
        const document = {
          scenarios: {
            default: "inherited",
            definitions: { review: { localizations, ...selections } },
          },
        };
        const response = await write(document);
        assert.equal(response.status, 200, JSON.stringify(await response.json()));
        const saved = JSON.parse(await readFile(configPath, "utf8"));
        assert.deepEqual(saved, document);
        assert.equal(mergeConfig(globalConfig, saved).scenarios.default, "inherited");
        for (const [key, value] of Object.entries(selections)) {
          assert.deepEqual(
            mergeConfig(globalConfig, saved).scenarios.definitions.review[key],
            value,
          );
        }
      }
      const before = await readFile(configPath, "utf8");
      for (const key of ["tools", "context", "services", "mcpServers"]) {
        const response = await write({
          scenarios: { definitions: { review: { localizations, [key]: ["missing"] } } },
        });
        assert.equal(response.status, 400, JSON.stringify(await response.json()));
        assert.equal(await readFile(configPath, "utf8"), before);
      }
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
