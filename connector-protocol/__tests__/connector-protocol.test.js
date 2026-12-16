/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  assertConnectorAccessPort,
  assertTrustConfirmation,
  normalizeTrustChallenge,
  assertSelectedConnectorsOwned,
  CONNECTOR_SELECTION_ERROR_CODE,
  assertConnectorInstanceImplementation,
  CONNECTOR_ACCESS_CANCELLATION,
  CONNECTOR_FAILURE_CODE,
  connectorField,
  connectorOperation,
  createConnectorSecretAad,
  createConnectorInstanceDefinition,
  normalizeConnectorAccessContext,
  normalizeConnectorAccessResult,
  normalizeConnectorHealthResult,
  normalizeConnectorParameters,
  normalizeConnectorSecretEnvelope,
  normalizeSelectedConnectorIds,
  projectSelectedConnectorContext,
} from "../src/index.js";

test("operation schemas isolate nested constraints from authors and consumers", () => {
  const inputSchema = {
    type: "object",
    properties: { steps: { type: "integer", not: { const: 0 } } },
    required: ["steps"],
  };
  const operation = connectorOperation("scroll", { description: "Scroll", inputSchema });
  inputSchema.properties.steps.not.const = 1;
  const schema = operation.inputSchema;
  assert.equal(schema.properties.steps.not.const, 0);
  assert.throws(() => {
    schema.properties.steps.not.const = 2;
  }, TypeError);
  assert.throws(() => schema.required.pop(), TypeError);
});

test("enum validation checks the exact option snapshot including holes", () => {
  const options = ["auto", "direct-tls"];
  const field = connectorField("mode", { kind: "enum", options });
  delete options[1];
  assert.deepEqual(field.options, ["auto", "direct-tls"]);
  assert.throws(() => connectorField("mode", { kind: "enum", options }), /Invalid connector enum/);
});

test("deferred operations use the same validation and immutable snapshot as static operations", () => {
  const identity = { instanceType: "test.local", type: "test", subType: "local" };
  const operation = { name: "read", description: "Read a value" };
  let calls = 0;
  const definition = createConnectorInstanceDefinition({
    ...identity,
    operations() {
      calls++;
      return [operation];
    },
  });
  assert.ok(Object.keys(definition).includes("operations"));
  assert.equal(calls, 0);
  const snapshot = definition.operations;
  assert.ok(Object.isFrozen(snapshot));
  assert.equal(snapshot, definition.operations);
  assert.equal(calls, 1);
  for (const operations of [[], [operation, operation], [{ name: "read" }]]) {
    assert.throws(() => createConnectorInstanceDefinition({ ...identity, operations }), TypeError);
    const lazy = createConnectorInstanceDefinition({ ...identity, operations: () => operations });
    assert.throws(() => lazy.operations, TypeError);
  }
});

test("port fields accept decimal ports only and preserve general numeric fields", () => {
  const fields = [
    connectorField("endpoint", { kind: "port" }),
    connectorField("rate", { kind: "number" }),
  ];
  const parse = (endpoint) => normalizeConnectorParameters({ fields }, { endpoint, rate: 0.5 });
  for (const port of [1, 65535, "22"]) {
    assert.deepEqual(parse(port), { endpoint: Number(port), rate: 0.5 });
  }
  for (const port of [0, -1, 65536, 1.5, "1e2", true, [22], Infinity]) {
    assert.throws(() => parse(port), /port: endpoint/);
  }
});

test("trust confirmation requires the exact pending identity before its expiry", () => {
  const now = Date.parse("2026-12-13T00:00:00Z");
  for (const kind of ["tls", "ssh"]) {
    const pending = normalizeTrustChallenge({
      kind,
      host: "desktop",
      port: 22,
      fingerprint: "identity",
      expires: new Date(now + 1000).toISOString(),
      ...(kind === "tls" && { serverName: "desktop" }),
    });
    assert.deepEqual(assertTrustConfirmation(pending, { ...pending }, now), pending);
    for (const confirmation of [
      null,
      [],
      "identity",
      { ...pending, extra: true },
      { ...pending, fingerprint: "changed" },
      { ...pending, host: "other" },
      { ...pending, kind: "other" },
      { ...pending, port: 23 },
      { ...pending, expires: new Date(now + 2000).toISOString() },
    ]) {
      assert.throws(() => assertTrustConfirmation(pending, confirmation, now), /does not match/);
    }
    assert.throws(() => assertTrustConfirmation(pending, pending, now + 1000), /expired/);
    assert.throws(() => assertTrustConfirmation(pending, pending, now + 1001), /expired/);
    assert.throws(() => assertTrustConfirmation(undefined, pending, now), /expired/);
  }
  for (const malformed of [null, [], {}, { kind: "other" }]) {
    assert.throws(() => normalizeTrustChallenge(malformed), /Invalid connector trust challenge/);
  }
});

test("connector ownership rejection has a stable protocol classification", () => {
  assert.throws(
    () => assertSelectedConnectorsOwned(["other"], []),
    (error) => {
      assert.equal(error.code, CONNECTOR_SELECTION_ERROR_CODE.NOT_OWNED);
      assert.equal(error.statusCode, undefined);
      return error instanceof TypeError;
    },
  );
});

test("connector definitions validate one canonical instance shape", () => {
  const definition = createConnectorInstanceDefinition({
    instanceType: "example.terminal.ssh",
    type: "terminal",
    subType: "ssh",
    fields: [connectorField("host", { required: true })],
    operations: [
      connectorOperation("execute", {
        description: "Execute a command.",
        inputSchema: { type: "object", properties: {} },
      }),
    ],
  });
  assert.deepEqual(normalizeConnectorParameters(definition, { host: "example.com" }), {
    host: "example.com",
  });
  assert.throws(() => normalizeConnectorParameters(definition, {}), /host/);
  const extensibleDefinition = createConnectorInstanceDefinition({
    instanceType: "example.cloud.storage",
    type: "cloud-storage",
    subType: "object-store",
    fields: [],
    operations: [
      connectorOperation("read", {
        description: "Read an object.",
        inputSchema: { type: "object", properties: {} },
      }),
    ],
  });
  assert.equal(extensibleDefinition.type, "cloud-storage");
  assert.throws(
    () =>
      createConnectorInstanceDefinition({
        instanceType: "example.invalid",
        type: "Cloud Storage",
        subType: "object-store",
        operations: [
          connectorOperation("read", {
            description: "Read an object.",
            inputSchema: { type: "object", properties: {} },
          }),
        ],
      }),
    /type/,
  );
});

test("connector secret protocol defines one authenticated envelope and identity binding", () => {
  assert.deepEqual(
    normalizeConnectorSecretEnvelope({
      version: 1,
      algorithm: "aes-256-gcm",
      iv: "iv",
      tag: "tag",
      ciphertext: "ciphertext",
    }),
    {
      version: 1,
      algorithm: "aes-256-gcm",
      iv: "iv",
      tag: "tag",
      ciphertext: "ciphertext",
    },
  );
  assert.equal(
    createConnectorSecretAad({
      userId: "alice",
      connectorId: "con_1",
      instanceType: "builtin.database.postgres",
    }),
    '{"protocol":"noobot.connector.parameters","version":1,"userId":"alice","connectorId":"con_1","instanceType":"builtin.database.postgres"}',
  );
  assert.throws(
    () =>
      normalizeConnectorSecretEnvelope({
        version: 1,
        algorithm: "aes-256-cbc",
        iv: "iv",
        tag: "tag",
        ciphertext: "ciphertext",
      }),
    /algorithm/,
  );
});

test("connector selection is an ordered unique list and context excludes credentials", () => {
  assert.deepEqual(normalizeSelectedConnectorIds(["a", "a", "b"]), ["a", "b"]);
  assert.deepEqual(
    projectSelectedConnectorContext(
      ["a"],
      [{ connectorId: "a", name: "db", type: "database", subType: "mysql", password: "secret" }],
    ),
    [
      {
        connector_id: "a",
        connector_name: "db",
        connector_type: "database",
        connector_sub_type: "mysql",
        connector_operations: [],
      },
    ],
  );
});

test("connector access port exposes only the generic Agent operations", () => {
  const port = {
    access: async () => ({ ok: true }),
    listUserConnectors: async () => [],
  };
  assert.equal(assertConnectorAccessPort(port), port);
  assert.throws(
    () => assertConnectorAccessPort({ access: async () => ({ ok: true }) }),
    /listUserConnectors/,
  );
});

test("connector access context keeps one authoritative shape for request cancellation", () => {
  const controller = new AbortController();
  const sink = { write: () => {} };
  const context = normalizeConnectorAccessContext({
    sessionId: " s1 ",
    artifactSink: sink,
    abortSignal: controller.signal,
    unknown: "dropped",
  });
  assert.equal(context.sessionId, "s1");
  assert.equal(context.artifactSink, sink);
  assert.equal(context.abortSignal, controller.signal);
  assert.equal("unknown" in context, false);
  assert.equal(Object.isFrozen(context), true);
  const empty = normalizeConnectorAccessContext();
  assert.deepEqual(empty, { sessionId: "", artifactSink: null, abortSignal: null });
  assert.throws(
    () => normalizeConnectorAccessContext({ abortSignal: { aborted: false } }),
    /must be an AbortSignal/,
  );
});

test("connector implementations must declare their access cancellation semantics", () => {
  const base = {
    definition: createConnectorInstanceDefinition({
      instanceType: "example.database.mysql",
      type: "database",
      subType: "mysql",
      fields: [connectorField("host", { required: true })],
      operations: [
        connectorOperation("execute", {
          description: "Execute a command.",
          inputSchema: { type: "object", properties: {} },
        }),
      ],
    }),
    create: async () => ({}),
    health: async () => ({ ok: true }),
    access: async () => ({ ok: true }),
    dispose: async () => {},
  };
  assert.throws(
    () => assertConnectorInstanceImplementation(base),
    /connector access cancellation is invalid/,
  );
  assert.throws(
    () => assertConnectorInstanceImplementation({ ...base, accessCancellation: "maybe" }),
    /connector access cancellation is invalid/,
  );
  for (const semantics of Object.values(CONNECTOR_ACCESS_CANCELLATION)) {
    const implementation = { ...base, accessCancellation: semantics };
    assert.equal(assertConnectorInstanceImplementation(implementation), implementation);
  }
});

test("connector access results carry output on success and a named failure on error", () => {
  assert.deepEqual(normalizeConnectorAccessResult({ ok: true, output: { stdout: "x" } }), {
    ok: true,
    output: { stdout: "x" },
  });
  assert.deepEqual(
    normalizeConnectorAccessResult({
      ok: false,
      error: "boom",
      code: CONNECTOR_FAILURE_CODE.EXECUTION_FAILED,
      output: { exitCode: 2 },
    }),
    {
      ok: false,
      error: "boom",
      code: CONNECTOR_FAILURE_CODE.EXECUTION_FAILED,
      output: { exitCode: 2 },
    },
  );
  assert.throws(() => normalizeConnectorAccessResult({ ok: true }), /output must be an object/);
  assert.throws(() => normalizeConnectorAccessResult(undefined), /must be an object/);
  assert.throws(
    () => normalizeConnectorAccessResult({ ok: "yes", output: {} }),
    /ok must be boolean/,
  );
  assert.throws(
    () => normalizeConnectorAccessResult({ ok: true, output: {}, status: "completed" }),
    /unsupported field: status/,
  );
  assert.throws(
    () => normalizeConnectorAccessResult({ ok: false, code: CONNECTOR_FAILURE_CODE.ABORTED }),
    /failure error is required/,
  );
  assert.throws(
    () => normalizeConnectorAccessResult({ ok: false, error: "boom", code: 400 }),
    /failure code is invalid/,
  );
  assert.throws(
    () =>
      normalizeConnectorAccessResult({
        ok: false,
        error: "boom",
        code: CONNECTOR_FAILURE_CODE.ABORTED,
        diagnostics: {},
      }),
    /unsupported field: diagnostics/,
  );
});

test("connector health results carry no output and a named failure on error", () => {
  assert.deepEqual(normalizeConnectorHealthResult({ ok: true }), { ok: true });
  assert.deepEqual(
    normalizeConnectorHealthResult({
      ok: false,
      error: "refused",
      code: CONNECTOR_FAILURE_CODE.CONNECT_FAILED,
    }),
    { ok: false, error: "refused", code: CONNECTOR_FAILURE_CODE.CONNECT_FAILED },
  );
  assert.throws(
    () => normalizeConnectorHealthResult({ ok: true, output: {} }),
    /unsupported field: output/,
  );
  assert.throws(
    () => normalizeConnectorHealthResult({ ok: false, error: "x", code: 1 }),
    /failure code is invalid/,
  );
});
