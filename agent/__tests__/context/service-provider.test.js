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
  assert.deepEqual(names(["alpha.second", "alpha.*", "alpha.first"]), alpha);
  assert.deepEqual(names(["alpha.second", "alpha", "alpha.first"]), alpha);
  assert.deepEqual(names(["alphabet.first", "alpha.second", "alpha.first"]), [
    ...alpha,
    "alphabet.first",
  ]);
  assert.deepEqual(names(["*", "disabled.first"]), [...alpha, "alphabet.first"]);
});

test("service projection reads selected endpoints only and preserves endpoint fields", () => {
  const endpoints = {
    get unselected() {
      throw new Error("unselected endpoint was read");
    },
    selected: {
      description: " description ",
      url: " /selected ",
      query_string_format: " query ",
      body_format: " body ",
      custom_param_format: " custom ",
    },
  };
  assert.deepEqual(
    resolveServices(
      { services: { alpha: { handler: " handler ", endpoints } } },
      { includeRefs: ["alpha.selected"] },
    ),
    [
      {
        serviceName: "alpha",
        endpointName: "selected",
        description: "description",
        url: "/selected",
        handler: "handler",
        query_string_format: "query",
        body_format: "body",
        custom_param_format: "custom",
      },
    ],
  );
  assert.throws(
    () =>
      resolveServices(
        { services: { alpha: { endpoints } } },
        { includeRefs: ["alpha.unselected"] },
      ),
    /unselected endpoint was read/,
  );
});
