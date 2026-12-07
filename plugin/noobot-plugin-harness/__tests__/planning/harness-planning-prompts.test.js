/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  createTestModelResponse,
  createTestResolveModelMessages,
} from "../helpers/public-runtime-fixtures.js";
import { harnessRuntimeParams } from "../helpers/runtime-params-fixture.js";
import {
  assert,
  createAgentHookManager,
  registerHarnessCore,
  test,
} from "../helpers/harness-planning-helper.js";

for (const attempts of [1, 3]) {
  test(`separate planning uses one resolved input per attempt, with configured previews and limit ${attempts}`, async () => {
    const hookManager = createAgentHookManager();
    const resolveMessages = createTestResolveModelMessages();
    const goal = "Review the scoped planning goal";
    const output = "Unstructured planning response";
    const summaries = [];
    const modelInputs = [];
    let resolutions = 0;
    const runtimeParams = {
      ...harnessRuntimeParams,
      planningCaptureMaxAttempts: attempts,
      planningContextGoalChars: attempts + 8,
      planningRawOutputPreviewChars: attempts + 10,
    };
    registerHarnessCore(
      { hookManager, runtimeParams },
      {
        promptPolicy: false,
        trace: false,
        planningGuidanceMode: "separate_model",
        resolveModelMessages: (request) => {
          const messages = resolveMessages(request);
          if (request.purpose !== "planning") return messages;
          resolutions += 1;
          return messages.map((message) =>
            message.role === "user" ? { ...message, content: goal } : message,
          );
        },
        capabilityModelInvoker: async ({ purpose, messages }) => {
          if (purpose !== "planning") return createTestModelResponse(output);
          const input = messages.map(({ content }) => content).join("\n");
          modelInputs.push(input);
          const match = input.match(/"latestUserGoal": "([^"]+)"/);
          assert.ok(match, "planning input must include the goal preview");
          summaries.push(match[1]);
          return createTestModelResponse(output);
        },
      },
    );
    const agentContext = { bindings: { extensions: { harness: {} } } };
    for (let index = 0; index <= attempts; index += 1) {
      await hookManager.emit("agent.before_llm_call", {
        agentContext,
        messageBlocks: {
          system: [],
          history: [],
          incremental: [{ role: "user", content: "Do not use the main agent projection" }],
        },
      });
    }
    const logs = agentContext.bindings.extensions.harness.logs.planning;
    assert.equal(
      modelInputs.length,
      attempts,
      JSON.stringify(logs.map(({ event, detail }) => ({ event, detail }))),
    );
    assert.equal(resolutions, modelInputs.length);
    for (const input of modelInputs) assert.ok(input.includes(`【用户目标】\n${goal}`));
    assert.deepEqual(summaries, Array(attempts).fill(`${goal.slice(0, attempts + 8)}...`));
    const excerpts = logs
      .filter(({ event }) => event === "planning_raw_output_recorded")
      .map(({ detail }) => detail.preview);
    assert.deepEqual(excerpts, Array(attempts).fill(`${output.slice(0, attempts + 10)}...`));
    assert.equal(
      logs.filter(({ event }) => event === "planning_checklist_retry_scheduled_by_separate_model")
        .length,
      attempts - 1,
    );
  });
}

test("injected planning limits the context goal preview without truncating the task", async () => {
  const hookManager = createAgentHookManager();
  const planningContextGoalChars = 12;
  const goal = "Review the complete original task";
  registerHarnessCore(
    { hookManager, runtimeParams: { ...harnessRuntimeParams, planningContextGoalChars } },
    { planningGuidanceMode: "inject", trace: false, promptPolicy: false },
  );
  const ctx = {
    messageBlocks: {
      system: [],
      history: [],
      incremental: [{ role: "user", content: goal }],
    },
    agentContext: { bindings: { extensions: { harness: {} } } },
  };

  await hookManager.emit("agent.before_llm_call", ctx);

  const { system, incremental } = ctx.modelContext.messageBlocks;
  const summary = system.find(({ content }) => content.includes('"latestUserGoal"'));
  const task = incremental.find(({ content }) => content.includes("harness-planning-bootstrap"));
  assert.ok(summary.content.includes(`"latestUserGoal": "${goal.slice(0, 12)}..."`));
  assert.ok(task.content.includes(`【用户目标】\n${goal}`));
});

test("harness planning prompt includes current tool names and descriptions", async () => {
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    { planningGuidanceMode: "inject", trace: false, promptPolicy: false },
  );

  const ctx = {
    messageBlocks: {
      system: [],
      history: [],
      incremental: [{ role: "user", content: "开始任务" }],
    },
    agentContext: {
      bindings: {
        tools: [
          { name: "read_file", description: "读取文件内容", invoke: async () => ({ ok: true }) },
          {
            name: "execute_native_script",
            description: "使用 Playwright 浏览网页并提取信息",
            invoke: async () => ({ ok: true }),
          },
        ],
        extensions: { harness: {} },
      },
    },
  };

  await hookManager.emit("agent.before_llm_call", ctx);
  const messages = ctx.modelContext.messageBlocks.incremental;
  const planningPromptMessage = messages.find((item = {}) =>
    /harness-planning-bootstrap/.test(String(item?.content || "")),
  );
  const planningPrompt = String(planningPromptMessage?.content || "");
  const toolsPrompt = ctx.modelContext.messageBlocks.system.find((item = {}) =>
    /harness-planning-tools/.test(String(item?.content || "")),
  );
  const toolsPromptText = String(toolsPrompt?.content || "");
  assert.equal(String(planningPromptMessage?.role || ""), "user");
  assert.match(planningPrompt, /harness-planning-bootstrap/);
  assert.match(planningPrompt, /\[CURRENT_TASK_GOAL\]/);
  assert.match(planningPrompt, /\[PLAN\]/);
  assert.match(toolsPromptText, /可用工具（name\/description）/);
  assert.match(toolsPromptText, /"name": "read_file"/);
  assert.match(toolsPromptText, /"description": "读取文件内容"/);
  assert.match(toolsPromptText, /"name": "execute_native_script"/);
});

test("harness initial planning keeps scenario policy out of text protocol and responsibility", async () => {
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    { planningGuidanceMode: "inject", trace: false, promptPolicy: false },
  );

  const ctx = {
    messageBlocks: {
      system: [],
      history: [],
      incremental: [{ role: "user", content: "整理这些文本资料" }],
    },
    agentContext: {
      bindings: {
        runtime: {
          runConfig: { scenario: "text" },
          systemRuntime: { config: {}, runConfig: { scenario: "text" } },
        },
        tools: [{ name: "read_file", invoke: async () => ({ ok: true }) }],
        extensions: {
          harness: { dynamicPolicyPrompt: { prompt: "Dynamic test scenario policy" } },
        },
      },
    },
  };

  await hookManager.emit("agent.before_llm_call", ctx);
  const messages = ctx.modelContext.messageBlocks.incremental;

  const planningIndex = messages.findIndex((item = {}) =>
    /harness-planning-bootstrap/.test(String(item?.content || "")),
  );
  const policyIndex = messages.findIndex((item = {}) =>
    /Dynamic test scenario policy/.test(String(item?.content || "")),
  );
  const responsibilityIndex = messages.findIndex((item = {}) =>
    /只返回「规划」结果；有文本协议时必须遵守。注：此请求是协助请求，无需执行工具。/.test(
      String(item?.content || ""),
    ),
  );

  assert.equal(planningIndex >= 0, true);
  assert.equal(policyIndex, -1);
  assert.equal(responsibilityIndex > planningIndex, true);
  assert.equal(messages[responsibilityIndex].role, "user");
  assert.doesNotMatch(
    String(messages[planningIndex].content || ""),
    /Dynamic test scenario policy/,
  );
  assert.doesNotMatch(
    String(messages[responsibilityIndex].content || ""),
    /Dynamic test scenario policy/,
  );
});

test("harness planning followup uses text deliverable-batch policy in text scenario", async () => {
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    {
      trace: false,
      promptPolicy: false,
      planningGuidanceMode: "separate_model",
      capabilityModelInvoker: async () =>
        createTestModelResponse("1. 批量抽取资料\n2. 撰写阶段产物"),
    },
  );

  const ctx = {
    messageBlocks: {
      system: [],
      history: [],
      incremental: [{ role: "user", content: "整理这些文本资料" }],
    },
    agentContext: {
      bindings: {
        runtime: {
          runConfig: { scenario: "text" },
          systemRuntime: { config: {}, runConfig: { scenario: "text" } },
        },
        tools: [{ name: "read_file", invoke: async () => ({ ok: true }) }],
        extensions: { harness: {} },
      },
    },
  };

  await hookManager.emit("agent.before_llm_call", ctx);

  const followupMessage = ctx.modelContext.messages.find((item = {}) =>
    /planning_followup/.test(String(item?.content || "")),
  );
  const followupText = String(followupMessage?.content || "");
  assert.match(followupText, /具体推进方式遵守系统场景策略/);
  assert.doesNotMatch(followupText, /\[HARNESS_SCENARIO_POLICY\]/);
  assert.doesNotMatch(followupText, /最小切片循环执行/);
});

test("harness planning captures dynamic policy prompt protocol from separate model", async () => {
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    {
      trace: false,
      promptPolicy: false,
      planningGuidanceMode: "separate_model",
      capabilityModelInvoker: async () =>
        createTestModelResponse(
          [
            "1. 消费资料并形成阶段产物",
            "2. 检查来源与格式",
            "[HARNESS_DYNAMIC_POLICY_PROMPT]",
            "scenario = text",
            "reason = use task-specific output policy",
            "prompt:",
            "Dynamic policy: produce deliverable text batches, preserve source paths, and avoid tiny execution slices.",
            "[/HARNESS_DYNAMIC_POLICY_PROMPT]",
          ].join("\n"),
        ),
    },
  );

  const ctx = {
    messageBlocks: {
      system: [],
      history: [],
      incremental: [{ role: "user", content: "整理资料" }],
    },
    agentContext: {
      bindings: {
        runtime: {
          runConfig: { scenario: "text" },
          systemRuntime: { config: {}, runConfig: { scenario: "text" } },
        },
        tools: [{ name: "read_file", invoke: async () => ({ ok: true }) }],
        extensions: { harness: {} },
      },
    },
  };

  await hookManager.emit("agent.before_llm_call", ctx);

  const dynamicPolicyPrompt =
    ctx.agentContext.bindings.extensions.harness.dynamicPolicyPrompt || {};
  assert.equal(dynamicPolicyPrompt.scenario, "text");
  assert.match(
    String(dynamicPolicyPrompt.prompt || ""),
    /Dynamic policy: produce deliverable text batches/,
  );
});

test("harness planning followup uses dynamic programming scenario over initial text scenario", async () => {
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    {
      trace: false,
      promptPolicy: false,
      planningGuidanceMode: "separate_model",
      capabilityModelInvoker: async () =>
        createTestModelResponse(
          [
            "1. 检查仓库",
            "2. 修改代码并运行测试",
            "[HARNESS_DYNAMIC_POLICY_PROMPT]",
            "scenario = programming",
            "reason = actual user intent is code change",
            "prompt:",
            "Dynamic policy: perform smallest-slice reversible code changes and verify after each step.",
            "[/HARNESS_DYNAMIC_POLICY_PROMPT]",
          ].join("\n"),
        ),
    },
  );

  const ctx = {
    messageBlocks: {
      system: [],
      history: [],
      incremental: [{ role: "user", content: "修一下 harness 插件里的代码" }],
    },
    agentContext: {
      bindings: {
        runtime: {
          runConfig: { scenario: "text" },
          systemRuntime: { config: {}, runConfig: { scenario: "text" } },
        },
        tools: [{ name: "read_file", invoke: async () => ({ ok: true }) }],
        extensions: { harness: {} },
      },
    },
  };

  await hookManager.emit("agent.before_llm_call", ctx);

  const dynamicPolicyPrompt =
    ctx.agentContext.bindings.extensions.harness.dynamicPolicyPrompt || {};
  assert.equal(dynamicPolicyPrompt.scenario, "programming");

  const followupMessage = ctx.modelContext.messages.find((item = {}) =>
    /planning_followup/.test(String(item?.content || "")),
  );
  const followupText = String(followupMessage?.content || "");
  assert.doesNotMatch(followupText, /文本场景策略/);
  assert.doesNotMatch(
    followupText,
    /Dynamic policy: perform smallest-slice reversible code changes and verify after each step/,
  );
  assert.doesNotMatch(followupText, /建议外部文本拿到就保真消费/);
});

test("harness planning separate model keeps latest user goal in planning context summary", async () => {
  const hookManager = createAgentHookManager();
  const invocations = [];
  registerHarnessCore(
    { hookManager },
    {
      trace: false,
      promptPolicy: false,
      planningGuidanceMode: "separate_model",
      capabilityModelInvoker: async (payload) => {
        invocations.push(payload);
        return createTestModelResponse("1. 分析用户目标");
      },
    },
  );

  const ctx = {
    messageBlocks: {
      system: [],
      history: [],
      incremental: [{ role: "user", content: "查找最适合组织的人" }],
    },
    agentContext: {
      bindings: { tools: [{ name: "read_file", invoke: async () => ({ ok: true }) }] },
    },
  };

  await hookManager.emit("agent.before_llm_call", ctx);
  assert.equal(invocations.length >= 1, true);
  const allMessagesText = invocations[0].messages
    .map((item = {}) => String(item?.content || ""))
    .join("\n");
  assert.match(allMessagesText, /查找最适合组织的人/);
  assert.doesNotMatch(allMessagesText, /重新查找最适合AI开发的人/);
});

test("harness planning operation directory uses sandbox view without losing host view", async () => {
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    { planningGuidanceMode: "inject", trace: false, promptPolicy: false },
  );

  const hostBasePath = "/host/user-a";
  const sandboxBasePath = "/workspace/user-a";
  const ctx = {
    messageBlocks: {
      system: [],
      history: [],
      incremental: [{ role: "user", content: "开始任务" }],
    },
    agentContext: {
      environment: {
        workspace: { basePath: sandboxBasePath },
        staticInfo: { defaultWorkdir: `${sandboxBasePath}/runtime/ops_workdir` },
      },
      bindings: {
        runtime: {
          basePath: hostBasePath,
          systemRuntime: { userId: "user-a" },
          globalConfig: {
            security: {
              executionIsolation: {
                mode: "sandbox",
                sandbox: { provider: "docker", scope: "global" },
              },
            },
          },
        },
        tools: [{ name: "read_file", description: "读取文件", invoke: async () => ({ ok: true }) }],
        extensions: { harness: {} },
      },
    },
  };

  await hookManager.emit("agent.before_llm_call", ctx);

  const contextMessage = ctx.modelContext.messageBlocks.system.find((item = {}) =>
    /"operationDirectory"/.test(String(item?.content || "")),
  );
  const contextText = String(contextMessage?.content || "");
  assert.match(contextText, /"operationDirectory"/);
  assert.match(contextText, /"relativePath": "runtime\/ops_workdir"/);
  assert.match(contextText, /"absolutePath": "\/workspace\/user-a\/runtime\/ops_workdir"/);
  assert.match(contextText, /"view": "sandbox"/);
  assert.doesNotMatch(contextText, /"nonSandboxView"/);
  assert.doesNotMatch(contextText, /\/host\/user-a\/runtime\/ops_workdir/);
});

test("harness separate-model plan relay includes operation directory for main agent", async () => {
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    {
      trace: false,
      promptPolicy: false,
      planningGuidanceMode: "separate_model",
      capabilityModelInvoker: async () => createTestModelResponse("1. 解析附件\n2. 执行核心任务"),
    },
  );

  const basePath = "/host/user-b";
  const ctx = {
    userId: "user-b",
    sessionId: "s-user-b",
    messageBlocks: {
      system: [],
      history: [],
      incremental: [{ role: "user", content: "开始任务" }],
    },
    agentContext: {
      bindings: {
        runtime: {
          basePath,
          userId: "user-b",
          systemRuntime: { userId: "user-b", sessionId: "s-user-b" },
          globalConfig: { security: { executionIsolation: { mode: "host" } } },
        },
        tools: [{ name: "read_file", invoke: async () => ({ ok: true }) }],
        extensions: { harness: {} },
      },
    },
  };

  await hookManager.emit("agent.before_llm_call", ctx);

  const relayMessage = ctx.modelContext.messages.find((item = {}) =>
    /Harness operation dir/.test(String(item?.content || "")),
  );
  const relayText = String(relayMessage?.content || "");
  assert.match(relayText, /\[Harness operation dir\] runtime\/ops_workdir/);
  assert.match(relayText, /Use \(host\): \/host\/user-b\/runtime\/ops_workdir/);
  assert.doesNotMatch(relayText, /Sandbox:/);
  assert.match(relayText, /1\. 解析附件/);
  assert.equal(
    ctx.agentContext.bindings.extensions.harness.operationDirectory.absolutePath,
    `${basePath}/runtime/ops_workdir`,
  );
});
