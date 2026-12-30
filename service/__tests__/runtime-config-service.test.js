/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { emptyPreferences } from "@noobot/shared/chat-preferences";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { json } from "node:stream/consumers";
import { setTimeout as delay } from "node:timers/promises";
import {
  CONFIG_PARAMS_API,
  SYSTEM_CONFIG_PARAMS_ACTIVATION as ACTIVATION,
  SYSTEM_CONFIG_PARAMS_ACTIVATION_API,
  SYSTEM_CONFIG_PARAMS_REVISION_CONFLICT,
} from "@noobot/agent-config-protocol";
import { registerAuthRoutes } from "../routes/auth-routes.js";
import { createAuthService } from "../services/auth-service.js";
import { registerConfigAndTemplateRoutes } from "../routes/config-template-routes.js";
import { createRuntimeConfigFixture as fixture } from "./runtime-config-fixture.js";
import { createConfigScopeService } from "../services/config-scope-service.js";
import { createConfigWriteQueue } from "../services/config-write-queue.js";
import { createGlobalConfigDocumentService } from "../services/global-config-document-service.js";
import { createServiceGlobalConfigSource } from "../services/global-config-source.js";
import { createGlobalConfigBuilder } from "../../agent/src/config/core/global-config-builder.js";
import { express, registerSessionRoutes, withTestServer } from "./routes/session-routes.helpers.js";
import { createPartitionSessionServices, createSessionFacade } from "noobot-agent/session";
import { AttachmentService } from "noobot-agent/attach";
import { SESSION_CALLER } from "@noobot/shared/session-caller";
import { initializeUserWorkspace } from "../../agent/__tests__/helpers/user-workspace.js";
import {
  createTestPartitionStorageBudget,
  journalTestLimits,
} from "../../agent/__tests__/helpers/partition-journal-cases.js";
import { TEST_SCOPED_SESSION_ROOTS } from "../../agent/__tests__/helpers/scoped-session-roots.js";
import { partitionRepositoryPerformanceFixture } from "../../agent/__tests__/helpers/partition-repository-performance-fixture.js";
import { repositoryMessage } from "../../agent/__tests__/helpers/session-repository-message.js";
import {
  getSessionDetailStartApi,
  getSessionMessageContentPageApi,
} from "../../client/noobot-chat/src/infrastructure/api/chat/chatApi.js";

test("initial config publishes without retiring a nonexistent runtime", async (t) => {
  const { service, state, candidates } = await fixture(t);
  const result = await service.rebuildRuntimeConfig();
  assert.equal(state.bot, result.bot);
  assert.equal(state.raw, result.globalConfigRaw);
  assert.equal(state.resolved, result.globalConfig);
  assert.equal(candidates[0].closes, 0);
});

test("replacement waits for old runtime release and serializes concurrent rebuilds", async (t) => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const old = {
    async close() {
      entered.resolve();
      await release.promise;
    },
  };
  const f = await fixture(t, old);
  const first = f.service.rebuildRuntimeConfig();
  const second = f.service.rebuildRuntimeConfig();
  await entered.promise;
  assert.equal(f.state.bot, old);
  assert.equal(f.state.raw, null);
  assert.equal(f.builds, 1);
  release.resolve();
  const [one, two] = await Promise.all([first, second]);
  assert.equal(one.bot, f.candidates[0]);
  assert.equal(two.bot, f.candidates[1]);
  assert.equal(f.candidates[0].closes, 1);
  assert.equal(f.state.bot, two.bot);
  assert.equal(f.state.raw.revision, 2);
});

test("shutdown serializes behind an admitted rebuild and prevents a later replacement", async (t) => {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const f = await fixture(t, {
    async close() {
      entered.resolve();
      await release.promise;
    },
  });
  const rebuilding = f.service.rebuildRuntimeConfig();
  await entered.promise;
  const closing = f.service.closeRuntime();
  try {
    await assert.rejects(f.service.rebuildRuntimeConfig(), /service is closing/);
  } finally {
    release.resolve();
    await closing;
  }
  assert.equal((await rebuilding).bot.closes, 1);
  assert.equal(f.state.bot, null);
  assert.equal(f.builds, 1);
});

test("failed retirement keeps configuration unpublished, cleans the candidate and allows retry", async (t) => {
  const failure = new Error("old snapshot release failed");
  let attempts = 0;
  const old = {
    async close() {
      if (++attempts === 1) throw failure;
    },
  };
  const f = await fixture(t, old);
  await assert.rejects(f.service.rebuildRuntimeConfig(), (cause) => cause === failure);
  assert.equal(f.state.bot, old);
  assert.equal(f.state.raw, null);
  assert.equal(f.state.resolved, null);
  assert.equal(f.candidates[0].closes, 1);
  await assert.rejects(
    f.access.runOperation(() => f.access.session),
    { code: "RUNTIME_CLOSED" },
  );
  assert.throws(() => f.access.getWorkspacePath("user"), { code: "RUNTIME_CLOSED" });
  const result = await f.service.rebuildRuntimeConfig();
  assert.equal(attempts, 2);
  assert.equal(f.state.bot, result.bot);
  assert.equal(f.candidates[1].closes, 0);
  assert.equal(await f.access.runOperation(() => f.access.session), result.bot.session);
});

test("a build failure does not close the current runtime or poison queued rebuilds", async (t) => {
  let closes = 0;
  const old = {
    async close() {
      closes += 1;
    },
  };
  const f = await fixture(t, old);
  const failure = new Error("invalid config");
  f.failBuild(failure);
  await assert.rejects(f.service.rebuildRuntimeConfig(), (cause) => cause === failure);
  assert.equal(closes, 0);
  assert.equal(f.state.bot, old);
  f.failBuild(null);
  await f.service.rebuildRuntimeConfig();
  assert.equal(closes, 1);
});

test("registered HTTP routes use the current runtime after each rebuild", async (t) => {
  const f = await fixture(t);
  await f.service.rebuildRuntimeConfig();
  const app = express();
  registerSessionRoutes(app, {
    bot: f.access,
    runBotOperation: f.access.runOperation,
    translateText: (key) => key,
  });
  await withTestServer(app, async (baseUrl) => {
    for (const revision of [1, 2, 3]) {
      const response = await new Promise((resolve, reject) => {
        get(`${baseUrl}/internal/sessions/user`, resolve).once("error", reject);
      });
      assert.equal(response.statusCode, 200);
      assert.equal((await json(response)).revision, revision);
      if (revision < 3) await f.service.rebuildRuntimeConfig();
    }
  });
  assert.deepEqual(
    f.candidates.map((candidate) => candidate.closes),
    [1, 1, 0],
  );
});

function activationApp(f) {
  const app = express();
  const translateText = (key) => key;
  const auth = createAuthService({ translateText });
  const apiKey = auth.issueApiKey({ userId: "admin", role: "super_admin" });
  const otherApiKey = auth.issueApiKey({ userId: "second-admin", role: "super_admin" });
  const scoped = createConfigScopeService({
    runBotOperation: f.access.runOperation,
    runConfigWrite: createConfigWriteQueue(),
    ...f.params,
    readSystemConfigParams: f.service.readSystemConfigParams,
    saveSystemConfigParams: f.service.saveSystemConfigParams,
    translateText,
  });
  app.use(express.json());
  registerAuthRoutes(app, {
    ...auth,
    userPreferences: { load: emptyPreferences },
    translateText,
    runBotOperation: f.access.runOperation,
    workspaceService: { ensureUserWorkspace: async () => {} },
    loadUserConfigForUser: f.access.loadUserConfig,
    globalConfigProvider: () => f.state.resolved,
    connectorRuntime: { unlockUser: async () => {} },
  });
  app.use(auth.requireApiKey);
  registerConfigAndTemplateRoutes(app, {
    ...f.params,
    ...scoped,
    ...auth,
    translateText,
    readSystemConfigParamsActivation: f.service.readSystemConfigParamsActivation,
  });
  registerSessionRoutes(app, {
    bot: f.access,
    runBotOperation: f.access.runOperation,
    translateText,
  });
  return { app, apiKey, otherApiKey };
}

async function waitUntil(predicate, signal) {
  while (!(await predicate())) await delay(10, undefined, { signal });
}

test(
  "long task allows HTTP saves, reconnect and session reads; only the latest save activates",
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t);
    await f.params.writeWorkspaceConfigParams({ values: { MODEL: "old" } });
    const { bot: old } = await f.service.rebuildRuntimeConfig();
    const release = Promise.withResolvers();
    const task = f.access.runOperation(() => release.promise);
    t.after(() => f.service.closeRuntime());
    try {
      const { app, apiKey, otherApiKey } = activationApp(f);
      await withTestServer(app, async (baseUrl) => {
        async function request(path, method = "GET", body, key = apiKey, expectedStatus = 200) {
          const response = await fetch(`${baseUrl}${path}`, {
            method,
            headers: { "Content-Type": "application/json", "x-api-key": key },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(2000),
          });
          const payload = await response.json();
          assert.equal(response.status, expectedStatus, JSON.stringify(payload));
          return payload;
        }
        const status = async () => (await request(SYSTEM_CONFIG_PARAMS_ACTIVATION_API)).activation;
        const reconnect = async (model) => {
          const connected = await request("/internal/connect", "POST", {
            userId: "admin",
            connectCode: "test-code",
          });
          assert.deepEqual(
            Object.fromEntries(connected.enabledModels.map(({ alias, model }) => [alias, model])),
            { system: model, current: model },
          );
        };
        const path = `${CONFIG_PARAMS_API}?scope=system`;
        const initial = await request(path, "GET", undefined, otherApiKey);
        const save = (model, revision, key, expectedStatus) =>
          request(path, "PUT", { values: { MODEL: model }, revision }, key, expectedStatus);
        let revision = initial.revision;
        const activeRevision = initial.revision;
        for (const [model, key] of [
          ["superseded", apiKey],
          ["latest", otherApiKey],
        ]) {
          const saved = await save(model, revision, key);
          assert.equal(saved.values.MODEL, model);
          assert.notEqual(saved.revision, revision);
          revision = saved.revision;
          assert.deepEqual(await status(), {
            revision,
            state: ACTIVATION.PENDING,
            activeRevision,
            modelRevision: activeRevision,
          });
          if (model === "superseded") {
            const conflict = await save("stale-overwrite", initial.revision, otherApiKey, 409);
            assert.equal(conflict.errorCode, SYSTEM_CONFIG_PARAMS_REVISION_CONFLICT);
            const current = await request(path, "GET", undefined, otherApiKey);
            assert.equal(current.revision, revision);
            assert.equal(current.values.MODEL, model);
          }
          await waitUntil(
            () => f.candidates.some((bot) => bot.systemConfigParams.MODEL === model),
            t.signal,
          );
          await reconnect("old");
          assert.equal((await request("/internal/sessions/admin")).revision, old.config.revision);
        }
        assert.equal(JSON.parse(await readFile(f.paramsFile, "utf8")).values.MODEL, "latest");
        assert.equal(old.closes, 0);
        assert.deepEqual(f.publications, [old]);
        release.resolve();
        await task;
        await waitUntil(async () => (await status()).state === ACTIVATION.APPLIED, t.signal);
        assert.deepEqual(await status(), {
          revision,
          state: ACTIVATION.APPLIED,
          activeRevision: revision,
          modelRevision: revision,
        });
        assert.deepEqual(
          f.publications.map((bot) => bot.systemConfigParams.MODEL),
          ["old", "latest"],
        );
        assert.equal(old.closes, 1);
        assert.equal(
          f.candidates.find((bot) => bot.systemConfigParams.MODEL === "superseded").closes,
          1,
        );
        await reconnect("latest");
        assert.equal(
          (await request("/internal/sessions/admin")).revision,
          f.state.bot.config.revision,
        );
      });
    } finally {
      release.resolve();
      await task;
    }
  },
);

test(
  "failed candidate activation is observable without retiring the old runtime and a later save recovers",
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t);
    const { bot: old } = await f.service.rebuildRuntimeConfig();
    t.after(() => f.service.closeRuntime());
    f.failCandidate(new Error("candidate construction failed"));
    const failed = await f.saveParams({ MODEL: "failed" });
    await waitUntil(
      () => f.service.readSystemConfigParamsActivation().state === ACTIVATION.FAILED,
      t.signal,
    );
    assert.equal((await f.params.readWorkspaceConfigParams()).values.MODEL, "failed");
    assert.equal(f.service.readSystemConfigParamsActivation().revision, failed.revision);
    assert.equal(old.closes, 0);
    assert.equal(await f.access.runOperation(() => f.access.session), old.session);
    f.failCandidate(null);
    await f.saveParams({ MODEL: "recovered" });
    await waitUntil(
      () => f.service.readSystemConfigParamsActivation().state === ACTIVATION.APPLIED,
      t.signal,
    );
    assert.deepEqual(f.publications, [old, f.state.bot]);
    assert.equal(f.state.bot.systemConfigParams.MODEL, "recovered");
  },
);

test(
  "authenticated save recovers failed retirement without admitting operations to the retired runtime",
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t);
    const { bot: old } = await f.service.rebuildRuntimeConfig();
    old.failure = new Error("old runtime release failed");
    t.after(async () => {
      old.failure = null;
      await f.service.closeRuntime();
    });
    const { app, apiKey } = activationApp(f);
    await withTestServer(app, async (baseUrl) => {
      const getStatus = async () => {
        const response = await fetch(`${baseUrl}${SYSTEM_CONFIG_PARAMS_ACTIVATION_API}`, {
          headers: { "x-api-key": apiKey },
        });
        assert.equal(response.status, 200);
        return (await response.json()).activation.state;
      };
      const save = async (MODEL) => {
        const response = await fetch(`${baseUrl}${CONFIG_PARAMS_API}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json", "x-api-key": apiKey },
          body: JSON.stringify({
            scope: "system",
            values: { MODEL },
            revision: f.service.readSystemConfigParams().revision,
          }),
        });
        assert.equal(response.status, 200);
        assert.equal((await response.json()).values.MODEL, MODEL);
      };
      await save("failed");
      await waitUntil(async () => (await getStatus()) === ACTIVATION.RETIREMENT_FAILED, t.signal);
      assert.deepEqual(f.publications, [old]);
      const unavailable = await fetch(`${baseUrl}/internal/sessions/admin`, {
        headers: { "x-api-key": apiKey },
      });
      assert.equal(unavailable.status, 503);
      await unavailable.json();
      old.failure = null;
      await save("recovered");
      await waitUntil(async () => (await getStatus()) === ACTIVATION.APPLIED, t.signal);
      assert.equal(old.closes, 2);
      assert.equal(f.state.bot.systemConfigParams.MODEL, "recovered");
    });
  },
);

test("concurrent writes cannot persist a system parameter and global document combination that fails startup", async (t) => {
  for (const first of ["params", "document"]) {
    await t.test(first, async (t) => {
      const root = await mkdtemp(join(tmpdir(), "config-restart-"));
      t.after(() => rm(root, { recursive: true, force: true }));
      const filePath = join(root, "global.config.json");
      const source = createServiceGlobalConfigSource({ filePath });
      const builder = createGlobalConfigBuilder({ source });
      const base = {
        partitionSessionStorage: createTestPartitionStorageBudget(),
        preferences: { language: "zh-CN" },
      };
      await writeFile(filePath, JSON.stringify(base));
      const f = await fixture(t, null, { builder });
      t.after(() => f.service.closeRuntime());
      await f.params.writeWorkspaceConfigParams({ values: { LANGUAGE: "en-US" } });
      await f.service.rebuildRuntimeConfig();
      const documentService = createGlobalConfigDocumentService({
        source,
        builder,
        runConfigWrite: f.runConfigWrite,
        readSystemConfigParams: f.service.readSystemConfigParams,
      });
      const { version } = await documentService.read();
      const save = {
        params: () => f.saveParams({ LANGUAGE: "invalid" }),
        document: () =>
          documentService.save({
            document: { ...base, preferences: { language: "${LANGUAGE}" } },
            version,
          }),
      };
      const second = first === "params" ? "document" : "params";
      const [accepted, rejected] = await Promise.allSettled([save[first](), save[second]()]);
      assert.equal(accepted.status, "fulfilled");
      assert.equal(rejected.status, "rejected");
      assert.equal(rejected.reason.statusCode, 400);
      const configParams = JSON.parse(await readFile(f.paramsFile, "utf8")).values;
      const fresh = await createGlobalConfigBuilder({ source }).build({
        configParams,
        requirePartitionStorage: true,
      });
      assert.equal(
        fresh.resolvedConfig.preferences.language,
        first === "params" ? "zh-CN" : "en-US",
      );
    });
  }
});

test(
  "shutdown waits for an admitted write but never activates it in the closing runtime",
  { timeout: 10000 },
  async (t) => {
    const enteredWrite = Promise.withResolvers();
    const releaseWrite = Promise.withResolvers();
    const f = await fixture(t, null, {
      async beforeWrite() {
        enteredWrite.resolve();
        await releaseWrite.promise;
      },
    });
    const { bot: old } = await f.service.rebuildRuntimeConfig();
    const saving = f.saveParams({ MODEL: "next-start" });
    await enteredWrite.promise;
    const closing = f.service.closeRuntime();
    try {
      await assert.rejects(f.saveParams({}), /service is closing/);
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(f.state.bot, old);
      assert.equal(old.closes, 0);
    } finally {
      releaseWrite.resolve();
      await closing;
    }
    assert.equal((await saving).payload.values.MODEL, "next-start");
    assert.equal((await f.params.readWorkspaceConfigParams()).values.MODEL, "next-start");
    assert.equal(f.service.readSystemConfigParamsActivation().state, ACTIVATION.PENDING);
    assert.deepEqual(f.publications, [old]);
    assert.deepEqual(f.candidates, [old]);
    assert.equal(f.state.bot, null);
  },
);

test("a save still validating when shutdown starts cannot write", { timeout: 10000 }, async (t) => {
  const enteredBuild = Promise.withResolvers();
  const releaseBuild = Promise.withResolvers();
  const f = await fixture(t, null, {
    async beforeBuild(values) {
      if (values.MODEL !== "too-late") return;
      enteredBuild.resolve();
      await releaseBuild.promise;
    },
  });
  await f.service.rebuildRuntimeConfig();
  const saving = assert.rejects(f.saveParams({ MODEL: "too-late" }), /service is closing/);
  await enteredBuild.promise;
  try {
    await f.service.closeRuntime();
  } finally {
    releaseBuild.resolve();
    await saving;
  }
  assert.deepEqual((await f.params.readWorkspaceConfigParams()).values, {});
  assert.equal(f.publications.length, 1);
});

test("runtime replacement waits for a real partition reader before publishing", async (t) => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), "runtime-partition-handoff-"));
  t.after(() => rm(workspaceRoot, { recursive: true, force: true }));
  await initializeUserWorkspace(workspaceRoot, "user");
  const runtime = createPartitionSessionServices(
    { workspaceRoot },
    {
      now: () => "2026-11-20T00:00:00.000Z",
      attachmentService: new AttachmentService({ workspaceRoot }),
      scopedSessionRoots: TEST_SCOPED_SESSION_ROOTS,
      journalLimits: journalTestLimits({ transactionBytes: 16 * 1024 }),
      maxJournals: 1,
    },
  );
  t.after(() => runtime.close());
  const facade = createSessionFacade(runtime);
  const identity = { userId: "user", sessionId: "session", persistenceScope: null };
  await facade.createSession({ ...identity, parentSessionId: "", caller: SESSION_CALLER.USER });
  await using reader = await runtime.repositories.sessionRepository.requireSessionReader(
    identity.userId,
    identity.sessionId,
    { persistenceContext: runtime.createSessionPersistenceContext(identity) },
  );
  const entered = Promise.withResolvers();
  const old = {
    session: facade,
    close() {
      entered.resolve();
      return runtime.close();
    },
  };
  const f = await fixture(t, old);
  const replacement = f.service.rebuildRuntimeConfig();
  await entered.promise;
  try {
    assert.equal(f.state.bot, old);
    assert.equal((await reader.readMetadata()).sessionId, "session");
    await assert.rejects(facade.getSessionBundle(identity), { code: "SESSION_STORAGE_CLOSED" });
  } finally {
    await reader.close();
  }
  const result = await replacement;
  assert.equal(f.state.bot, result.bot);
  assert.notEqual(f.state.bot, old);
});

test(
  "shutdown drains a disconnected HTTP body-page handler before closing the real journal",
  { timeout: 10000 },
  async (t) => {
    const storage = await partitionRepositoryPerformanceFixture(t);
    await storage.commit({ messages: [repositoryMessage("many-turns", 1)] });
    const { session, runtime } = storage.services;
    const entered = Promise.withResolvers();
    const disconnected = Promise.withResolvers();
    const release = Promise.withResolvers();
    const read = Promise.withResolvers();
    let closed = false;
    const f = await fixture(t, {
      session: {
        ...session,
        async getSessionMessageContentPage(selection) {
          entered.resolve();
          await release.promise;
          const reading = session.getSessionMessageContentPage(selection);
          read.resolve(reading);
          return reading;
        },
      },
      async close() {
        closed = true;
        await runtime.close();
      },
    });
    const app = express();
    app.use(express.json(), (req, res, next) => {
      if (req.path.endsWith("/message-content-page")) res.once("close", disconnected.resolve);
      next();
    });
    registerSessionRoutes(app, { bot: f.access, runBotOperation: f.access.runOperation });
    const scope = { userId: "u1", sessionId: "s1" };
    const controller = new AbortController();
    let closing;
    try {
      await withTestServer(app, async (baseUrl) => {
        const fetcher = (path, options) => fetch(`${baseUrl}${path.slice(4)}`, options);
        const { page } = await getSessionDetailStartApi(
          {
            userId: scope.userId,
            request: {
              sessionId: scope.sessionId,
              cursor: null,
              direction: "backward",
              limit: 1,
              maxBytes: 4096,
              terminalLimit: 1,
              reconcileTurnScopeIds: [],
            },
          },
          { fetcher },
        );
        const body = getSessionMessageContentPageApi(
          { ...scope, row: page.messages[0], byteOffset: 0, maxBytes: 4096 },
          { fetcher: (path, options) => fetcher(path, { ...options, signal: controller.signal }) },
        );
        const aborted = assert.rejects(body, { name: "AbortError" });
        await entered.promise;
        controller.abort();
        await disconnected.promise;
        await aborted;
      });
      closing = f.service.closeRuntime();
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(closed, false);
      await assert.rejects(
        f.access.runOperation(() => assert.fail("new operation admitted")),
        { code: "RUNTIME_CLOSED" },
      );
    } finally {
      controller.abort();
      release.resolve();
      await closing;
    }
    assert.equal((await read.promise).messageUid, "m1");
    assert.equal(closed, true);
    assert.equal(f.state.bot, null);
  },
);

function connectionBuilder() {
  return createGlobalConfigBuilder({
    source: {
      name: "model-connection",
      async loadRawConfig() {
        return {
          partitionSessionStorage: createTestPartitionStorageBudget(),
          workspaceRoot: "workspace",
          preferences: { language: "${DEPLOY_LANGUAGE}" },
          providers: {
            test_default: {
              model: "test-default-model",
              api_key: "${CUSTOM_KEY}",
              base_url: "${CUSTOM_URL}",
              reasoning_effort_parameter: "reasoning_effort",
              reasoning_effort_options: ["none", "low", "medium", "high"],
            },
          },
        };
      },
    },
  });
}

test("model parameter writes publish immediately during operations and retained tasks", async (t) => {
  let failWrite = false;
  const f = await fixture(t, null, {
    builder: connectionBuilder(),
    beforeWrite() {
      if (failWrite) throw new Error("write failed");
    },
  });
  const values = { CUSTOM_KEY: "old", CUSTOM_URL: "https://old.example", DEPLOY_LANGUAGE: "zh-CN" };
  await f.params.writeWorkspaceConfigParams({ values });
  const { bot } = await f.service.rebuildRuntimeConfig();
  const initial = bot.readActiveConfig();
  const release = bot.taskOwner.retainBackgroundTask();
  try {
    await f.access.runOperation(async () => {
      for (let i = 0; i < 10; i++) {
        const next = {
          ...values,
          CUSTOM_KEY: "new-" + i,
          CUSTOM_URL: "https://new-" + i + ".example",
        };
        const saved = await f.saveParams(next);
        const active = bot.readActiveConfig();
        assert.equal(active.modelRevision, saved.revision);
        assert.ok(Object.isFrozen(active.globalConfig.providers.test_default));
        assert.equal(active.globalConfig.providers.test_default.api_key, next.CUSTOM_KEY);
        assert.equal(f.state.resolved.providers.test_default.base_url, next.CUSTOM_URL);
        assert.equal(f.service.readSystemConfigParamsActivation().state, ACTIVATION.APPLIED);
      }
      assert.equal(initial.globalConfig.providers.test_default.api_key, "old");
      assert.equal(f.candidates.length, 1);
      assert.equal(bot.closes, 0);
      const prior = bot.readActiveConfig();
      await assert.rejects(f.saveParams({ ...values, CUSTOM_URL: "invalid-endpoint" }), {
        statusCode: 400,
      });
      assert.equal(bot.readActiveConfig(), prior);
      failWrite = true;
      await assert.rejects(f.saveParams(values), /write failed/);
      assert.equal(bot.readActiveConfig(), prior);
    });
  } finally {
    release();
    await f.service.closeRuntime();
  }
});

test(
  "model connection activates separately when other changes require retirement",
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t, null, { builder: connectionBuilder() });
    const values = {
      CUSTOM_KEY: "old",
      CUSTOM_URL: "https://old.example",
      DEPLOY_LANGUAGE: "zh-CN",
    };
    await f.params.writeWorkspaceConfigParams({ values });
    const { bot } = await f.service.rebuildRuntimeConfig();
    const release = bot.taskOwner.retainBackgroundTask();
    try {
      const saved = await f.saveParams({ ...values, DEPLOY_LANGUAGE: "en-US", CUSTOM_KEY: "new" });
      const status = f.service.readSystemConfigParamsActivation();
      assert.equal(status.state, ACTIVATION.PENDING);
      assert.equal(status.modelRevision, saved.revision);
      assert.equal(f.state.resolved.preferences.language, "zh-CN");
      assert.equal(f.state.resolved.providers.test_default.api_key, "new");
      assert.equal(bot.closes, 0);
    } finally {
      release();
    }
    await waitUntil(
      () => f.service.readSystemConfigParamsActivation().state === ACTIVATION.APPLIED,
      t.signal,
    );
    assert.equal(f.state.resolved.preferences.language, "en-US");
    assert.equal(f.state.bot.taskOwner, bot.taskOwner);
    await f.service.closeRuntime();
  },
);

test(
  "reverting pending infrastructure changes cancels retirement without waiting for tasks",
  { timeout: 10000 },
  async (t) => {
    const f = await fixture(t, null, { builder: connectionBuilder() });
    const values = {
      CUSTOM_KEY: "old",
      CUSTOM_URL: "https://old.example",
      DEPLOY_LANGUAGE: "zh-CN",
    };
    await f.params.writeWorkspaceConfigParams({ values });
    const { bot } = await f.service.rebuildRuntimeConfig();
    const release = bot.taskOwner.retainBackgroundTask();
    try {
      await f.saveParams({ ...values, DEPLOY_LANGUAGE: "en-US", CUSTOM_KEY: "intermediate" });
      await waitUntil(() => f.candidates.length === 2, t.signal);
      const latest = await f.saveParams({ ...values, CUSTOM_KEY: "final" });
      assert.equal(f.service.readSystemConfigParamsActivation().state, ACTIVATION.APPLIED);
      assert.equal(bot.readActiveConfig().modelRevision, latest.revision);
      assert.equal(f.state.resolved.providers.test_default.api_key, "final");
      await waitUntil(() => f.candidates[1].closes === 1, t.signal);
      assert.equal(f.state.bot, bot);
      assert.equal(bot.closes, 0);
    } finally {
      release();
      await f.service.closeRuntime();
    }
  },
);
