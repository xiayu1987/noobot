/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm, chmod, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import express from "express";
import { createGlobalConfigDocumentService } from "../services/global-config-document-service.js";
import { createConfigWriteQueue } from "../services/config-write-queue.js";
import { createServiceGlobalConfigSource } from "../services/global-config-source.js";
import { createGlobalConfigBuilder } from "../../agent/src/config/core/global-config-builder.js";
import { createTestPartitionStorageBudget } from "../../agent/__tests__/helpers/partition-journal-cases.js";
import { createAuthService } from "../services/auth-service.js";
import { registerConfigAndTemplateRoutes } from "../routes/config-template-routes.js";
import { withTestServer } from "./routes/session-routes.helpers.js";
import { GLOBAL_CONFIG_DOCUMENT_API } from "@noobot/agent-config-protocol";
import { BUILTIN_TOOL_IDS } from "noobot-agent/tools";

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), "global-config-editor-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const filePath = path.join(root, "global.config.json");
  const document = {
    partitionSessionStorage: createTestPartitionStorageBudget(),
    preferences: { language: "zh-CN" },
    extension: { untouched: [1, "${API_KEY}"] },
  };
  await writeFile(filePath, JSON.stringify(document));
  const source = createServiceGlobalConfigSource({ filePath });
  const service = createGlobalConfigDocumentService({
    runConfigWrite: createConfigWriteQueue(),
    source,
    builder: createGlobalConfigBuilder({ source }),
    readSystemConfigParams: () => ({ payload: { values: {} } }),
  });
  return { service, filePath, document, source };
}

test("global config editor saves the original document atomically and exposes the authoritative tool catalog", async (t) => {
  const { service, filePath, document } = await fixture(t);
  const before = await service.read();
  assert.deepEqual(before.declarations.toolBindings.toolIds, BUILTIN_TOOL_IDS);
  const next = { ...document, preferences: { language: "en-US" } };
  const saved = await service.save({ document: next, version: before.version });
  assert.equal(saved.restartRequired, true);
  assert.notEqual(saved.version, before.version);
  assert.deepEqual(JSON.parse(await readFile(filePath, "utf8")), next);
  assert.deepEqual((await service.read()).document.extension, document.extension);
});

test("global config editor exposes persisted field names and saves edits without duplicate runtime keys", async (t) => {
  const { service, filePath, document, source } = await fixture(t);
  const extension = { workspaceRoot: "extension-owned", executionIsolation: { enabled: true } };
  await writeFile(
    filePath,
    JSON.stringify({
      ...document,
      workspaceRoot: "/initial",
      attachments: { maxFileCount: 2 },
      extension,
    }),
  );
  const loaded = await service.read();
  assert.equal(loaded.document.workspace_root, "/initial");
  assert.equal(loaded.document.workspaceRoot, undefined);
  assert.deepEqual(loaded.document.attachments, { max_file_count: 2 });
  assert.deepEqual(loaded.document.extension, extension);
  loaded.document.workspace_root = "/edited";
  loaded.document.attachments.max_file_count = 3;
  await service.save({ document: loaded.document, version: loaded.version });
  assert.deepEqual(JSON.parse(await readFile(filePath, "utf8")), loaded.document);
  const restarted = await createGlobalConfigBuilder({ source }).build();
  assert.equal(restarted.resolvedConfig.workspaceRoot, "/edited");
  assert.equal(restarted.resolvedConfig.attachments.maxFileCount, 3);
});

test("global config editor rejects invalid input and binding collisions without changing the file", async (t) => {
  const { service, filePath, document } = await fixture(t);
  const { version } = await service.read();
  const before = await readFile(filePath, "utf8");
  for (const candidate of [
    null,
    [],
    { partitionSessionStorage: {} },
    { ...document, workspace_root: 123 },
    { ...document, workspaceRoot: 123 },
    { ...document, workspaceRoot: "/a", workspace_root: "/b" },
    { ...document, preferences: { language: "invalid" } },
    { ...document, attachments: { max_file_count: 0 } },
    { ...document, attachments: { maxFileCount: 0 } },
    { ...document, attachments: { max_file_count: 1, maxFileCount: 0 } },
    { ...document, attachments: { max_file_count: 1.5 } },
    { ...document, attachments: { max_file_cout: 2 } },
    { ...document, tools: { write_file: { enabled: true, enabeld: false } } },
    { ...document, tools: { write_file: { enabled: "true" } } },
    { ...document, security: { execution_isolation: { sandbox: { mounts: [{ source: 1 }] } } } },
    { ...document, security: { executionIsolation: { sandbox: { mounts: [{ source: 1 }] } } } },
    {
      ...document,
      security: { path_policy: { roles: { super_admin: { host: { access: "invalid" } } } } },
    },
    {
      ...document,
      security: { path_policy: { capabilities: { "file.read": { accepted_views: ["invalid"] } } } },
    },
    { ...document, security: { path_policy: { display: { file_tools: "invalid" } } } },
    { ...document, providers: { custom: { model: 123 } } },
    { ...document, providers: { custom: { model: "custom", temparature: 0.5 } } },
    { ...document, providers: { custom: { model: "custom", adapterId: "override" } } },
    {
      ...document,
      providers: {
        custom: { model: "custom", reasoning_effort: "high", reasoning_effort_options: ["low"] },
      },
    },
    {
      ...document,
      tools: { bindings: { nb_read_file: { bindingName: "write_file" } } },
    },
  ]) {
    await assert.rejects(service.save({ document: candidate, version }), { statusCode: 400 });
    assert.equal(await readFile(filePath, "utf8"), before);
  }
  await assert.rejects(service.save({ document }), { statusCode: 400 });
  await service.save({ document, version });
});

test(
  "global config save preserves private file permissions",
  { skip: process.platform === "win32" },
  async (t) => {
    const { service, filePath, document } = await fixture(t);
    await chmod(filePath, 0o600);
    const { version } = await service.read();
    await service.save({ document, version });
    assert.equal((await stat(filePath)).mode & 0o777, 0o600);
  },
);

test("global config editor serializes saves and detects stale versions and external edits", async (t) => {
  const { service, filePath, document } = await fixture(t);
  const { version } = await service.read();
  const results = await Promise.allSettled([
    service.save({
      document: { ...document, desktop: { dependency_proxy_url: "https://example.test" } },
      version,
    }),
    service.save({ document, version }),
  ]);
  assert.equal(results[0].status, "fulfilled");
  assert.equal(results[1].reason.statusCode, 409);
  const current = await service.read();
  await writeFile(filePath, JSON.stringify(document));
  await assert.rejects(service.save({ document: current.document, version: current.version }), {
    code: "GLOBAL_CONFIG_CONFLICT",
  });
});

test("global config editor rejects external changes made during build validation", async (t) => {
  const { source, document, filePath } = await fixture(t);
  const external = { ...document, preferences: { language: "en-US" } };
  const builder = createGlobalConfigBuilder({ source });
  const service = createGlobalConfigDocumentService({
    runConfigWrite: createConfigWriteQueue(),
    source,
    builder: {
      async build(input) {
        const result = await builder.build(input);
        await writeFile(filePath, JSON.stringify(external));
        return result;
      },
    },
    readSystemConfigParams: () => ({ payload: { values: {} } }),
  });
  const { version } = await service.read();
  await assert.rejects(service.save({ document, version }), { code: "GLOBAL_CONFIG_CONFLICT" });
  assert.deepEqual(JSON.parse(await readFile(filePath, "utf8")), external);
});

test("global config editor reports persistence failures and allows a corrected retry", async (t) => {
  const { source, document } = await fixture(t);
  let fail = true;
  const service = createGlobalConfigDocumentService({
    runConfigWrite: createConfigWriteQueue(),
    source: {
      ...source,
      saveRawConfig: async (value) => {
        if (fail) throw new Error("disk unavailable");
        return source.saveRawConfig(value);
      },
    },
    builder: createGlobalConfigBuilder({ source }),
    readSystemConfigParams: () => ({ payload: { values: {} } }),
  });
  const { version } = await service.read();
  await assert.rejects(service.save({ document, version }), /disk unavailable/);
  fail = false;
  assert.equal((await service.save({ document, version })).restartRequired, true);
});

test("global config save validates resolved templates but persists the original text and survives a fresh build", async (t) => {
  const { source, document, filePath } = await fixture(t);
  const builder = createGlobalConfigBuilder({ source });
  const service = createGlobalConfigDocumentService({
    runConfigWrite: createConfigWriteQueue(),
    source,
    builder,
    readSystemConfigParams: () => ({ payload: { values: { LANGUAGE: "en-US" } } }),
  });
  const { version } = await service.read();
  const next = { ...document, preferences: { language: "${LANGUAGE}" } };
  await service.save({ document: next, version });
  assert.deepEqual(JSON.parse(await readFile(filePath, "utf8")), next);
  const restarted = await createGlobalConfigBuilder({ source }).build({
    configParams: { LANGUAGE: "en-US" },
  });
  assert.equal(restarted.resolvedConfig.preferences.language, "en-US");
});

test("global config HTTP read and write require a super administrator", async (t) => {
  const { service, document } = await fixture(t);
  const auth = createAuthService({ translateText: (key) => key });
  const userKey = auth.issueApiKey({ userId: "user", role: "user" });
  const adminKey = auth.issueApiKey({ userId: "admin", role: "super_admin" });
  const app = express();
  app.use(express.json());
  registerConfigAndTemplateRoutes(app, { ...auth, globalConfigDocumentService: service });
  await withTestServer(app, async (baseUrl) => {
    const endpoint = `${baseUrl}${GLOBAL_CONFIG_DOCUMENT_API}`;
    for (const method of ["GET", "PUT"]) {
      assert.equal((await fetch(endpoint, { method })).status, 401);
      assert.equal(
        (await fetch(endpoint, { method, headers: { "x-api-key": userKey } })).status,
        403,
      );
    }
    const headers = { "x-api-key": adminKey, "Content-Type": "application/json" };
    const response = await fetch(endpoint, { headers });
    assert.equal(response.status, 200);
    const { version } = await response.json();
    const saved = await fetch(endpoint, {
      method: "PUT",
      headers,
      body: JSON.stringify({ document, version }),
    });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).restartRequired, true);
  });
});
