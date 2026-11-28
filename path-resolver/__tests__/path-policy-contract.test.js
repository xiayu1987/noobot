/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { BUILTIN_PATH_POLICY, PATH_POLICY_CONTRACT } from "../src/path-policy-defaults.js";
import { resolvePathPolicy } from "../src/path-contract.js";

function overrideAt(path, value) {
  return path.reduceRight((child, key) => ({ [key]: child }), value);
}

function visit(contract, path, callback) {
  callback(contract, path);
  for (const [key, child] of Object.entries(contract.fields || {})) {
    visit(child, [...path, key], callback);
  }
}

test("path policy defaults and the explicit contract declare exactly the same fields", () => {
  const { trustedDirectories, ...defaults } = BUILTIN_PATH_POLICY;
  assert.ok(Array.isArray(trustedDirectories));
  visit(PATH_POLICY_CONTRACT, [], (contract, path) => {
    assert.ok(Object.isFrozen(contract));
    const value = path.reduce((parent, key) => parent[key], defaults);
    if (contract.kind === "object") {
      assert.deepEqual(Object.keys(value), Object.keys(contract.fields));
    }
  });
  assert.doesNotThrow(() => resolvePathPolicy());
});

test("every path policy enum is enforced by the shared runtime contract", () => {
  let checked = 0;
  visit(PATH_POLICY_CONTRACT, [], (contract, path) => {
    const options = contract.values || contract.item?.values;
    if (!options) return;
    checked += 1;
    const valueFor = (value) => (contract.kind === "array" ? [value] : value);
    for (const option of options) {
      assert.doesNotThrow(() =>
        resolvePathPolicy({ policyOverride: overrideAt(path, valueFor(option)) }),
      );
    }
    assert.throws(
      () =>
        resolvePathPolicy({
          policyOverride: overrideAt(path, valueFor("invalid-policy-value")),
        }),
      TypeError,
    );
  });
  assert.ok(checked > 20);
});
