/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import express from "express";
import { generateKeyPairSync } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ConnectorRuntime } from "../../../connector-runtime/src/index.js";
import { RDP_DEFINITION, SSH_DEFINITION } from "../../../connector-instances/src/definitions.js";
import { CONNECTOR_ACCESS_CANCELLATION } from "@noobot/connector-protocol";
import { ConnectorSecretVault } from "../../security/connector-secret-vault.js";
import { SUPER_ADMIN_ROLE } from "#agent/utils";
import { registerConnectorRoutes } from "../../routes/connectors-routes.js";
import { createAuthService, USER_SCOPE_POLICY } from "../../services/auth-service.js";
import { createServiceBotAccess } from "../../services/service-bot-access.js";
import { withTestServer } from "./session-routes.helpers.js";

function createHarness({ auth = { userId: "alice", role: "user" }, runtimeOverride } = {}) {
  const catalog = [
    {
      instanceType: "builtin.database.postgres",
      type: "database",
      subType: "postgres",
      fields: [],
      operations: [
        {
          name: "execute",
          description: "Execute SQL.",
          inputSchema: { type: "object", properties: {} },
        },
      ],
    },
  ];
  const records = [
    {
      connectorId: "con_db",
      ownerUserId: "alice",
      name: "production",
      instanceType: "builtin.database.postgres",
      type: "database",
      subType: "postgres",
      operations: [
        {
          name: "execute",
          description: "Execute SQL.",
          inputSchema: { type: "object", properties: {} },
        },
      ],
      createdAt: "2026-08-20T00:00:00.000Z",
      updatedAt: "2026-08-20T00:00:00.000Z",
    },
    {
      connectorId: "con_mail",
      ownerUserId: "alice",
      name: "mail",
      instanceType: "builtin.email.smtp_imap",
      type: "email",
      subType: "smtp_imap",
      operations: [
        {
          name: "read",
          description: "Read mail.",
          inputSchema: { type: "object", properties: {} },
        },
      ],
      createdAt: "2026-08-20T00:00:00.000Z",
      updatedAt: "2026-08-20T00:00:00.000Z",
    },
  ];
  const runtime = new Map([["con_db", { connectorId: "con_db", status: "connected" }]]);
  const selections = new Map([
    ["root-a", ["con_db"]],
    ["root-b", ["con_db", "con_mail"]],
  ]);
  const lifecycleCalls = [];
  const connectorRuntime = {
    listRegisteredInstances: () => catalog,
    listUserConnectors: async (userId) =>
      records
        .filter((item) => item.ownerUserId === userId)
        .map(({ ownerUserId: _ownerUserId, ...item }) => ({
          ...item,
          status: runtime.has(item.connectorId) ? "connected" : "disconnected",
        })),
    deleteConnector: async ({ userId, connectorId }) => {
      const index = records.findIndex(
        (item) => item.ownerUserId === userId && item.connectorId === connectorId,
      );
      if (index < 0) return false;
      records.splice(index, 1);
      return true;
    },
    disconnect: async ({ connectorId }) => runtime.delete(connectorId),
    createConnector: async ({ userId, name, instanceType, parameters }) => {
      lifecycleCalls.push({ operation: "create", userId, name, instanceType, parameters });
      return { connectorId: "con_created", ownerUserId: userId, name, instanceType, parameters };
    },
    connect: async ({ userId, connectorId }) => {
      lifecycleCalls.push({ operation: "connect", userId, connectorId });
      return {
        connected: true,
        connector: { connectorId, name: "created", status: "connected" },
      };
    },
  };
  const bot = {
    session: {
      listSessionIds: async () => ["root-a", "child-a", "root-b"],
      getRootSessionId: async ({ sessionId }) => (sessionId === "child-a" ? "root-a" : sessionId),
      getRootSessionSelectedConnectorIds: async ({ sessionId }) => selections.get(sessionId) || [],
      setRootSessionSelectedConnectorIds: async ({ sessionId, selectedConnectorIds }) => {
        selections.set(sessionId, selectedConnectorIds);
        return selectedConnectorIds;
      },
    },
  };
  let currentBot = bot;
  const access = createServiceBotAccess({ getBot: () => currentBot });
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.auth = auth;
    next();
  });
  const { createUserScopeParam } = createAuthService({ translateText: (key) => key });
  const administrableUserScopeParam = createUserScopeParam(USER_SCOPE_POLICY.ADMINISTRABLE);

  app.param("userId", administrableUserScopeParam);
  registerConnectorRoutes(app, {
    bot: access,
    runBotOperation: access.runOperation,
    connectorRuntime: runtimeOverride || connectorRuntime,
    translateText: (key) => key,
    ownerOnlyUserScopeParam: createUserScopeParam(USER_SCOPE_POLICY.OWNER_ONLY),
  });
  const replaceBot = (nextBot) =>
    access.withRetirement(() => {
      currentBot = nextBot;
    });
  return {
    app,
    records,
    runtime,
    selections,
    catalog,
    lifecycleCalls,
    bot,
    connectorRuntime,
    replaceBot,
  };
}

test("connector catalog exposes only runtime-registered instance definitions", async () => {
  const { app, catalog } = createHarness();
  await withTestServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/internal/connectors/catalog`);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).catalog, catalog);
  });
});

test("connector routes reject another user with the unified user scope error", async () => {
  const { app } = createHarness();
  await withTestServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/internal/connectors/bob`);
    const payload = await response.json();
    assert.equal(response.status, 403);
    assert.equal(payload.error, "auth.forbiddenUserScope");
  });
});

test("connector routes are OWNER_ONLY: super admin cannot access another user's connectors", async () => {
  const { app } = createHarness({ auth: { userId: "admin", role: SUPER_ADMIN_ROLE } });
  await withTestServer(app, async (baseUrl) => {
    for (const path of ["/alice", "/alice/sessions/root-a", "/alice/con_db/connect"]) {
      const method = path.endsWith("/connect") ? "POST" : "GET";
      const response = await fetch(`${baseUrl}/internal/connectors${path}`, { method });
      assert.equal(response.status, 403, path);
      assert.equal((await response.json()).error, "auth.forbiddenUserScope");
    }
    const catalog = await fetch(`${baseUrl}/internal/connectors/catalog`);
    assert.equal(catalog.status, 200);
  });
});

test("connector routes require the owner-only guard", () => {
  assert.throws(
    () => registerConnectorRoutes(express(), { bot: {}, connectorRuntime: {} }),
    /ownerOnlyUserScopeParam/,
  );
});

test("connector routes require a retained Bot operation", () => {
  assert.throws(
    () => registerConnectorRoutes(express(), { ownerOnlyUserScopeParam() {} }),
    /runBotOperation/,
  );
});

test("connector selection cleanup retains the original Bot while replacement drains", async () => {
  const { app, bot, replaceBot, selections } = createHarness();
  const entered = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const list = bot.session.listSessionIds;
  bot.session.listSessionIds = async () => {
    entered.resolve();
    await resume.promise;
    return list();
  };

  await withTestServer(app, async (baseUrl) => {
    const url = `${baseUrl}/internal/connectors/alice`;
    const pending = fetch(`${url}/con_db`, { method: "DELETE" });
    await entered.promise;
    const replacement = replaceBot({
      session: { getRootSessionSelectedConnectorIds: async () => ["con_mail"] },
    });
    try {
      const rejected = await fetch(`${url}/sessions/root-a`);
      assert.equal(rejected.status, 503);
      assert.equal((await rejected.json()).errorCode, "RUNTIME_CLOSED");
    } finally {
      resume.resolve();
      await replacement;
    }
    const completed = await pending;
    assert.equal(completed.status, 200);
    assert.equal((await completed.json()).updatedSessionCount, 2);
    assert.deepEqual(selections.get("root-a"), []);
    assert.deepEqual(selections.get("root-b"), ["con_mail"]);

    const next = await fetch(`${url}/sessions/root-a`);
    assert.equal(next.status, 200);
    assert.deepEqual((await next.json()).selectedConnectorIds, ["con_mail"]);
  });
});

test("connector routes expose public metadata without credentials", async () => {
  const { app } = createHarness();
  await withTestServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/internal/connectors/alice`);
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.equal(payload.connectors.length, 2);
    assert.equal(payload.connectors[0].status, "connected");
    assert.equal(JSON.stringify(payload).includes("secret"), false);
    assert.equal("parameters" in payload.connectors[0], false);
  });
});

test("creating a connector immediately runs its runtime connection lifecycle", async () => {
  const { app, lifecycleCalls } = createHarness();
  await withTestServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/internal/connectors/alice`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "created",
        instanceType: "builtin.database.postgres",
        parameters: { host: "database.internal" },
      }),
    });
    const payload = await response.json();
    assert.equal(response.status, 201);
    assert.equal(payload.connection.connected, true);
    assert.deepEqual(
      lifecycleCalls.map((item) => item.operation),
      ["create", "connect"],
    );
    assert.equal(lifecycleCalls[1].connectorId, "con_created");
  });
});

test("SSH creation preserves encrypted multiline credentials and exposes only public metadata", async (t) => {
  const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "noobot-ssh-create-"));
  t.after(() => rm(workspaceRoot, { recursive: true, force: true }));
  const secretStore = new ConnectorSecretVault({ workspaceRoot });
  await secretStore.unlockUser({ userId: "alice", connectCode: "test-connect-code" });
  let stored;
  let received;
  const runtime = new ConnectorRuntime({
    workspaceRoot,
    secretStore,
    repository: {
      create: async (input) => (stored = { ...input, ownerUserId: input.userId }),
      get: async () => stored,
      list: async () => (stored ? [stored] : []),
    },
  });
  runtime.register({
    definition: SSH_DEFINITION,
    accessCancellation: CONNECTOR_ACCESS_CANCELLATION.NOT_CANCELLABLE,
    create: async ({ connector }) => {
      received = connector.parameters;
      return {};
    },
    health: async () => ({ ok: true }),
    access: async () => ({ ok: true, output: {} }),
    dispose: async () => {},
  });
  const passphrase = " key passphrase ";
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { type: "pkcs1", format: "pem", cipher: "aes-256-cbc", passphrase },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  const parameters = { host: "localhost", port: 22, username: "test-user", privateKey, passphrase };
  const { app } = createHarness({ runtimeOverride: runtime });
  await withTestServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/internal/connectors/alice`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "SSH key",
        instanceType: SSH_DEFINITION.instanceType,
        parameters,
      }),
    });
    assert.equal(response.status, 201);
    const payload = await response.json();
    assert.equal(payload.connection.connected, true);
    assert.equal(received.privateKey, privateKey);
    assert.equal(received.passphrase, passphrase);
    assert.equal("parameters" in stored, false);
    for (const value of [privateKey, passphrase]) {
      assert.ok(!JSON.stringify(stored).includes(value));
      assert.ok(!JSON.stringify(payload).includes(value));
    }
    secretStore.lockUser("alice");
    await secretStore.unlockUser({ userId: "alice", connectCode: "test-connect-code" });
    const recovered = secretStore.unseal({
      userId: "alice",
      connectorId: stored.connectorId,
      instanceType: SSH_DEFINITION.instanceType,
      sealedParameters: stored.sealedParameters,
    });
    assert.equal(recovered.privateKey, privateKey);
    assert.equal(recovered.passphrase, passphrase);
    const list = await (await fetch(`${baseUrl}/internal/connectors/alice`)).json();
    assert.equal("parameters" in list.connectors[0], false);
    assert.ok(!JSON.stringify(list).includes(passphrase));
    await runtime.disconnect({ userId: "alice", connectorId: stored.connectorId });
  });
});

test("RDP confirmation binds the pending certificate to the connector and restores access", async (t) => {
  const workspaceRoot = await mkdtemp(path.join(os.tmpdir(), "noobot-rdp-confirm-"));
  t.after(() => rm(workspaceRoot, { recursive: true, force: true }));
  const secretStore = new ConnectorSecretVault({ workspaceRoot });
  await secretStore.unlockUser({ userId: "alice", connectCode: "test-connect-code" });
  let stored;
  const runtime = new ConnectorRuntime({
    workspaceRoot,
    secretStore,
    repository: {
      create: async (input) => (stored = { ...input, ownerUserId: input.userId }),
      get: async () => stored,
      update: async (input) => (stored = { ...stored, ...input }),
      list: async () => [stored],
    },
  });
  let starts = 0;
  const ssh = {
    kind: "ssh",
    host: "localhost",
    port: 22,
    fingerprint: "SHA256:" + "A".repeat(43),
    expires: "2030-01-01",
  };
  const certificate = {
    kind: "tls",
    host: "localhost",
    port: 3389,
    serverName: "desktop.test",
    fingerprint: "AB".repeat(32),
    expires: "Jan 01 00:00:00 2030 GMT",
  };
  runtime.register({
    definition: RDP_DEFINITION,
    accessCancellation: CONNECTOR_ACCESS_CANCELLATION.NOT_CANCELLABLE,
    certificateChallenge: async () => certificate,
    connectedTrustChallenge: async (parameters) => (parameters.sftpHostKeySha256 ? null : ssh),
    confirmCertificate: (parameters, pending) =>
      pending.kind === "ssh"
        ? { ...parameters, sftpHostKeySha256: pending.fingerprint }
        : {
            ...parameters,
            serverName: pending.serverName,
            certificateFingerprint256: pending.fingerprint,
          },
    create: async ({ connector: { parameters } }) => {
      if (!parameters.certificateFingerprint256) throw new Error("self-signed certificate");
      assert.equal(parameters.certificateFingerprint256, certificate.fingerprint);
      assert.equal(parameters.serverName, certificate.serverName);
      assert.equal(parameters.password, "test-password");
      starts++;
      return {};
    },
    health: async () => ({ ok: true }),
    access: async () => ({ ok: true, output: { revision: 1 } }),
    dispose: async () => {},
  });
  const { app } = createHarness({ runtimeOverride: runtime });
  await withTestServer(app, async (baseUrl) => {
    const post = (suffix, body) =>
      fetch(`${baseUrl}/internal/connectors/alice${suffix}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    const { connection } = await (
      await post("", {
        name: "Desktop",
        instanceType: RDP_DEFINITION.instanceType,
        parameters: { host: certificate.host, username: "test", password: "test-password" },
      })
    ).json();
    assert.deepEqual(connection.certificate, certificate);
    assert.equal(connection.connector.statusMessage, "self-signed certificate");
    const { connectorId } = connection.connector;
    const path = `/${connectorId}/connect`;
    assert.equal(
      (await post(path, { trust: { ...certificate, fingerprint: "wrong" } })).status,
      400,
    );
    const retry = await (await post(path, { trust: connection.certificate })).json();
    assert.equal(retry.connection.connected, true);
    assert.equal(retry.connection.connector.statusMessage, "");
    assert.deepEqual(retry.connection.certificate, ssh);
    const recheck = await (await post(path, { trust: "retry" })).json();
    assert.deepEqual(recheck.connection.certificate, ssh);
    assert.equal(starts, 1);
    assert.equal((await post(path, { trust: { ...ssh, port: 23 } })).status, 400);
    const confirmed = await (await post(path, { trust: ssh })).json();
    assert.equal(confirmed.connection.connected, true);
    assert.equal(confirmed.connection.certificate, undefined);
    assert.equal(starts, 1);
    assert.equal((await post(path, { trust: ssh })).status, 400);
    const next = await (await post(path, {})).json();
    assert.equal(next.connection.connected, true);
    assert.equal(next.connection.certificate, undefined);
    assert.equal(starts, 2);
    assert.equal(JSON.stringify([stored, retry]).includes("test-password"), false);
    const target = { userId: "alice", connectorId };
    const status = await runtime.access({
      userId: target.userId,
      request: { connectorId, operation: "status", input: {} },
    });
    assert.equal(status.output.revision, 1);
    await runtime.disconnect(target);
  });
});

test("only an explicit empty selection clears the saved connectors", async () => {
  const { app, selections } = createHarness();
  await withTestServer(app, async (baseUrl) => {
    const save = (selectedConnectorIds) =>
      fetch(`${baseUrl}/internal/connectors/alice/sessions/root-a/selection`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ selectedConnectorIds }),
      });
    for (const invalid of [undefined, null, "con_db", [" "], [42]]) {
      assert.equal((await save(invalid)).status, 400);
      assert.deepEqual(selections.get("root-a"), ["con_db"]);
    }
    assert.equal((await save([])).status, 200);
    assert.deepEqual(selections.get("root-a"), []);
  });
});

test("session selection accepts only owned connectors with active user connections", async () => {
  const { app, selections } = createHarness();
  await withTestServer(app, async (baseUrl) => {
    const disconnectedResponse = await fetch(
      `${baseUrl}/internal/connectors/alice/sessions/root-a/selection`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ selectedConnectorIds: ["con_mail"] }),
      },
    );
    assert.equal(disconnectedResponse.status, 409);
    assert.equal((await disconnectedResponse.json()).errorCode, "connector_not_connected");

    const unknownResponse = await fetch(
      `${baseUrl}/internal/connectors/alice/sessions/root-a/selection`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ selectedConnectorIds: ["con_other_user"] }),
      },
    );
    assert.equal(unknownResponse.status, 400);
    assert.equal((await unknownResponse.json()).errorCode, "CONNECTOR_SELECTION_NOT_OWNED");
    assert.deepEqual(selections.get("root-a"), ["con_db"]);
  });
});

test("connector selection leaves internal runtime failures as 500 without changing selection", async () => {
  const { app, connectorRuntime, selections } = createHarness();
  connectorRuntime.listUserConnectors = async () => {
    throw new TypeError("connector storage failed");
  };
  await withTestServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/internal/connectors/alice/sessions/root-a/selection`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ selectedConnectorIds: ["con_db"] }),
    });
    assert.equal(response.status, 500);
    assert.deepEqual(selections.get("root-a"), ["con_db"]);
  });
});

test("disconnect removes the connector from every root session selection", async () => {
  const { app, runtime, selections } = createHarness();
  await withTestServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/internal/connectors/alice/con_db/disconnect`, {
      method: "POST",
    });
    const payload = await response.json();
    assert.equal(response.status, 200);
    assert.equal(payload.updatedSessionCount, 2);
    assert.equal(runtime.has("con_db"), false);
    assert.deepEqual(selections.get("root-a"), []);
    assert.deepEqual(selections.get("root-b"), ["con_mail"]);
  });
});

test("delete returns the authoritative connector list after removing session selections", async () => {
  const { app, records, selections } = createHarness();
  await withTestServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/internal/connectors/alice/con_db`, {
      method: "DELETE",
    });
    const payload = await response.json();

    assert.equal(response.status, 200);
    assert.equal(payload.userId, "alice");
    assert.equal(payload.connectorId, "con_db");
    assert.equal(payload.deleted, true);
    assert.equal(payload.updatedSessionCount, 2);
    assert.deepEqual(
      payload.connectors.map((connector) => connector.connectorId),
      ["con_mail"],
    );
    assert.deepEqual(
      records.map((record) => record.connectorId),
      ["con_mail"],
    );
    assert.deepEqual(selections.get("root-a"), []);
    assert.deepEqual(selections.get("root-b"), ["con_mail"]);
  });
});

test("delete is idempotent and returns the authoritative list when the connector is absent", async () => {
  const { app, records } = createHarness();
  await withTestServer(app, async (baseUrl) => {
    const firstResponse = await fetch(`${baseUrl}/internal/connectors/alice/con_db`, {
      method: "DELETE",
    });
    assert.equal(firstResponse.status, 200);
    assert.equal((await firstResponse.json()).deleted, true);

    const repeatedResponse = await fetch(`${baseUrl}/internal/connectors/alice/con_db`, {
      method: "DELETE",
    });
    const repeatedPayload = await repeatedResponse.json();
    assert.equal(repeatedResponse.status, 200);
    assert.equal(repeatedPayload.deleted, false);
    assert.deepEqual(
      repeatedPayload.connectors.map((connector) => connector.connectorId),
      ["con_mail"],
    );
    assert.deepEqual(
      records.map((record) => record.connectorId),
      ["con_mail"],
    );
  });
});

test("delete preserves the connector when Session reference cleanup fails", async () => {
  const { app, records, bot } = createHarness();
  bot.session.getRootSessionSelectedConnectorIds = async () => {
    throw new Error("session_selection_cleanup_failed");
  };

  await withTestServer(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/internal/connectors/alice/con_db`, {
      method: "DELETE",
    });
    const payload = await response.json();
    assert.equal(response.status, 500);
    assert.equal(payload.error, "session_selection_cleanup_failed");
    assert.deepEqual(
      records.map((record) => record.connectorId),
      ["con_db", "con_mail"],
    );
  });
});
