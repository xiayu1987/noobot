/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { resolveServices } from "../../src/context/providers/service-provider.js";

const config = {
  services: {
    alpha: { handler: "a", endpoints: { first: { url: "/first" }, second: { url: "/second" } } },
    alphabet: { endpoints: { first: { url: "/other" } } },
    disabled: { enabled: false, endpoints: { first: { url: "/disabled" } } },
  },
};
const names = (includeRefs) =>
  resolveServices(config, { includeRefs }).map(({ serviceName, endpointName }) =>
    [serviceName, endpointName].join("."),
  );

test("service selection keeps endpoint ownership, deduplicates references and preserves config order", () => {
  assert.deepEqual(names(["alpha.second", "alpha.second", "alphabet.first", "disabled.first"]), [
    "alpha.second",
    "alphabet.first",
  ]);
  assert.deepEqual(names(["alpha.missing", "unknown.first"]), []);
  assert.deepEqual(names([]), []);
  assert.equal(resolveServices(config, { includeRefs: ["alpha.first"] })[0].handler, "a");
});

test("service wildcards and whole-service selection include all owned endpoints only", () => {
  const alpha = ["alpha.first", "alpha.second"];
  assert.deepEqual(names(["alpha"]), alpha);
  assert.deepEqual(names(["alpha.*", "alpha.second"]), alpha);
  assert.deepEqual(names(["*", "disabled.first"]), [...alpha, "alphabet.first"]);
});
