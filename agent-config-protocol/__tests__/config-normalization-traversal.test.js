/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  CONFIG_PATH_REPRESENTATION,
  diagnoseConfigDocument,
  normalizeKnownConfigKeys,
  toPersistedConfigDocument,
} from "../src/index.js";

test("open, delegated and external subtrees retain their own key contracts", () => {
  const payload = [{ user_id: "first", userId: "second" }];
  const document = {
    context: { default_provider: payload },
    providers: { custom: { metadata: payload } },
    mcp_servers: { local: { env: payload } },
  };
  const runtime = normalizeKnownConfigKeys(document);
  assert.deepEqual(toPersistedConfigDocument(runtime), document);
  assert.notEqual(runtime.context.default_provider[0], payload[0]);
  assert.deepEqual(normalizeKnownConfigKeys(payload, ["providers", "custom", "metadata"]), payload);
});

test("runtime diagnostics can target persisted fields without transforming entry IDs", () => {
  const document = {
    default_provider: "missing",
    multimodal: { parsing: { default_models: { audio: "missing" } } },
    plugins: { harness: { stepModels: { defaultProvider: "missing" } } },
    tools: { bindings: { "a/b": {} } },
  };
  const issues = diagnoseConfigDocument(normalizeKnownConfigKeys(document), {
    representation: CONFIG_PATH_REPRESENTATION.RUNTIME,
    pathRepresentation: CONFIG_PATH_REPRESENTATION.PERSISTED,
  });
  assert.equal(issues.length, 4);
  assert.deepEqual(issues, diagnoseConfigDocument(document));
});

test("collection identities survive normalization, diagnostic targeting and persistence", () => {
  const stepModels = { default_provider: "gone", defaultProvider: "other" };
  const input = {
    providers: { default_provider: { model: "ok" } },
    plugins: { harness: { stepModels } },
    scenarios: { definitions: { native_script: { model: "missing" } } },
    services: { user_id: { endpoints: { task_local: {} } } },
  };
  const runtime = normalizeKnownConfigKeys(input);
  assert.deepEqual(runtime, input);
  assert.deepEqual(
    normalizeKnownConfigKeys(stepModels, ["plugins", "harness", "stepModels"]),
    stepModels,
  );
  const persisted = toPersistedConfigDocument(runtime);
  assert.deepEqual(persisted, input);
  const paths = diagnoseConfigDocument(persisted).map((issue) => issue.segments);
  assert.deepEqual(paths, [
    ["scenarios", "definitions", "native_script", "model"],
    ["plugins", "harness", "stepModels", "default_provider"],
    ["plugins", "harness", "stepModels", "defaultProvider"],
  ]);
});

test("ambiguous field representations cannot overwrite each other", () => {
  for (const input of [
    { default_provider: "a", defaultProvider: "b" },
    { defaultProvider: "b", default_provider: "a" },
  ]) {
    assert.throws(() => normalizeKnownConfigKeys(input), /default_provider.*defaultProvider/);
  }
});

test("normalization keeps traversal scope local to each sibling and leaves the caller path intact", () => {
  const path = Object.freeze([]);
  const input = {
    mcp_servers: { native_script: { container_name: "external" } },
    tools: { bindings: { native_script: { wait_timeout_ms: 10 } } },
    security: { execution_isolation: { sandbox: { container_name: "runtime" } } },
    extension: { default_provider: "x", defaultProvider: "y", nested: [{ user_id: 20 }] },
  };
  const before = structuredClone(input);
  const runtime = normalizeKnownConfigKeys(input, path);
  assert.deepEqual(runtime, {
    mcpServers: { native_script: { container_name: "external" } },
    tools: input.tools,
    security: { executionIsolation: { sandbox: { containerName: "runtime" } } },
    extension: input.extension,
  });
  assert.deepEqual(toPersistedConfigDocument(runtime), before);
  assert.deepEqual(input, before);
  assert.deepEqual(path, []);
});

test("normalization preserves sparse arrays, own prototype keys and explicit subtree scope", () => {
  const input = JSON.parse('{"__proto__":{"wait_timeout_ms":5},"nested":[1,null]}');
  input.nested[3] = { task_local: true };
  const out = normalizeKnownConfigKeys(input);
  assert.equal(Object.getPrototypeOf(out), Object.prototype);
  assert.equal(Object.hasOwn(out, "__proto__"), true);
  assert.deepEqual(out.__proto__, { wait_timeout_ms: 5 });
  assert.equal(2 in out.nested, false);
  assert.deepEqual(out.nested[3], { task_local: true });
  const path = Object.freeze(["mcpServers"]);
  assert.deepEqual(normalizeKnownConfigKeys(input, path).__proto__, { wait_timeout_ms: 5 });
  assert.deepEqual(path, ["mcpServers"]);
  assert.deepEqual(normalizeKnownConfigKeys({ default_provider: "x" }, null), {
    defaultProvider: "x",
  });
});
