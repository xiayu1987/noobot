/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { migrateConfigFileToCurrentProtocol } from "../src/index.js";

test("generation migration preserves custom scenarios and tool order", () => {
  const tools = ["search", "multimodal_generate", "multimodal_gen_vid", "multimodal_generate"];
  const source = { scenarios: { definitions: { art: { tools } } } };
  const migrated = migrateConfigFileToCurrentProtocol(source);
  assert.deepEqual(migrated.scenarios.definitions.art.tools, [
    "search",
    "multimodal_gen_img",
    "multimodal_gen_vid",
  ]);
  assert.deepEqual(migrateConfigFileToCurrentProtocol(migrated), migrated);
  assert.equal(tools[1], "multimodal_generate");
});

test("generation migration preserves explicit settings and retires the old key", () => {
  const tools = { multimodal_generate: { enabled: false }, multimodal_gen_vid: { enabled: true } };
  assert.deepEqual(migrateConfigFileToCurrentProtocol({ tools }).tools, {
    multimodal_gen_img: { enabled: false },
    multimodal_gen_vid: { enabled: true },
  });
});

test("generation migration rejects ambiguous bindings and invalid flags", () => {
  assert.throws(
    () =>
      migrateConfigFileToCurrentProtocol({
        tools: { bindings: { multimodal_generate: { bindingName: "draw" } } },
      }),
    /distinct bindings/,
  );
  assert.throws(
    () =>
      migrateConfigFileToCurrentProtocol({ tools: { multimodal_generate: { enabled: "false" } } }),
    /enabled must be boolean/,
  );
});
