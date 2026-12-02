/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createConfigSnapshot, validateConfigSnapshot } from "../src/index.js";

test("config snapshot is versioned and validated", () => {
  const snapshot = createConfigSnapshot({ config: { x: 1 } });
  assert.equal(snapshot.protocol, "noobot.agent-config");
  assert.equal(validateConfigSnapshot(snapshot), snapshot);
});

test("config snapshot isolates nested configuration until a new snapshot is created", () => {
  const config = {
    tools: { bindings: { read_file: { bindingName: "read_v1" } } },
    providers: { selected: { enabled: true, capabilities: ["chat"] } },
  };
  const snapshot = createConfigSnapshot({ config });
  assert.notEqual(snapshot.config.tools, config.tools);
  assert.equal(Object.isFrozen(config.providers.selected), false);
  assert.throws(() => {
    snapshot.config.tools.bindings.read_file.bindingName = "changed";
  }, TypeError);
  assert.throws(() => snapshot.config.providers.selected.capabilities.push("image"), TypeError);
  config.tools.bindings.read_file.bindingName = "read_v2";
  config.providers.selected.enabled = false;
  assert.equal(snapshot.config.tools.bindings.read_file.bindingName, "read_v1");
  assert.equal(snapshot.config.providers.selected.enabled, true);
  const next = createConfigSnapshot({ config });
  assert.equal(next.config.tools.bindings.read_file.bindingName, "read_v2");
  assert.equal(next.config.providers.selected.enabled, false);
});

test("config snapshot owns immutable metadata arrays", () => {
  const metadata = { migrations: ["v0"], warnings: ["legacy"], source: "test" };
  const snapshot = createConfigSnapshot({ metadata });
  assert.notEqual(snapshot.metadata.migrations, metadata.migrations);
  assert.notEqual(snapshot.metadata.warnings, metadata.warnings);
  assert.equal(Object.isFrozen(snapshot.metadata), true);
  assert.equal(Object.isFrozen(snapshot.metadata.migrations), true);
  assert.equal(Object.isFrozen(snapshot.metadata.warnings), true);
  assert.throws(() => snapshot.metadata.migrations.push("v1"), TypeError);
  metadata.migrations.push("caller-mutation");
  assert.deepEqual(snapshot.metadata.migrations, ["v0"]);
});

test("config snapshot rejects protocol and version drift", () => {
  assert.throws(
    () => validateConfigSnapshot({ protocol: "other", version: 1 }),
    /invalid agent config protocol/,
  );
  assert.throws(
    () => validateConfigSnapshot({ protocol: "noobot.agent-config", version: 2 }),
    /unsupported agent config protocol version/,
  );
});
