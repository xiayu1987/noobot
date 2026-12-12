/* Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { createModelProviderIndex, providerGroups } from "../model-library/providers/index.js";

test("every provider file is registered exactly once", () => {
  const dir = join(import.meta.dirname, "../model-library/providers");
  const files = readdirSync(dir, { recursive: true }).filter((name) => name.endsWith(".json"));
  const groups = files.map((name) => JSON.parse(readFileSync(join(dir, name), "utf8")));
  assert.equal(providerGroups.length, groups.length);
  assert.deepEqual(createModelProviderIndex(providerGroups), createModelProviderIndex(groups));
});

test("provider groups preserve order and reject conflicting aliases", () => {
  const groups = [{ b: {} }, { a: {} }];
  assert.deepEqual(Object.keys(createModelProviderIndex(groups)), ["b", "a"]);
  assert.throws(
    () => createModelProviderIndex([...groups, { b: {} }]),
    /duplicate model library provider: b/,
  );
  assert.throws(() => createModelProviderIndex([null]), /invalid model library provider group/);
});
