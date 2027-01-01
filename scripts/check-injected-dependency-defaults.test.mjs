/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import os from "node:os";
import test from "node:test";
import { promisify } from "node:util";
import { CHECK, includesFile, measureSource } from "./check-injected-dependency-defaults.mjs";

const count = (rule, source) => measureSource(source, "source.js")[rule].total;

test("counts whole-bag empty object defaults on destructured parameters", () => {
  assert.equal(count("emptyDependencyBag", "function f({ a, b } = {}) {}"), 1);
  assert.equal(count("emptyDependencyBag", "const f = ({ a } = {}) => a;"), 1);
  assert.equal(count("emptyDependencyBag", "export function f(x, { fetcher } = {}) {}"), 1);
});

test("ignores required bags and non-empty or non-pattern defaults", () => {
  assert.equal(count("emptyDependencyBag", "function f({ a, b }) {}"), 0);
  assert.equal(count("emptyDependencyBag", "function f(options = {}) {}"), 0);
  assert.equal(count("emptyDependencyBag", "function f({ a } = { a: 1 }) {}"), 0);
});

test("counts optional calls on bare identifiers only", () => {
  assert.equal(count("optionalDependencyCall", "notify?.({ type: 'error' });"), 1);
  assert.equal(count("optionalDependencyCall", "navigateToLastMessage();"), 0);
  assert.equal(count("optionalDependencyCall", "client.log?.(record);"), 0);
});

test("counts fetcher fallbacks that swap the request channel", () => {
  assert.equal(count("fetcherFallback", "const run = fetcher || fetch;"), 1);
  assert.equal(count("fetcherFallback", "const run = authFetch ?? globalThis.fetch;"), 1);
  assert.equal(count("fetcherFallback", "const value = options || {};"), 0);
});

test("parses Vue single-file components", () => {
  const source = "<script setup>\nfunction f({ a } = {}) { a?.(fetcher || fetch); }\n</script>\n";
  const result = measureSource(source, "Panel.vue");
  assert.deepEqual(result.emptyDependencyBag.samples, ["Panel.vue:2 { a } = {}"]);
  assert.deepEqual(result.optionalDependencyCall.samples, ["Panel.vue:2 a?.(fetcher || fetch)"]);
  assert.deepEqual(result.fetcherFallback.samples, ["Panel.vue:2 fetcher || fetch"]);
});

test("scopes the check to client production sources", () => {
  assert.equal(includesFile("client/noobot-chat/src/app/shell/AppShell.vue"), true);
  assert.equal(includesFile("client/noobot-chat/tests/unit/app/AppShell.spec.js"), false);
  assert.equal(includesFile("agent/src/runtime/engine.js"), false);
});

test("measurements do not depend on the caller working directory", async () => {
  const measured = await CHECK.measure();
  assert.ok(measured.emptyDependencyBag.total > 0);
  const moduleUrl = new URL("./check-injected-dependency-defaults.mjs", import.meta.url).href;
  const { stdout } = await promisify(execFile)(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { CHECK } from ${JSON.stringify(moduleUrl)}; console.log(JSON.stringify(await CHECK.measure()));`,
    ],
    { cwd: os.tmpdir() },
  );
  assert.deepEqual(JSON.parse(stdout), measured);
});
