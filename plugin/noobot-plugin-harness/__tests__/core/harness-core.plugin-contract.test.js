/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import {
  createTestResolveModelMessages,
  createTestHookManager as createAgentHookManager,
} from "../helpers/public-runtime-fixtures.js";
import { registerHarnessCore } from "../helpers/runtime-params-fixture.js";

import { isHarnessPromptMessage } from "../../src/capabilities/handlers/shared/message/injected-message-utils.js";

test("harness plugin injects prompt into before_llm_call messages", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-harness-"));
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    {
      resolveModelMessages: createTestResolveModelMessages(),
      planningGuidanceMode: "inject",
      basePath,
      trace: false,
    },
  );

  const messagesCtx = {
    userId: "u2",
    sessionId: "s2",
    dialogProcessId: "dp2",
    messageBlocks: { system: [], history: [], incremental: [{ role: "user", content: "hello" }] },
  };
  await hookManager.emit("agent.before_context_build", { ...messagesCtx });
  await hookManager.emit("agent.before_llm_call", messagesCtx);
  await hookManager.emit("agent.after_turn", { ...messagesCtx });
  const runDir = path.join(basePath, "runtime", "plugin-data", "harness", "runs", "dp2");
  const prompt = JSON.parse((await fs.readFile(path.join(runDir, "prompts.jsonl"), "utf8")).trim());
  assert.equal(prompt.point, "agent.before_llm_call");
  await assert.rejects(fs.stat(path.join(runDir, "events.jsonl")), { code: "ENOENT" });
  const messages = messagesCtx.modelContext.messageBlocks.system;

  assert.equal(messages[0].role, "system");
  assert.equal(isHarnessPromptMessage(messages[0], "noobot-harness-policy"), true);
  assert.doesNotMatch(messages[0].content, /noobot-harness-policy/);
  assert.match(messages[0].content, /用户隔离/);
});

test("harness plugin exposes capability handler skeleton and hook mapping in manifest", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-harness-"));
  const hookManager = createAgentHookManager();
  const calls = [];
  registerHarnessCore(
    { hookManager },
    {
      resolveModelMessages: createTestResolveModelMessages(),
      planningGuidanceMode: "inject",
      basePath,
      promptPolicy: false,
      capabilityHandlers: {
        planning: async ({ point }) => {
          calls.push(point);
          return { capability: "planning", status: "planned" };
        },
      },
    },
  );

  await hookManager.emit("agent.before_context_build", {
    userId: "u3",
    sessionId: "s3",
    dialogProcessId: "dp3",
  });
  await hookManager.emit("agent.before_turn", {
    userId: "u3",
    sessionId: "s3",
    dialogProcessId: "dp3",
    caller: "user",
    status: "start",
  });
  await hookManager.emit("agent.after_turn", {
    userId: "u3",
    sessionId: "s3",
    dialogProcessId: "dp3",
    caller: "user",
    status: "success",
  });

  assert.equal(calls.includes("agent.before_turn"), true);
  const runDir = path.join(basePath, "runtime", "plugin-data", "harness", "runs", "dp3");
  const manifest = JSON.parse(await fs.readFile(path.join(runDir, "harness-run.json"), "utf8"));
  assert.equal(Array.isArray(manifest?.capabilities?.domains), true);
  assert.equal(typeof manifest?.capabilities?.hookMap, "object");
  assert.equal(
    manifest?.capabilities?.hookMap?.acceptance?.includes("agent.before_llm_call"),
    true,
  );
  assert.equal(manifest?.capabilities?.hookMap?.acceptance?.includes("agent.after_llm_call"), true);
  assert.equal(manifest?.capabilities?.hookMap?.guidance?.includes("agent.after_llm_call"), true);
  assert.equal(manifest?.capabilities?.hookMap?.guidance?.includes("agent.after_tool_calls"), true);
});
