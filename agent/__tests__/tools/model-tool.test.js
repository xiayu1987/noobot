/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createConfigSnapshot } from "@noobot/agent-config-protocol";

import { createModelTool } from "../../src/tools/ai-models/model-tool.js";

function parseToolJson(raw = "") {
  return JSON.parse(String(raw || "{}"));
}

function getSwitchModelTool({ runtime = {}, sessionId = "session-1" } = {}) {
  runtime.configSnapshot = createConfigSnapshot();
  const tools = createModelTool({
    agentContext: { bindings: { tools: [{ name: "switch_model" }], runtime } },
    sessionId,
  });
  const switchModelTool = tools.find((toolItem) => toolItem?.name === "switch_model");
  assert.ok(switchModelTool, "switch_model 工具应存在");
  return switchModelTool;
}

test("switch_model: 应能通过 alias 切换模型", async () => {
  let persistedPayload = null;
  const runtime = {
    allEnabledProviders: {
      openai: { model: "gpt-4o", used_for_conversation: true },
      anthropic: { model: "claude-3-7-sonnet", used_for_conversation: true },
    },
    systemRuntime: {
      userId: "u1",
      sessionId: "s-1",
      persistenceScope: {
        scopeId: "test-scope",
        parentSessionId: "parent-1",
        relativeDir: "runtime/session/parent-1/children/s-1",
        allowedRoot: "/test/workspace/u1",
      },
    },
    sessionManager: {
      async setSessionModelAlias(payload = {}) {
        persistedPayload = payload;
      },
    },
    runtimeModel: "",
  };
  const switchModelTool = getSwitchModelTool({ runtime, sessionId: "s-1" });

  const result = parseToolJson(await switchModelTool.invoke({ modelName: "openai" }));

  assert.equal(result.ok, true);
  assert.equal(result.sessionId, "s-1");
  assert.equal(result.modelAlias, "openai");
  assert.equal(runtime.runtimeModel, "openai");
  assert.deepEqual(persistedPayload, {
    userId: "u1",
    sessionId: "s-1",
    modelAlias: "openai",
    persistenceScope: runtime.systemRuntime.persistenceScope,
  });
});

test("switch_model: 不得通过模型名称反查 provider", async () => {
  const runtime = {
    allEnabledProviders: {
      openai: { model: "gpt-4o", used_for_conversation: true },
      gemini: { model: "gemini-2.5-pro", used_for_conversation: true },
    },
    runtimeModel: "",
  };
  const switchModelTool = getSwitchModelTool({ runtime, sessionId: "s-2" });

  await assert.rejects(
    switchModelTool.invoke({ modelName: "gemini-2.5-pro" }),
    (error) => error?.code === "RECOVERABLE_MODEL_NOT_FOUND",
  );
  assert.equal(runtime.runtimeModel, "");
});

test("switch_model: provider 名称大小写必须精确匹配", async () => {
  const runtime = {
    allEnabledProviders: {
      Gemini: { model: "gemini-2.5-pro", used_for_conversation: true },
    },
    runtimeModel: "",
  };
  const switchModelTool = getSwitchModelTool({ runtime, sessionId: "s-case" });

  await assert.rejects(
    switchModelTool.invoke({ modelName: "gemini" }),
    (error) => error?.code === "RECOVERABLE_MODEL_NOT_FOUND",
  );
  const result = parseToolJson(await switchModelTool.invoke({ modelName: "Gemini" }));
  assert.equal(result.modelAlias, "Gemini");
  assert.equal(runtime.runtimeModel, "Gemini");
});

test("switch_model: persistence failure does not publish a new runtime model", async () => {
  const runtime = {
    allEnabledProviders: {
      openai: { model: "gpt-4o", used_for_conversation: true },
      gemini: { model: "gemini-2.5-pro", used_for_conversation: true },
    },
    systemRuntime: { userId: "u1", sessionId: "s-persistence-failure" },
    sessionManager: {
      async setSessionModelAlias() {
        throw new Error("session model persistence failed");
      },
    },
    runtimeModel: "openai",
  };
  const switchModelTool = getSwitchModelTool({
    runtime,
    sessionId: "s-persistence-failure",
  });

  await assert.rejects(
    switchModelTool.invoke({ modelName: "gemini" }),
    /session model persistence failed/,
  );
  assert.equal(runtime.runtimeModel, "openai");
});

test("switch_model: 不存在的模型应返回失败", async () => {
  const runtime = {
    allEnabledProviders: {
      openai: { model: "gpt-4o", used_for_conversation: true },
    },
    runtimeModel: "openai",
  };
  const switchModelTool = getSwitchModelTool({ runtime, sessionId: "s-3" });

  await assert.rejects(
    switchModelTool.invoke({ modelName: "not-exists" }),
    (error) => error?.code === "RECOVERABLE_MODEL_NOT_FOUND",
  );
  assert.equal(runtime.runtimeModel, "openai");
});

test("switch_model: 非会话模型（used_for_conversation=false）应拒绝切换", async () => {
  const runtime = {
    allEnabledProviders: {
      openai: { model: "gpt-4o", used_for_conversation: true },
      image_only: { model: "gpt-image-1", used_for_conversation: false },
    },
    runtimeModel: "openai",
  };
  const switchModelTool = getSwitchModelTool({ runtime, sessionId: "s-4" });

  await assert.rejects(
    switchModelTool.invoke({ modelName: "image_only" }),
    (error) => error?.code === "RECOVERABLE_MODEL_NOT_CONVERSATION",
  );
  assert.equal(runtime.runtimeModel, "openai");
});

test("switch_model: 缺少 sessionId 时应返回 session context missing", async () => {
  const runtime = {
    allEnabledProviders: {
      openai: { model: "gpt-4o", used_for_conversation: true },
    },
    runtimeModel: "",
  };
  const switchModelTool = getSwitchModelTool({ runtime, sessionId: "" });

  await assert.rejects(
    switchModelTool.invoke({ modelName: "openai" }),
    (error) => error?.code === "RECOVERABLE_SESSION_CONTEXT_MISSING",
  );
  assert.equal(runtime.runtimeModel, "");
});
