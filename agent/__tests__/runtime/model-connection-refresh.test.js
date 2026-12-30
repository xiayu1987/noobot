/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MODEL_CONTEXT_SEQUENCE_POLICY, MODEL_REQUEST_EVENT } from "@noobot/model-protocol";
import { ConfigService } from "../../src/config/index.js";
import { createTestRuntimeContext } from "../helpers/test-runtime-context.js";
import { TEST_MODEL_GLOBAL_CONFIG as globalConfig } from "../helpers/test-model-config.js";
import {
  initializeAgentModelHost,
  createAgentAuxiliaryModelPort,
} from "../../src/runtime/model-port-host.js";

const invocationIdentity = {
  sessionId: "s-1",
  parentSessionId: "",
  dialogProcessId: "d-1",
  turnScopeId: "t-1",
  runId: "run-1",
};
const params = {
  messages: [],
  options: { streaming: false },
  policies: { retry: { maxTotalAttempts: 2, transport: { baseDelayMs: 0 } } },
  invocation: {
    flow: "test",
    purpose: "test",
    domain: "primary",
    contextSequencePolicy: MODEL_CONTEXT_SEQUENCE_POLICY.INDEPENDENT_REQUEST,
  },
};

async function setup(t, overrides = {}) {
  let current;
  function publish(version) {
    const values = {
      CUSTOM_URL: "https://" + version + ".example/v1",
      CUSTOM_KEY: version + "-credential",
    };
    current = {
      globalConfig: { ...globalConfig },
      values,
      modelValues: values,
      modelRevision: version,
      revision: version,
    };
  }
  publish("old");
  const configService = new ConfigService({
    systemConfigParams: current.values,
    readActiveConfig: () => current,
    env: {},
  });
  const path = await mkdtemp(join(tmpdir(), "model-refresh-"));
  t.after(() => rm(path, { recursive: true, force: true }));
  await writeFile(
    join(path, "config.json"),
    JSON.stringify({
      providers: { test_default: { api_key: "${CUSTOM_KEY}", base_url: "${CUSTOM_URL}" } },
    }),
  );
  await writeFile(join(path, "config-params.json"), JSON.stringify({ values: overrides }));
  const userConfig = await configService.loadUserConfig(path);
  const sent = [],
    events = [];
  const runtime = createTestRuntimeContext({
    userConfig,
    botManager: { configService },
    eventListener: {
      onEvent({ event, data }) {
        if (event === MODEL_REQUEST_EVENT.STARTED) events.push(data);
      },
    },
    sharedTools: {
      fetch: async (input, options) => {
        sent.push([new URL(input).host, new Headers(options.headers).get("authorization")]);
        if (sent.length === 1) {
          publish("new");
          return Response.json(
            { error: { code: "vendor_extension", message: "failed" } },
            { status: 520 },
          );
        }
        return Response.json({
          id: "chat",
          object: "chat.completion",
          model: JSON.parse(options.body).model,
          choices: [
            { index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" },
          ],
        });
      },
    },
  });
  const host = initializeAgentModelHost({ runtime, invocationIdentity });
  const auxiliary = createAgentAuxiliaryModelPort({
    modelSpec: host.modelSpec,
    modelState: {
      invocationIdentity,
      runtime: { ...runtime, botManager: null, configService, userConfig },
    },
  });
  return { sent, events, auxiliary, host, configService, path, userConfig, publish };
}

test("turns without user providers retain their global snapshot across rotations", async (t) => {
  const { configService, path, userConfig, publish, host } = await setup(t);
  assert.throws(
    () => configService.resolveModelConnection(host.modelSpec, { ...userConfig }),
    /loaded user config/,
  );
  await writeFile(join(path, "config.json"), "{}");
  const first = await configService.loadUserConfig(path);
  const before = configService.globalConfigFor(first);
  publish("next");
  const second = await configService.loadUserConfig(path);
  assert.equal(configService.globalConfigFor(first), before);
  assert.throws(() => configService.globalConfigFor({ ...first }), /loaded user config/);
  assert.notEqual(configService.globalConfigFor(second), before);
});

test("removed provider fields do not survive in a previously selected model", async () => {
  const snapshot = {
    globalConfig: { providers: { test_default: { model: "same" } } },
    modelRevision: "cleared",
  };
  const service = new ConfigService({ systemConfigParams: {}, readActiveConfig: () => snapshot });
  const { model } = service.resolveModelConnection({
    alias: "test_default",
    model: "same",
    api_key: "previous",
    base_url: "https://previous.example",
  });
  assert.deepEqual(model, { alias: "test_default", model: "same" });
});

test("model invocation pins endpoint and credentials across retries and rebinds on subsequent calls", async (t) => {
  const { sent, events, auxiliary, host } = await setup(t);
  await auxiliary.invoke(params);
  await auxiliary.invoke(params);
  await host.modelPort.invoke({ ...params, model: host.modelSpec });
  assert.deepEqual(sent, [
    ["old.example", "Bearer old-credential"],
    ["old.example", "Bearer old-credential"],
    ["new.example", "Bearer new-credential"],
    ["new.example", "Bearer new-credential"],
  ]);
  assert.deepEqual(
    events.map((e) => e.configRevision),
    ["old", "old", "new", "new"],
  );
  assert.deepEqual(
    events.map((e) => e.endpointHost),
    sent.map(([domain]) => domain),
  );
  assert.doesNotMatch(JSON.stringify(events), /credential|https:\/\//);
});

test("user parameters keep precedence across system rotations", async (t) => {
  const { sent, auxiliary } = await setup(t, {
    CUSTOM_KEY: "local",
    CUSTOM_URL: "https://local.example/api",
  });
  await auxiliary.invoke(params);
  await auxiliary.invoke(params);
  assert.deepEqual(sent, Array(3).fill(["local.example", "Bearer local"]));
});

test("user updates are scoped to the loaded workspace and cleared values fall back to system", async (t) => {
  const { configService, path, auxiliary, sent, events } = await setup(t);
  configService.publishUserParams(join(path, "another"), { CUSTOM_KEY: "other" }, "other");
  await auxiliary.invoke(params);
  configService.publishUserParams(
    path,
    { CUSTOM_KEY: "local", CUSTOM_URL: "https://local.example/v1" },
    "user-v2",
  );
  await auxiliary.invoke(params);
  assert.deepEqual(sent[2], ["local.example", "Bearer local"]);
  assert.equal(events[2].userConfigRevision, "user-v2");
  configService.publishUserParams(path, {}, "user-v3");
  await auxiliary.invoke(params);
  assert.deepEqual(sent[3], ["new.example", "Bearer new-credential"]);
  assert.equal(events[3].userConfigRevision, "user-v3");
});
