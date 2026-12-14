/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createConnectorInstanceDefinition,
  connectorField,
  connectorOperation,
  CONNECTOR_ACCESS_CANCELLATION,
  CONNECTOR_FAILURE_CODE,
} from "@noobot/connector-protocol";

const executeOperation = () =>
  connectorOperation("execute", {
    description: "Execute the test operation.",
    inputSchema: { type: "object", properties: {} },
  });
import { ConnectorRuntime } from "../src/index.js";

function repository() {
  const records = [];
  return {
    list: async (userId) => records.filter((item) => item.ownerUserId === userId),
    get: async ({ userId, connectorId }) =>
      records.find((item) => item.ownerUserId === userId && item.connectorId === connectorId) ||
      null,
    create: async (input) => {
      const record = {
        ...input,
        connectorId: input.connectorId,
        ownerUserId: input.userId,
      };
      records.push(record);
      return record;
    },
    update: async () => null,
    delete: async () => false,
  };
}

function secretStore() {
  return {
    seal: ({ parameters }) => ({
      version: 1,
      algorithm: "test",
      parameters,
    }),
    unseal: ({ sealedParameters }) => sealedParameters.parameters,
    unlockUser: async () => {},
    lockUser: () => {},
    rotateUserKey: async () => {},
  };
}

test("runtime rejects unregistered instances and owns their lifecycle", async () => {
  const runtime = new ConnectorRuntime({
    repository: repository(),
    secretStore: secretStore(),
    workspaceRoot: "/workspace",
  });
  await assert.rejects(
    runtime.createConnector({ userId: "u1", name: "x", instanceType: "missing" }),
    (error) => /not registered/.test(error.message) && error.statusCode === 400,
  );
  let disposed = false;
  runtime.register({
    definition: createConnectorInstanceDefinition({
      instanceType: "test.echo",
      type: "terminal",
      subType: "echo",
      fields: [connectorField("token", { required: true, secret: true })],
      operations: [executeOperation()],
    }),
    accessCancellation: CONNECTOR_ACCESS_CANCELLATION.REQUEST_CANCELLABLE,
    create: async () => ({ ready: true }),
    health: async () => ({ ok: true }),
    access: async ({ request }) => ({ ok: true, output: request.input }),
    dispose: async () => {
      disposed = true;
    },
  });
  const record = await runtime.createConnector({
    userId: "u1",
    name: "echo",
    instanceType: "test.echo",
    parameters: { token: "secret" },
  });
  const connection = await runtime.connect({ userId: "u1", connectorId: record.connectorId });
  assert.equal(connection.connected, true);
  assert.equal(connection.connector.status, "connected");
  await assert.rejects(
    runtime.updateConnector({
      userId: "u1",
      connectorId: record.connectorId,
      name: "echo",
      instanceType: "test.echo",
      parameters: {},
    }),
    /required/,
  );
  assert.equal(disposed, false);
  const result = await runtime.access({
    userId: "u1",
    request: { connectorId: record.connectorId, operation: "execute", input: { value: 1 } },
  });
  assert.deepEqual(result.output, { value: 1 });
  await assert.rejects(
    runtime.access({
      userId: "u2",
      request: { connectorId: record.connectorId, operation: "execute", input: {} },
    }),
    (error) => /not found/.test(error.message) && error.statusCode === 400,
  );
  await runtime.disconnect({ userId: "u1", connectorId: record.connectorId });
  assert.equal(disposed, true);
});

async function desktopFixture(overrides, store = repository(), secrets = secretStore()) {
  const runtime = new ConnectorRuntime({
    repository: store,
    secretStore: secrets,
    workspaceRoot: "/workspace",
  });
  runtime.register({
    definition: createConnectorInstanceDefinition({
      instanceType: "test.echo",
      type: "terminal",
      subType: "echo",
      fields: [],
      operations: [executeOperation()],
    }),
    accessCancellation: CONNECTOR_ACCESS_CANCELLATION.NOT_CANCELLABLE,
    create: async () => ({}),
    health: async () => ({ ok: true }),
    access: async () => ({}),
    dispose: async () => {},
    ...overrides,
  });
  const userId = "u1";
  const { connectorId } = await runtime.createConnector({
    userId,
    name: "echo",
    instanceType: "test.echo",
  });
  return { runtime, target: { userId, connectorId } };
}

test("queued cancellation prevents dispatch even for non-interruptible operations", async () => {
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  const calls = [];
  const { runtime, target } = await desktopFixture({
    access: async ({ context }) => {
      calls.push(context.abortSignal);
      started.resolve();
      await gate.promise;
      return { ok: true, output: {} };
    },
  });
  await runtime.connect(target);
  const controller = new AbortController();
  const run = () =>
    runtime.access({
      userId: target.userId,
      context: { abortSignal: controller.signal },
      request: { connectorId: target.connectorId, operation: "execute", input: {} },
    });
  const first = run();
  await started.promise;
  const second = run();
  controller.abort();
  gate.resolve();
  assert.equal((await first).ok, true);
  assert.equal((await second).code, "connector_aborted");
  assert.deepEqual(calls, [null]);
});

test("release drains a pending connection once before locking the owner", async () => {
  const gate = Promise.withResolvers();
  const events = [];
  const { runtime, target } = await desktopFixture(
    {
      create: () => gate.promise,
      dispose: async () => {
        events.push("disposed");
      },
    },
    repository(),
    { ...secretStore(), lockUser: () => events.push("locked") },
  );
  const connecting = runtime.connect(target);
  const first = runtime.releaseUser(target.userId);
  const second = runtime.releaseUser(target.userId);
  await assert.rejects(runtime.connect(target), /being released/);
  gate.resolve({});
  await connecting;
  assert.equal((await first).releasedCount, 1);
  assert.deepEqual(await first, await second);
  assert.deepEqual(events, ["disposed", "locked"]);
  assert.equal((await runtime.listUserConnectors(target.userId))[0].status, "disconnected");
});

test("failed disposal still locks the user and reports the failure", async () => {
  let locked = false;
  const { runtime, target } = await desktopFixture(
    {
      dispose: async () => {
        throw new Error("dispose");
      },
    },
    repository(),
    {
      ...secretStore(),
      lockUser: () => {
        locked = true;
      },
    },
  );
  await runtime.connect(target);
  await assert.rejects(runtime.releaseUser(target.userId), AggregateError);
  assert.equal(locked, true);
});

test("trust confirmation cannot reopen a desktop lost during persistence", async () => {
  const controller = new AbortController();
  let creates = 0;
  const { runtime, target } = await desktopFixture(
    {
      create: async () => {
        creates++;
        return { signal: controller.signal };
      },
      connectedTrustChallenge: async () => ({
        kind: "ssh",
        host: "desktop",
        port: 22,
        fingerprint: "SHA256:" + "A".repeat(43),
        expires: new Date(Date.now() + 60000).toISOString(),
      }),
      confirmCertificate: () => ({}),
    },
    {
      ...repository(),
      update: async () => {
        controller.abort();
        return true;
      },
    },
  );
  const { certificate, connector } = await runtime.connect(target);
  assert.equal(connector.pendingTrustKind, "ssh");
  const result = await runtime.connect({ ...target, trust: certificate });
  assert.equal(result.connected, false);
  assert.equal(result.connector.pendingTrustKind, undefined);
  assert.equal(creates, 1);
});

test("invalid or expired confirmations cannot invoke binding or persistence", async () => {
  for (const kind of ["tls", "ssh"]) {
    let bindings = 0;
    let writes = 0;
    const challenge = {
      kind,
      host: "desktop",
      port: 22,
      fingerprint: "identity",
      expires: "2026-12-13T00:00:01.000Z",
      ...(kind === "tls" && { serverName: "desktop" }),
    };
    const { runtime, target } = await desktopFixture(
      {
        connectedTrustChallenge: async () => challenge,
        confirmCertificate: () => {
          bindings++;
          return {};
        },
      },
      {
        ...repository(),
        update: async () => {
          writes++;
          return true;
        },
      },
    );
    runtime.now = () => "2026-12-13T00:00:00.000Z";
    await runtime.connect(target);
    await assert.rejects(
      runtime.connect({ ...target, trust: { ...challenge, fingerprint: "changed" } }),
      (error) => error.statusCode === 400 && /does not match/.test(error.message),
    );
    runtime.now = () => challenge.expires;
    await assert.rejects(
      runtime.connect({ ...target, trust: challenge }),
      (error) => error.statusCode === 400 && /expired/.test(error.message),
    );
    assert.equal(bindings, 0);
    assert.equal(writes, 0);
  }
});

test("confirmed trust is persisted before the same connected check runs again", async () => {
  const controller = new AbortController();
  let checks = 0;
  let creates = 0;
  const store = repository();
  store.update = async ({ userId, connectorId, sealedParameters }) => {
    const record = await store.get({ userId, connectorId });
    record.sealedParameters = sealedParameters;
    return record;
  };
  const challenge = {
    kind: "ssh",
    host: "desktop",
    port: 22,
    fingerprint: "SHA256:" + "A".repeat(43),
    expires: new Date(Date.now() + 60000).toISOString(),
  };
  const { runtime, target } = await desktopFixture(
    {
      definition: createConnectorInstanceDefinition({
        instanceType: "test.echo",
        type: "terminal",
        subType: "echo",
        fields: [connectorField("pin")],
        operations: [executeOperation()],
      }),
      create: async () => {
        creates++;
        return { signal: controller.signal };
      },
      connectedTrustChallenge: async (parameters, { signal }) => {
        checks++;
        assert.equal(signal, controller.signal);
        if (!parameters.pin) return challenge;
        assert.equal(parameters.pin, challenge.fingerprint);
        assert.equal(
          (await store.get(target)).sealedParameters.parameters.pin,
          challenge.fingerprint,
        );
        if (checks === 2) throw new Error("authentication failed");
      },
      confirmCertificate: () => ({ pin: challenge.fingerprint }),
    },
    store,
  );
  const first = await runtime.connect(target);
  const confirmed = await runtime.connect({ ...target, trust: first.certificate });
  assert.equal(confirmed.connected, true);
  assert.equal(confirmed.connector.trustError, "authentication failed");
  assert.equal(confirmed.certificate, undefined);
  const recovered = await runtime.connect({ ...target, trust: "retry" });
  assert.equal(recovered.connector.trustError, undefined);
  assert.equal(recovered.connector.connectedAt, first.connector.connectedAt);
  assert.equal(checks, 3);
  assert.equal(creates, 1);
});

test("retry replaces pending trust and clears errors without reopening the desktop", async () => {
  let creates = 0;
  let checks = 0;
  const { runtime, target } = await desktopFixture({
    create: async () => {
      creates++;
      return {};
    },
    connectedTrustChallenge: async () => {
      if (++checks === 2) throw new Error("offline");
      if (checks === 1)
        return {
          kind: "ssh",
          host: "desktop",
          port: 22,
          fingerprint: "SHA256:" + "A".repeat(43),
          expires: new Date(Date.now() + 60000).toISOString(),
        };
    },
    confirmCertificate: () => ({}),
  });
  const retry = { ...target, trust: "retry" };
  await assert.rejects(runtime.connect(retry), /No active connector/);
  const first = await runtime.connect(target);
  const failed = await runtime.connect(retry);
  assert.equal(failed.connector.trustError, "offline");
  assert.equal(Object.hasOwn(failed, "trustError"), false);
  assert.equal(failed.certificate, undefined);
  await assert.rejects(runtime.connect({ ...target, trust: first.certificate }), /expired/);
  const recovered = await runtime.connect(retry);
  assert.equal(recovered.connector.trustError, undefined);
  assert.equal(recovered.connector.connectedAt, first.connector.connectedAt);
  assert.equal(creates, 1);
  assert.equal(checks, 3);
});

test("polls retain the last trust result until retry completes", async () => {
  const started = Promise.withResolvers();
  const completed = Promise.withResolvers();
  let checks = 0;
  const { runtime, target } = await desktopFixture({
    connectedTrustChallenge: async () => {
      if (++checks === 1) throw new Error("offline");
      started.resolve();
      return completed.promise;
    },
    confirmCertificate: () => null,
  });
  await runtime.connect(target);
  const retry = runtime.connect({ ...target, trust: "retry" });
  await started.promise;
  const [during] = await runtime.listUserConnectors(target.userId);
  completed.resolve();
  const result = await retry;
  assert.equal(during.trustError, "offline");
  assert.equal(result.connector.trustError, undefined);
  await runtime.disconnect(target);
});

test("failed auxiliary check stays visible until disconnect", async () => {
  const { runtime, target } = await desktopFixture({
    connectedTrustChallenge: async () => {
      throw new Error("unavailable");
    },
    confirmCertificate: () => null,
  });
  assert.equal((await runtime.connect(target)).connected, true);
  assert.equal((await runtime.listUserConnectors(target.userId))[0].trustError, "unavailable");
  await runtime.disconnect(target);
  assert.equal((await runtime.listUserConnectors(target.userId))[0].trustError, undefined);
});

test("health exceptions release the handle and preserve both errors if disposal fails", async () => {
  for (const failCleanup of [false, true]) {
    let checks = 0;
    let disposed = 0;
    const fault = new Error("internal diagnostic");
    const cleanup = new Error("cleanup");
    const { runtime, target } = await desktopFixture({
      health: async () => {
        if (checks++) throw fault;
        return { ok: true };
      },
      dispose: async () => {
        disposed++;
        if (failCleanup) throw cleanup;
      },
    });
    await runtime.connect(target);
    await assert.rejects(runtime.health(target), (error) => {
      if (failCleanup) assert.deepEqual(error.errors, [fault, cleanup]);
      else assert.equal(error, fault);
      return true;
    });
    const [item] = await runtime.listUserConnectors(target.userId);
    assert.equal(item.status, "error");
    assert.equal(item.statusMessage, "Connector health check failed");
    assert.equal(await runtime.disconnect(target), false);
    assert.equal(disposed, 1);
  }
});

test("connection loss clears the handle and keeps a public diagnostic until reconnect", async () => {
  const runtime = new ConnectorRuntime({
    repository: repository(),
    secretStore: secretStore(),
    workspaceRoot: "/workspace",
  });
  let disposed = 0;
  let health = { ok: true };
  let controller = new AbortController();
  runtime.register({
    definition: createConnectorInstanceDefinition({
      instanceType: "test.echo",
      type: "terminal",
      subType: "echo",
      fields: [],
      operations: [executeOperation()],
    }),
    accessCancellation: CONNECTOR_ACCESS_CANCELLATION.NOT_CANCELLABLE,
    create: async () => (disposed ? { signal: controller.signal } : {}),
    publicFailureMessage: (error) =>
      error?.code === "REQUIRES_SELECTION" ? "Selection required" : undefined,
    health: async () => health,
    access: async ({ request }) => ({ ok: false, code: request.input.code, error: "failed" }),
    dispose: async () => {
      disposed++;
    },
  });
  const userId = "u1";
  const { connectorId } = await runtime.createConnector({
    userId,
    name: "echo",
    instanceType: "test.echo",
    parameters: {},
  });
  await runtime.connect({ userId, connectorId });
  const run = (code) =>
    runtime.access({ userId, request: { connectorId, operation: "execute", input: { code } } });
  await run(CONNECTOR_FAILURE_CODE.INPUT_INVALID);
  assert.equal((await runtime.listUserConnectors(userId))[0].status, "connected");
  assert.equal(
    (await run(CONNECTOR_FAILURE_CODE.CONNECT_FAILED)).code,
    CONNECTOR_FAILURE_CODE.CONNECT_FAILED,
  );
  assert.equal((await runtime.listUserConnectors(userId))[0].statusMessage, "failed");
  assert.equal(disposed, 1);
  await assert.rejects(run(CONNECTOR_FAILURE_CODE.CONNECT_FAILED), /not connected: failed/);
  assert.equal((await runtime.connect({ userId, connectorId })).connected, true);
  controller.abort(new Error("private details"));
  const [closed] = await runtime.listUserConnectors(userId);
  assert.equal(closed.status, "error");
  assert.equal(closed.statusMessage, "Connector session closed unexpectedly");
  controller = new AbortController();
  await runtime.connect({ userId, connectorId });
  controller.abort(Object.assign(new Error("private details"), { code: "REQUIRES_SELECTION" }));
  assert.equal((await runtime.listUserConnectors(userId))[0].statusMessage, "Selection required");
  await runtime.disconnect({ userId, connectorId });
  assert.equal((await runtime.listUserConnectors(userId))[0].status, "disconnected");
  controller = new AbortController();
  await runtime.connect({ userId, connectorId });
  health = { ok: false, code: CONNECTOR_FAILURE_CODE.CONNECT_FAILED, error: "lost" };
  assert.equal((await runtime.health({ userId, connectorId })).statusMessage, "lost");
  assert.equal(disposed, 2);
  await assert.rejects(run(CONNECTOR_FAILURE_CODE.INPUT_INVALID), /not connected: lost/);
});

test("runtime resolves workspace fields inside the authoritative user workspace", async () => {
  const workspaceRoot = join(tmpdir(), "connector-workspace");
  const runtime = new ConnectorRuntime({
    repository: repository(),
    secretStore: secretStore(),
    workspaceRoot,
  });
  runtime.register({
    definition: createConnectorInstanceDefinition({
      instanceType: "test.file",
      type: "database",
      subType: "file",
      fields: [connectorField("file", { required: true, kind: "workspace_path" })],
      operations: [executeOperation()],
    }),
    accessCancellation: CONNECTOR_ACCESS_CANCELLATION.NOT_CANCELLABLE,
    create: async () => ({}),
    health: async () => ({ ok: true }),
    access: async () => ({ ok: true, output: {} }),
    dispose: async () => {},
  });
  const record = await runtime.createConnector({
    userId: "u1",
    name: "inside",
    instanceType: "test.file",
    parameters: { file: "data/example.db" },
  });
  assert.equal(record.parameters.file, join(workspaceRoot, "u1", "data", "example.db"));
  await assert.rejects(
    runtime.createConnector({
      userId: "u1",
      name: "outside",
      instanceType: "test.file",
      parameters: { file: "../outside.db" },
    }),
    (error) => /outside user workspace/.test(error.message) && error.statusCode === 400,
  );
});

test("runtime serializes access and disposal for one connector", async () => {
  const runtime = new ConnectorRuntime({
    repository: repository(),
    secretStore: secretStore(),
    workspaceRoot: "/workspace",
  });
  const events = [];
  let markAccessStarted;
  let finishAccess;
  const accessStarted = new Promise((resolve) => {
    markAccessStarted = resolve;
  });
  const accessGate = new Promise((resolve) => {
    finishAccess = resolve;
  });
  runtime.register({
    definition: createConnectorInstanceDefinition({
      instanceType: "test.serial",
      type: "terminal",
      subType: "serial",
      fields: [],
      operations: [executeOperation()],
    }),
    accessCancellation: CONNECTOR_ACCESS_CANCELLATION.NOT_CANCELLABLE,
    create: async () => ({}),
    health: async () => ({ ok: true }),
    access: async () => {
      events.push("access-start");
      markAccessStarted();
      await accessGate;
      events.push("access-end");
      return { ok: true, output: {} };
    },
    dispose: async () => events.push("dispose"),
  });
  const record = await runtime.createConnector({
    userId: "u1",
    name: "serial",
    instanceType: "test.serial",
  });
  await runtime.connect({ userId: "u1", connectorId: record.connectorId });
  const access = runtime.access({
    userId: "u1",
    request: { connectorId: record.connectorId, operation: "execute", input: {} },
  });
  await accessStarted;
  const disconnect = runtime.disconnect({ userId: "u1", connectorId: record.connectorId });
  assert.deepEqual(events, ["access-start"]);
  finishAccess();
  await Promise.all([access, disconnect]);
  assert.deepEqual(events, ["access-start", "access-end", "dispose"]);
});

test("runtime migrates a legacy plaintext registry only after user key unlock", async () => {
  const calls = [];
  const legacyRecord = {
    connectorId: "con_legacy",
    ownerUserId: "u1",
    name: "legacy",
    instanceType: "test.echo",
    parameters: { token: "plain-secret" },
  };
  const runtime = new ConnectorRuntime({
    repository: {
      ...repository(),
      readLegacy: async () => ({ version: 2, connectors: [legacyRecord] }),
      migrateLegacy: async (payload) => calls.push({ operation: "migrate", payload }),
    },
    secretStore: {
      ...secretStore(),
      unlockUser: async (payload) => calls.push({ operation: "unlock", payload }),
    },
    workspaceRoot: "/workspace",
  });
  await runtime.unlockUser({ userId: "u1", connectCode: "code" });
  assert.deepEqual(
    calls.map((item) => item.operation),
    ["unlock", "migrate"],
  );
  assert.equal(calls[1].payload.connectors[0].sealedParameters.parameters.token, "plain-secret");
});

test("runtime records named health failures as connector errorCode", async () => {
  const runtime = new ConnectorRuntime({
    repository: repository(),
    secretStore: secretStore(),
    workspaceRoot: "/workspace",
  });
  runtime.register({
    definition: createConnectorInstanceDefinition({
      instanceType: "test.down",
      type: "terminal",
      subType: "down",
      fields: [],
      operations: [executeOperation()],
    }),
    accessCancellation: CONNECTOR_ACCESS_CANCELLATION.NOT_CANCELLABLE,
    create: async () => ({}),
    health: async () => ({ ok: false, code: "connector_connect_failed", error: "refused" }),
    access: async () => ({ ok: true, output: {} }),
    dispose: async () => {},
  });
  const record = await runtime.createConnector({
    userId: "u1",
    name: "down",
    instanceType: "test.down",
    parameters: {},
  });
  const connection = await runtime.connect({ userId: "u1", connectorId: record.connectorId });
  assert.equal(connection.connected, false);
  assert.equal(connection.connector.status, "error");
  assert.equal(connection.connector.errorCode, "connector_connect_failed");
  assert.equal(connection.connector.statusMessage, "refused");
});
