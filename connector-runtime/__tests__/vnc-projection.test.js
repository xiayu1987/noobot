/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { ConnectorRuntime } from "../src/connector-runtime.js";
import { BUILTIN_CONNECTOR_INSTANCES } from "@noobot/connector-instances";

const desktops = BUILTIN_CONNECTOR_INSTANCES.filter(
  ({ definition }) => definition.type === "desktop",
);
const vnc = desktops.find(({ definition }) => definition.subType === "vnc");

for (const driver of desktops) {
  test(`${driver.definition.subType} creation receives runtime cancellation`, async () => {
    const record = {
      ownerUserId: "user",
      connectorId: "desktop",
      instanceType: driver.definition.instanceType,
    };
    const reason = new Error("cancelled before transport");
    let failure;
    const runtime = new ConnectorRuntime({
      workspaceRoot: process.cwd(),
      repository: { get: async () => record },
      secretStore: {
        unseal: () => ({ host: "127.0.0.1", port: 1, username: "fixture", password: "test" }),
      },
    });
    runtime.register({
      ...driver,
      publicFailureMessage(error) {
        failure = error;
        return "Cancelled";
      },
    });
    await runtime.connect({
      userId: record.ownerUserId,
      connectorId: record.connectorId,
      context: { abortSignal: AbortSignal.abort(reason) },
    });
    assert.equal(failure, reason);
    assert.equal(runtime.handles.size, 0);
  });
}

test("sealed listings reflect active VNC permissions without exposing secrets", async () => {
  const record = {
    ownerUserId: "user",
    connectorId: "desktop",
    instanceType: vnc.definition.instanceType,
    sealedParameters: "opaque",
  };
  const runtime = new ConnectorRuntime({
    workspaceRoot: process.cwd(),
    secretStore: {},
    repository: { list: async () => [record] },
  });
  runtime.register(vnc);
  const names = async () => {
    const [item] = await runtime.listUserConnectors("user");
    assert.equal(item.parameters, undefined);
    return item.operations.map(({ name }) => name);
  };
  const read = ["status", "capture"];
  assert.deepEqual(await names(), read);
  const parameters = { viewOnly: true };
  runtime.handles.set(runtime._key("user", "desktop"), { record: { ...record, parameters } });
  assert.deepEqual(await names(), read);
  parameters.viewOnly = false;
  const control = [...read, "key", "type", "click", "move", "scroll", "drag"];
  assert.deepEqual(await names(), control);
  const active = runtime.handles.get(runtime._key("user", "desktop"));
  active.handle = {
    capabilities: { capture: true, keyboard: false, text: true },
    capture: assert.fail,
    type: assert.fail,
  };
  assert.deepEqual(await names(), read);
  active.handle = undefined;
  Object.assign(parameters, { sftpUsername: "test", sftpPassword: "fixture" });
  assert.deepEqual(await names(), control);
  parameters.sftpHostKeySha256 = "A".repeat(43);
  assert.deepEqual(await names(), control);
  active.trustVerified = true;
  assert.deepEqual(await names(), ["upload", "download", ...control]);
  parameters.viewOnly = true;
  assert.deepEqual(await names(), read);
});

for (const driver of desktops) {
  test(`${driver.definition.subType} transfer requires successful connected trust`, async () => {
    const target = { userId: "user", connectorId: "desktop" };
    const record = {
      ownerUserId: target.userId,
      connectorId: target.connectorId,
      instanceType: driver.definition.instanceType,
    };
    const runtime = new ConnectorRuntime({
      workspaceRoot: process.cwd(),
      repository: { get: async () => record, list: async () => [record] },
      secretStore: {
        unseal: () => ({
          host: "localhost",
          username: "test",
          password: "test",
          sftpUsername: "test",
          sftpPassword: "test",
          sftpHostKeySha256: "A".repeat(43),
        }),
      },
    });
    let verified = false;
    runtime.register({
      ...driver,
      create: async () => ({ state: "ready", capabilities: {}, disconnect() {} }),
      connectedTrustChallenge() {
        if (!verified) throw Error("offline");
      },
    });
    const access = (operation) =>
      runtime.access({
        userId: target.userId,
        request: { connectorId: target.connectorId, operation, input: {} },
      });
    const check = async (enabled) => {
      const [item] = await runtime.listUserConnectors(target.userId);
      for (const operation of ["upload", "download"]) {
        assert.equal(
          item.operations.some(({ name }) => name === operation),
          enabled,
        );
        if (!enabled) await assert.rejects(access(operation), /not registered/);
      }
      assert.equal((await access("status")).output.capabilities.fileTransfer, enabled);
    };
    await runtime.connect(target);
    await check(false);
    for (verified of [true, false]) {
      await runtime.connect({ ...target, trust: "retry" });
      await check(verified);
    }
    await runtime.disconnect(target);
  });
}
