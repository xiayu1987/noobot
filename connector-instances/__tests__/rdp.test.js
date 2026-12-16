/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  connectorOperationCancellation,
  normalizeConnectorParameters,
} from "@noobot/connector-protocol";
import { BUILTIN_CONNECTOR_INSTANCES, RDP_DEFINITION } from "../src/index.js";

const rdp = BUILTIN_CONNECTOR_INSTANCES.find((item) => item.definition === RDP_DEFINITION);

test("RDP catalog is enumerable, immutable and serializable", () => {
  assert.ok(Object.isFrozen(RDP_DEFINITION));
  assert.ok(Object.keys(RDP_DEFINITION).includes("operations"));
  const snapshot = { ...RDP_DEFINITION };
  assert.equal(snapshot.operations, RDP_DEFINITION.operations);
  assert.deepEqual(structuredClone(RDP_DEFINITION), snapshot);
  assert.deepEqual(JSON.parse(JSON.stringify(RDP_DEFINITION)), snapshot);
});

test("capture and file operations accept cancellation after dispatch", () => {
  const cancellable = RDP_DEFINITION.operations
    .map(({ name }) => name)
    .filter((name) => connectorOperationCancellation(rdp, name) === "request_cancellable");
  assert.deepEqual(cancellable.sort(), ["capture", "download", "upload"]);
});

test("SFTP reports only missing configuration and checks the attachment sink for downloads", async () => {
  const parameters = { sftpUsername: "fixture" };
  const run = (operation) =>
    rdp.access({
      handle: { state: "ready" },
      trustVerified: true,
      connector: { parameters },
      request: { operation, input: {} },
    });
  assert.equal(
    (await run("upload")).error,
    "Missing SFTP settings: sftpPassword, sftpHostKeySha256",
  );
  parameters.sftpPassword = "fixture";
  parameters.sftpHostKeySha256 = "invalid";
  assert.equal((await run("download")).error, "Session attachment sink required");
  assert.equal((await run("upload")).code, "connector_config_invalid");
  parameters.sftpHostKeySha256 = "A".repeat(43);
  assert.equal((await run("upload")).code, "connector_input_invalid");
});

test("RDP preserves session conflicts during health and access even before state changes", async () => {
  const reason = Object.assign(new Error("private details"), {
    code: "ERR_RDP_SESSION_SELECTION_REQUIRED",
  });
  const handle = { state: "ready", signal: AbortSignal.abort(reason) };
  for (const result of [rdp.health({ handle }), await rdp.access({ handle })]) {
    assert.equal(result.ok, false);
    assert.equal(result.error, rdp.publicFailureMessage(reason));
    assert.match(result.error, /0xFFFFFFFB/);
    assert.doesNotMatch(result.error, /private details/);
  }
  handle.signal = AbortSignal.abort(new Error("private details"));
  assert.equal(rdp.health({ handle }).error, "RDP desktop disconnected");
});

test("RDP catalog preserves secret values and omits blank optional fields", () => {
  assert.equal(rdp.definition.fields.find((field) => field.name === "password").secret, true);
  const parameters = { host: "example.invalid", username: "test", password: " test " };
  assert.deepEqual(normalizeConnectorParameters(rdp.definition, { ...parameters, port: "" }), {
    ...parameters,
    sftpPort: 22,
  });
  const parse = (sftpPort) =>
    normalizeConnectorParameters(rdp.definition, { ...parameters, sftpPort });
  assert.equal(parse("").sftpPort, 22);
  assert.equal(parse("2222").sftpPort, 2222);
  assert.throws(() => normalizeConnectorParameters(rdp.definition, {}), /required/);
});

test("RDP reports only live frame metadata and releases the desktop", async () => {
  const handle = {
    state: "ready",
    width: 800,
    height: 600,
    revision: 2,
    capabilities: { capture: true },
    capture: assert.fail,
    async disconnect() {
      this.state = "closed";
    },
  };
  assert.deepEqual(await rdp.access({ handle }), {
    ok: true,
    output: {
      state: "ready",
      width: 800,
      height: 600,
      revision: 2,
      capabilities: {
        capture: true,
        keyboard: false,
        pointer: false,
        move: false,
        drag: false,
        scroll: false,
        text: false,
        unicodeText: false,
        fileTransfer: false,
        clipboard: false,
        resize: false,
      },
    },
  });
  await rdp.dispose({ handle });
  assert.equal((await rdp.health({ handle })).ok, false);
  assert.equal((await rdp.access({ handle })).ok, false);
});

test("RDP validates clicks and publishes the captured revision as a PNG", async () => {
  const clicks = [];
  const handle = {
    state: "ready",
    width: 800,
    height: 600,
    revision: 9,
    capabilities: { pointer: true, capture: true },
    click: (input) => clicks.push(input),
    capture: () => ({ revision: 8, width: 800, height: 600, png: Buffer.from("image") }),
  };
  const context = {
    artifactSink: ([file]) => {
      assert.equal(file.mimeType, "image/png");
      assert.equal(Buffer.from(file.contentBase64, "base64").toString(), "image");
      return { attachments: [file.name] };
    },
  };
  const run = (operation, input = {}) =>
    rdp.access({ handle, request: { operation, input }, context });
  assert.equal((await run("click", { x: 800, y: 0 })).ok, false);
  assert.equal((await run("click", { x: 4, y: 5 })).ok, true);
  assert.deepEqual(clicks, [{ x: 4, y: 5, button: "left" }]);
  assert.deepEqual((await run("capture")).output.attachments, ["rdp-8.png"]);
});
