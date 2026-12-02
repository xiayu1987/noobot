/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { normalizeKnownConfigKeys } from "../src/normalization/keys.js";

test("normalization keeps traversal scope local to each sibling and leaves the caller path intact", () => {
  const path = Object.freeze([]);
  const input = {
    mcp_servers: { native_script: { container_name: "external" } },
    tools: { bindings: { native_script: { wait_timeout_ms: 10 } } },
    execution_isolation: { native_script: { container_name: "runtime" } },
    nested: [{ wait_timeout_ms: 20 }, { native_script: { task_local: true } }],
  };
  const before = structuredClone(input);
  assert.deepEqual(normalizeKnownConfigKeys(input, path), {
    mcpServers: { native_script: { container_name: "external" } },
    tools: { bindings: { native_script: { waitTimeoutMs: 10 } } },
    executionIsolation: { nativeScript: { containerName: "runtime" } },
    nested: [{ waitTimeoutMs: 20 }, { nativeScript: { taskLocal: true } }],
  });
  assert.deepEqual(input, before);
  assert.deepEqual(path, []);
});

test("normalization preserves sparse arrays, own prototype keys and explicit subtree scope", () => {
  const input = JSON.parse('{"__proto__":{"wait_timeout_ms":5},"nested":[1,null]}');
  input.nested[3] = { task_local: true };
  const out = normalizeKnownConfigKeys(input);
  assert.equal(Object.getPrototypeOf(out), Object.prototype);
  assert.equal(Object.hasOwn(out, "__proto__"), true);
  assert.deepEqual(out.__proto__, { waitTimeoutMs: 5 });
  assert.equal(2 in out.nested, false);
  assert.deepEqual(out.nested[3], { taskLocal: true });
  const path = Object.freeze(["mcpServers"]);
  assert.deepEqual(normalizeKnownConfigKeys(input, path).__proto__, { wait_timeout_ms: 5 });
  assert.deepEqual(path, ["mcpServers"]);
  assert.deepEqual(normalizeKnownConfigKeys({ task_local: true }, null), { taskLocal: true });
});
