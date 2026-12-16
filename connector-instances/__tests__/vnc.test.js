/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { CONNECTOR_FAILURE_CODE, normalizeConnectorParameters } from "@noobot/connector-protocol";
import { BUILTIN_CONNECTOR_INSTANCES } from "../src/implementations.js";

const vnc = BUILTIN_CONNECTOR_INSTANCES.find(
  (item) => item.definition.instanceType === "builtin.desktop.vnc",
);
test("only omitted VNC choices use defaults; malformed choices never enable control", () => {
  const normalize = (options) =>
    normalizeConnectorParameters(vnc.definition, { host: "test", password: "test", ...options });
  assert.equal(normalize().transportMode, "auto");
  assert.equal(normalize().shared, true);
  assert.equal(normalize({ shared: false }).shared, false);
  assert.equal(normalize({ viewOnly: "true" }).viewOnly, true);
  for (const viewOnly of ["TRUE", "", null, 1, {}])
    assert.throws(() => normalize({ viewOnly }), /viewOnly/);
  for (const transportMode of ["", null, "unknown"])
    assert.throws(() => normalize({ transportMode }), /transportMode/);
});

const handle = {
  state: "ready",
  viewOnly: true,
  capabilities: { capture: true },
  width: 20,
  height: 12,
  revision: 2,
};
test("view-only connections never initiate SFTP verification", async () => {
  const parameters = { viewOnly: true, sftpUsername: "unused" };
  assert.equal(await vnc.connectedTrustChallenge(parameters), undefined);
});

test("cancelling a pending capture stops the driver before attachment publication", async () => {
  const controller = new AbortController();
  let driverSignal;
  const result = await vnc.access({
    handle: {
      ...handle,
      capture({ signal }) {
        driverSignal = signal;
        controller.abort();
        signal.throwIfAborted();
      },
    },
    request: { operation: "capture", input: { afterRevision: 2 } },
    context: { abortSignal: controller.signal, artifactSink: assert.fail },
  });
  assert.equal(driverSignal.aborted, true);
  assert.equal(result.code, CONNECTOR_FAILURE_CODE.ABORTED);
});

test("view-only VNC rejects input and transfers before invoking a driver", async () => {
  for (const operation of [
    "key",
    "type",
    "click",
    "move",
    "scroll",
    "drag",
    "upload",
    "download",
  ]) {
    const result = await vnc.access({ handle, request: { operation, input: {} } });
    assert.equal(result.ok, false);
  }
});
test("VNC capture uses the session sink and VNC provenance", async () => {
  let saved;
  const result = await vnc.access({
    handle: {
      ...handle,
      capture: async () => ({ png: Buffer.from("image"), width: 10, height: 6, revision: 1 }),
    },
    request: { operation: "capture", input: {} },
    context: {
      artifactSink: async (files, options) => {
        saved = { files, options };
        return { attachments: [{ name: "vnc-1.png" }] };
      },
    },
  });
  assert.equal(result.output.width, 10);
  assert.equal(result.output.height, 6);
  assert.equal(saved.files[0].name, "vnc-1.png");
  assert.equal(saved.options.generationSource, "vnc_connector_capture");
  assert.equal(result.ok, true);
});

test("resize keeps connection healthy and passes crop and revision to the driver", async () => {
  const region = { x: 1, y: 1, width: 1, height: 1 };
  const result = await vnc.access({
    handle: {
      ...handle,
      state: "resizing",
      capture: async (options) => {
        assert.deepEqual(options.region, region);
        assert.equal(options.afterRevision, 2);
        return { png: Buffer.from("test"), revision: 3, width: 1, height: 1 };
      },
    },
    request: { operation: "capture", input: { afterRevision: 2, region } },
    context: { artifactSink: async () => ({ attachments: [{}] }) },
  });
  assert.equal(result.ok, true);
  assert.equal(result.output.x, 1);
});
