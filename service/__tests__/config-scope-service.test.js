/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { buildConfigParamCatalog } from "@noobot/agent-config-protocol";
import { createConfigScopeService } from "../services/config-scope-service.js";
import { createConfigWriteQueue } from "../services/config-write-queue.js";
import { createServiceBotAccess } from "../services/service-bot-access.js";

function createService({ existingPayload = { values: {}, descriptions: {} } } = {}) {
  const writes = [];
  const service = createConfigScopeService({
    runBotOperation: (operation) => operation(),
    runConfigWrite: createConfigWriteQueue(),
    readSystemConfigParams: () => ({ payload: existingPayload, revision: "before" }),
    readUserConfigParams: async () => existingPayload,
    saveSystemConfigParams: async (update) => {
      writes.push(update);
      return { payload: { values: update.values }, revision: "after" };
    },
    writeUserConfigParams: async ({ input }) => {
      writes.push(input);
      existingPayload = input;
      return input;
    },
    collectConfigTemplateKeys: async () => ["API_KEY"],
    collectUserConfigTemplateKeys: async () => ["API_KEY"],
    buildConfigParamCatalog,
    translateText: (key) => key,
  });
  return { service, writes };
}

for (const mode of ["replacement", "shutdown"]) {
  test(`user parameter publication finishes before runtime ${mode}`, async () => {
    const owner = {};
    let current = owner;
    const access = createServiceBotAccess({ getBot: () => current });
    const started = Promise.withResolvers();
    const commit = Promise.withResolvers();
    const events = [];
    const service = createConfigScopeService({
      runConfigWrite: createConfigWriteQueue(),
      runBotOperation: access.runOperation,
      readUserConfigParams() {
        assert.equal(access.getRetainedBot(), owner);
        return { values: {}, descriptions: {} };
      },
      async writeUserConfigParams({ input }) {
        started.resolve();
        await commit.promise;
        assert.equal(access.getRetainedBot(), owner);
        events.push("published");
        return input;
      },
    });
    const saving = service.writeScopedConfigParams({
      req: { auth: { userId: "admin" } },
      values: { CUSTOM_KEY: "new" },
    });
    await Promise.race([started.promise, saving]);
    const retiring = access.withRetirement(
      () => {
        events.push("retired");
        current = mode === "shutdown" ? null : {};
      },
      mode === "replacement" ? { idleSignal: new AbortController().signal } : {},
    );
    commit.resolve();
    await Promise.all([saving, retiring]);
    assert.deepEqual(events, ["published", "retired"]);
  });
}

test("concurrent user updates preserve the other committed field", async () => {
  const { service, writes } = createService();
  const req = { auth: { userId: "admin" } };
  const values = { API_KEY: "value" };
  const descriptions = { API_KEY: "label" };
  await Promise.all([
    service.writeScopedConfigParams({ req, values }),
    service.writeScopedConfigParams({ req, descriptions }),
  ]);
  assert.deepEqual(writes[1], { values, descriptions });
});

test("config scope persists valid user-defined params outside the current template", async () => {
  const { service, writes } = createService();
  const result = await service.writeScopedConfigParams({
    req: { query: { scope: "system" } },
    values: { UNUSED_KEY: "value" },
    revision: "before",
  });
  assert.deepEqual(result.payload.values, { UNUSED_KEY: "value" });
  assert.equal(result.revision, "after");
  assert.deepEqual(writes, [
    { values: { UNUSED_KEY: "value" }, descriptions: undefined, revision: "before" },
  ]);
});

test("config scope persists params from the authoritative template catalog", async () => {
  const { service, writes } = createService();
  const result = await service.writeScopedConfigParams({
    req: { auth: { userId: "admin" }, query: { scope: "user" } },
    values: { API_KEY: "value" },
  });
  assert.deepEqual(result.payload.values, { API_KEY: "value" });
  assert.deepEqual(writes, [{ values: { API_KEY: "value" }, descriptions: { API_KEY: "" } }]);
});

test("config scope rejects an unauthenticated user scope as a caller error", async () => {
  const { service } = createService();
  await assert.rejects(
    service.readScopedConfigParams({ req: { query: { scope: "user" } } }),
    (error) => error.message === "auth.missingUserAuth" && error.statusCode === 400,
  );
});

test("config scope marks invalid caller params as a caller error without writing", async () => {
  const { service, writes } = createService();
  await assert.rejects(
    service.writeScopedConfigParams({
      req: { auth: { userId: "admin" }, query: { scope: "user" } },
      values: { "bad key!": "value" },
    }),
    (error) => /invalid config param key/.test(error.message) && error.statusCode === 400,
  );
  assert.deepEqual(writes, []);
});

test("config scope rejects explicitly invalid user fields and entries", async () => {
  {
    for (const field of ["values", "descriptions"]) {
      const existingPayload = { values: { API_KEY: "kept" }, descriptions: { API_KEY: "label" } };
      const { service, writes } = createService({ existingPayload });
      const req = { query: { scope: "user" }, auth: { userId: "admin" } };
      for (const value of [false, null, 0, "", [], { API_KEY: {} }, { API_KEY: null }]) {
        await assert.rejects(service.writeScopedConfigParams({ req, [field]: value }), {
          code: "INVALID_CONFIG_PARAM_DOCUMENT",
          statusCode: 400,
        });
        assert.deepEqual(writes, []);
        assert.equal(existingPayload.values.API_KEY, "kept");
      }
      await service.writeScopedConfigParams({ req, [field]: { API_KEY: "corrected" } });
      assert.equal(writes.length, 1);
      assert.equal(writes[0][field].API_KEY, "corrected");
      const untouched = field === "values" ? "descriptions" : "values";
      assert.deepEqual(writes[0][untouched], existingPayload[untouched]);
    }
  }
});
