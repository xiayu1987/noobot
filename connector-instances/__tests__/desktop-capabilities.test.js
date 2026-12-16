/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { desktopAccess } from "../src/desktop/access.js";
import { validateGesture } from "@noobot/desktop-core/input-contract";
import { RDP_DEFINITION, VNC_DEFINITION } from "../src/definitions.js";

test("desktop scroll schemas and driver validation exclude zero and agree on bounds", () => {
  const bounds = { width: 1, height: 1 };
  const point = { x: 0, y: 0 };
  for (const definition of [RDP_DEFINITION, VNC_DEFINITION]) {
    const scroll = definition.operations.find(({ name }) => name === "scroll");
    const { minimum, maximum, not } = scroll.inputSchema.properties.steps;
    assert.equal(not.const, 0);
    const check = (steps) => validateGesture("scroll", { ...point, steps }, bounds);
    for (const steps of [minimum, -1, 1, maximum]) check(steps);
    for (const steps of [minimum - 1, 0, 0.5, maximum + 1])
      assert.throws(() => check(steps), RangeError);
  }
  assert.throws(() => validateGesture("unknown", point, bounds), RangeError);
  const inherited = Object.assign(Object.create(point), { a: 1, b: 2 });
  assert.throws(() => validateGesture("move", inherited, bounds), RangeError);
});

test("desktop status and execution honor driver and instance restrictions", async () => {
  const api = desktopAccess("test");
  const handle = {
    state: "ready",
    width: 10,
    height: 10,
    revision: 1,
    capabilities: { keyboard: false, pointer: false, unicodeText: true, internal: 42 },
    capture() {},
    type: assert.fail,
    move: assert.fail,
  };
  const connector = { parameters: {} };
  const status = await api.access({ handle, connector });
  assert.equal(status.output.state, "ready");
  assert.equal(status.output.capabilities.internal, undefined);
  for (const operation of ["type", "move"]) {
    assert.equal(status.output.capabilities[operation === "type" ? "text" : operation], false);
    assert.equal(
      (await api.access({ handle, connector, request: { operation, input: {} } })).ok,
      false,
    );
  }
  connector.parameters.viewOnly = true;
  assert.equal((await api.access({ handle, connector })).output.capabilities.fileTransfer, false);
  assert.equal(api.allowsOperation({}, "unknown"), false);
});
