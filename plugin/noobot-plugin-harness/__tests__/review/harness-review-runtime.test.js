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
import { createAcceptanceHandler } from "../helpers/context-aware-handler-fixtures.js";
import { flushAllJsonlBuffers, flushAllManifests } from "../../src/store/store.js";
import { readJsonl } from "../test-helpers.js";
import { attachmentTransfer } from "@noobot/semantic-transfer-protocol";

test("harness review keeps its report internal by default", async () => {
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    {
      resolveModelMessages: createTestResolveModelMessages(),
      planningGuidanceMode: "inject",
      trace: false,
      promptPolicy: false,
    },
  );

  const agentContext = {
    bindings: { extensions: { harness: {} } },
  };
  const result = { output: "done" };

  await hookManager.emit("agent.before_final_output", {
    userId: "u12",
    sessionId: "s12",
    dialogProcessId: "dp12",
    result,
    agentContext,
  });

  assert.equal(String(result.output), "done");
  assert.doesNotMatch(String(result.output), /Harness-Review/);
  assert.equal(Array.isArray(agentContext.bindings.extensions.harness.reviewReports), true);
  assert.equal(agentContext.bindings.extensions.harness.reviewReports.length, 1);
  assert.equal(
    agentContext.bindings.extensions.harness.lastReviewReport.point,
    "agent.before_final_output",
  );
  assert.equal(
    agentContext.bindings.extensions.harness.lastReviewReport.summary.issues.includes(
      "planning_not_captured",
    ),
    true,
  );
  assert.equal(
    agentContext.bindings.extensions.harness.logs.review.some(
      (item = {}) => item?.event === "workflow_priority_decision",
    ),
    true,
  );
  assert.equal(
    agentContext.bindings.extensions.harness.logs.review.some(
      (item = {}) => item?.event === "workflow_execution_result",
    ),
    true,
  );
  const reviewDecision = agentContext.bindings.extensions.harness.logs.review.find(
    (item = {}) => item?.event === "workflow_priority_decision",
  );
  assert.match(
    String(reviewDecision?.detail?.chosenReasonLabel || ""),
    /review 报告|review report/i,
  );
});

test("harness review attaches to final output only when explicitly enabled", async () => {
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    {
      resolveModelMessages: createTestResolveModelMessages(),
      planningGuidanceMode: "inject",
      trace: false,
      promptPolicy: false,
      review: { attachToFinalOutput: true },
    },
  );
  const result = { output: "done" };
  const agentContext = { bindings: { extensions: { harness: {} } } };

  await hookManager.emit("agent.before_final_output", {
    userId: "u12-opt-in",
    sessionId: "s12-opt-in",
    dialogProcessId: "dp12-opt-in",
    result,
    agentContext,
  });

  assert.match(String(result.output), /Harness-Review/);
  assert.equal(agentContext.bindings.extensions.harness.reviewReports.length, 1);
});

test("harness before_final_output capability runtime runs once", async () => {
  const hookManager = createAgentHookManager();
  let count = 0;
  registerHarnessCore(
    { hookManager },
    {
      resolveModelMessages: createTestResolveModelMessages(),
      planningGuidanceMode: "inject",
      trace: false,
      promptPolicy: false,
      capabilityHandlers: {
        acceptance: async ({ point, ctx }) => {
          if (point === "agent.before_final_output") {
            count += 1;
            ctx.result.output = `${ctx.result.output}|acceptance-${count}`;
          }
          return { capability: "acceptance", point, status: "active", changed: true };
        },
        review: async ({ point }) => ({
          capability: "review",
          point,
          status: "active",
          changed: false,
        }),
      },
    },
  );

  const result = { output: "done" };
  await hookManager.emit("agent.before_final_output", {
    userId: "u13",
    sessionId: "s13",
    dialogProcessId: "dp13",
    result,
    agentContext: { bindings: { extensions: { harness: {} } } },
  });

  assert.equal(count, 1);
  assert.match(result.output, /\|acceptance-1$/);
  assert.equal((result.output.match(/acceptance-1/g) || []).length, 1);
});

test("acceptance checklist attachments are bound to final assistant turn output", async () => {
  const handler = createAcceptanceHandler({ shouldProcessPrimaryToolHooks: () => true });
  const records = [
    {
      attachmentId: "att_plan",
      sessionId: "s-attach",
      attachmentSource: "model",
      name: "harness-plan-text.txt",
      mimeType: "text/plain",
      size: 10,
    },
    {
      attachmentId: "att_report",
      sessionId: "s-attach",
      attachmentSource: "model",
      name: "harness-acceptance-report.txt",
      mimeType: "text/plain",
      size: 10,
    },
  ];
  const ctx = {
    result: {
      output: "done",
      traces: [],
      modelMessages: [],
      modelLoopRound: 0,
      turnMessages: [
        { messageUid: "mu-final", role: "assistant", content: "done", type: "message" },
      ],
    },
    agentContext: {
      bindings: {
        runtime: {
          attachmentService: {
            ingestGeneratedArtifacts: async (payload = {}) => {
              assert.equal(payload.userId, "u-attach");
              assert.equal(payload.sessionId, "s-attach");
              assert.equal(payload.owner?.type, "plugin");
              assert.equal(payload.owner?.id, "harness-plugin");
              return records.map((record) => ({
                ...record,
                owner: payload.owner,
              }));
            },
          },
          systemRuntime: {
            userId: "u-attach",
            sessionId: "s-attach",
          },
          sharedTools: {
            semanticTransfer: {
              async transferSemanticContent(payload = {}) {
                const record = records.shift();
                assert.ok(record);
                return {
                  transferEnvelopes: [
                    attachmentTransfer({
                      transferId: `transfer-${record.attachmentId}`,
                      presentationMessageId: `message-${record.attachmentId}`,
                      identity: {
                        sessionId: "s-attach",
                        turnScopeId: "turn-attach",
                        runId: "run-attach",
                        producer: payload.producer,
                      },
                      direction: "output",
                      attachments: [
                        {
                          identity: {
                            attachmentId: record.attachmentId,
                            sessionId: record.sessionId,
                            attachmentSource: record.attachmentSource,
                          },
                          role: "primary",
                          name: record.name,
                          mimeType: record.mimeType,
                          size: record.size,
                        },
                      ],
                      intent: {
                        source: "plugin",
                        reason: payload.reason,
                        scenario: payload.scenario,
                        strategy: payload.strategy,
                      },
                      meta: { persisted: true },
                    }),
                  ],
                };
              },
            },
          },
        },
        extensions: {
          harness: {
            planText: "1. 保留计划文本",
            state: {
              flags: { acceptanceRequested: true },
            },
          },
        },
      },
    },
  };

  const result = await handler({
    capability: "acceptance",
    point: "agent.before_final_output",
    ctx,
    meta: {},
  });
  assert.equal(result.status, "active");
  const finalAssistant = ctx.result.turnMessages?.[0] || {};
  const transferAttachmentIds = (
    Array.isArray(finalAssistant.transferEnvelopes) ? finalAssistant.transferEnvelopes : []
  )
    .flatMap((envelope = {}) =>
      Array.isArray(envelope?.payload?.attachments) ? envelope.payload.attachments : [],
    )
    .map((reference = {}) => String(reference?.identity?.attachmentId || "").trim())
    .filter(Boolean);
  assert.deepEqual(transferAttachmentIds.slice().sort(), ["att_plan", "att_report"]);
  const transferProducers = (
    Array.isArray(finalAssistant.transferEnvelopes) ? finalAssistant.transferEnvelopes : []
  ).map((envelope = {}) => envelope?.identity?.producer?.type);
  assert.deepEqual(transferProducers, ["plugin", "plugin"]);
  assert.equal(finalAssistant.attachments, undefined);
  const acceptanceLogs = ctx.agentContext.bindings.extensions.harness.logs.acceptance;
  assert.equal(
    acceptanceLogs.some((item = {}) => item?.event === "workflow_priority_decision"),
    true,
  );
  assert.equal(
    acceptanceLogs.some((item = {}) => item?.event === "workflow_execution_result"),
    true,
  );
});

test("harness finalResponseGuard false skips final policy injection but keeps review", async () => {
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    {
      resolveModelMessages: createTestResolveModelMessages(),
      planningGuidanceMode: "inject",
      trace: false,
      promptPolicy: true,
      finalResponseGuard: false,
    },
  );

  const result = { output: "done" };
  const agentContext = { bindings: { extensions: { harness: {} } } };
  await hookManager.emit("agent.before_final_output", {
    userId: "u14",
    sessionId: "s14",
    dialogProcessId: "dp14",
    result,
    agentContext,
  });

  assert.doesNotMatch(String(result.output), /noobot-harness-final-response/);
  assert.doesNotMatch(String(result.output), /Harness-Review/);
  assert.equal(agentContext.bindings.extensions.harness.reviewReports.length, 1);
  assert.equal(
    agentContext.bindings.extensions.harness.lastReviewReport.point,
    "agent.before_final_output",
  );
});

test("harness promptPolicy false still traces before_llm_call", async (t) => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-harness-"));
  t.after(async () => {
    await flushAllJsonlBuffers();
    await flushAllManifests();
    await fs.rm(basePath, { recursive: true, force: true });
  });
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    {
      resolveModelMessages: createTestResolveModelMessages(),
      planningGuidanceMode: "inject",
      basePath,
      promptPolicy: false,
      trace: true,
    },
  );

  await hookManager.emit("agent.before_context_build", {
    userId: "u15",
    sessionId: "s15",
    dialogProcessId: "dp15",
  });
  await hookManager.emit("agent.before_llm_call", {
    executionScope: "primary",
    userId: "u15",
    sessionId: "s15",
    dialogProcessId: "dp15",
    messageBlocks: { system: [], history: [], incremental: [{ role: "user", content: "hello" }] },
  });

  const eventsFile = path.join(
    basePath,
    "runtime",
    "plugin-data",
    "harness",
    "runs",
    "dp15",
    "events.jsonl",
  );
  await flushAllJsonlBuffers();
  const events = await readJsonl(eventsFile);
  assert.equal(
    events.some((event) => event.point === "agent.before_llm_call"),
    true,
  );
});

test("harness review records reports on error and abort hooks", async () => {
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    {
      resolveModelMessages: createTestResolveModelMessages(),
      planningGuidanceMode: "inject",
      trace: false,
      promptPolicy: false,
    },
  );
  const agentContext = { bindings: { extensions: { harness: {} } } };

  await hookManager.emit("agent.on_error", {
    userId: "u16",
    sessionId: "s16",
    dialogProcessId: "dp16",
    error: new Error("boom"),
    agentContext,
  });
  await hookManager.emit("agent.on_abort", {
    userId: "u16",
    sessionId: "s16",
    dialogProcessId: "dp16",
    agentContext,
  });

  assert.equal(agentContext.bindings.extensions.harness.reviewReports.length, 2);
  assert.equal(agentContext.bindings.extensions.harness.reviewReports[0].status, "error");
  assert.equal(agentContext.bindings.extensions.harness.reviewReports[1].status, "abort");
  assert.equal(
    agentContext.bindings.extensions.harness.logs.review.filter(
      (item = {}) => item?.event === "review_report_generated",
    ).length,
    2,
  );
});

test("harness full engineering capability flow plans, guides, accepts and reviews", async () => {
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    {
      resolveModelMessages: createTestResolveModelMessages(),
      planningGuidanceMode: "inject",
      trace: false,
      promptPolicy: false,
    },
  );

  const agentContext = {
    bindings: { tools: [], extensions: { harness: {} } },
  };

  await hookManager.emit("agent.before_turn", {
    userId: "flow-user",
    sessionId: "flow-session",
    dialogProcessId: "flow-dp",
    agentContext,
  });

  assert.equal(
    agentContext.bindings.tools.some((tool) => tool?.name === "request_task_acceptance"),
    true,
  );

  const messagesCtx = {
    userId: "flow-user",
    sessionId: "flow-session",
    dialogProcessId: "flow-dp",
    messageBlocks: {
      system: [],
      history: [],
      incremental: [{ role: "user", content: "请处理附件并验收" }],
    },
    agentContext,
  };
  await hookManager.emit("agent.before_llm_call", messagesCtx);
  const messages = messagesCtx.modelContext.messageBlocks.incremental;
  const planningPromptMessage = messages.find((item = {}) =>
    /harness-planning-bootstrap/.test(String(item?.content || "")),
  );
  assert.equal(String(planningPromptMessage?.role || ""), "user");
  assert.match(String(planningPromptMessage?.content || ""), /harness-planning-bootstrap/);

  await hookManager.emit("agent.after_llm_call", {
    userId: "flow-user",
    sessionId: "flow-session",
    dialogProcessId: "flow-dp",
    modelResponse: { text: "1. 解析附件\n2. 执行核心任务" },
    calls: [],
    agentContext,
  });
  assert.equal(agentContext.bindings.extensions.harness.state.flags.planningCaptured, true);

  for (let i = 0; i < 3; i += 1) {
    await hookManager.emit("agent.after_tool_call", {
      userId: "flow-user",
      sessionId: "flow-session",
      dialogProcessId: "flow-dp",
      toolName: "call_service",
      call: { name: "call_service" },
      success: false,
      agentContext,
    });
  }
  assert.equal(
    agentContext.bindings.extensions.harness.state.pending.guidance,
    "consecutive_failures",
  );

  const guidanceCtx = {
    userId: "flow-user",
    sessionId: "flow-session",
    dialogProcessId: "flow-dp",
    messageBlocks: { system: [], history: [], incremental: [...messages] },
    agentContext,
  };
  await hookManager.emit("agent.before_llm_call", guidanceCtx);
  const guidanceMessages = guidanceCtx.modelContext.messageBlocks.incremental;
  const guidancePromptMessage = guidanceMessages[guidanceMessages.length - 1];
  assert.equal(String(guidancePromptMessage?.role || ""), "user");
  assert.match(String(guidancePromptMessage?.content || ""), /harness-guidance/);
  assert.match(String(guidancePromptMessage?.content || ""), /工具失败达到阈值/);
  assert.equal(agentContext.bindings.extensions.harness.state.pending.guidance, null);

  await hookManager.emit("agent.after_tool_call", {
    userId: "flow-user",
    sessionId: "flow-session",
    dialogProcessId: "flow-dp",
    toolName: "multimodal_parse",
    call: { name: "multimodal_parse" },
    success: true,
    agentContext,
  });
  assert.equal(agentContext.bindings.extensions.harness.state.signals.parsedAttachment, true);

  const acceptanceTool = agentContext.bindings.tools.find(
    (tool) => tool?.name === "request_task_acceptance",
  );
  const acceptanceResult = await acceptanceTool.invoke(
    { mode: "active" },
    {
      signal: new AbortController().signal,
      configurable: {
        noobotHookContext: {
          userId: "flow-user",
          sessionId: "flow-session",
          dialogProcessId: "flow-dp",
          agentContext,
        },
      },
    },
  );
  assert.equal(acceptanceResult.ok, true);
  assert.equal(agentContext.bindings.extensions.harness.state.flags.acceptanceRequested, true);

  const result = { output: "任务完成" };
  await hookManager.emit("agent.before_final_output", {
    userId: "flow-user",
    sessionId: "flow-session",
    dialogProcessId: "flow-dp",
    result,
    agentContext,
  });

  assert.doesNotMatch(String(result.output), /Harness-Forced-Acceptance/);
  assert.doesNotMatch(String(result.output), /Harness-Review/);
  assert.equal(agentContext.bindings.extensions.harness.reviewReports.length, 1);
  assert.equal(
    agentContext.bindings.extensions.harness.lastReviewReport.summary.planningCaptured,
    true,
  );
  assert.equal(
    agentContext.bindings.extensions.harness.lastReviewReport.summary.issues.includes(
      "planning_not_captured",
    ),
    false,
  );
});

test("harness review attachToFinalOutput false keeps report internal", async () => {
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    {
      resolveModelMessages: createTestResolveModelMessages(),
      planningGuidanceMode: "inject",
      trace: false,
      promptPolicy: false,
      review: { attachToFinalOutput: false },
    },
  );

  const agentContext = { bindings: { extensions: { harness: {} } } };
  const result = { output: "done" };
  await hookManager.emit("agent.before_final_output", {
    userId: "u17",
    sessionId: "s17",
    dialogProcessId: "dp17",
    result,
    agentContext,
  });

  assert.doesNotMatch(String(result.output), /Harness-Review/);
  assert.equal(String(result.output), "done");
  assert.equal(agentContext.bindings.extensions.harness.acceptanceReports.length, 1);
  assert.equal(agentContext.bindings.extensions.harness.reviewReports.length, 1);
  assert.equal(
    agentContext.bindings.extensions.harness.logs.review.filter(
      (item = {}) => item?.event === "review_report_generated",
    ).length,
    1,
  );
});

test("harness resets acceptance lifecycle and checklist artifacts on next turn start", async () => {
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    {
      resolveModelMessages: createTestResolveModelMessages(),
      planningGuidanceMode: "inject",
      trace: false,
      promptPolicy: false,
    },
  );

  const agentContext = {
    bindings: {
      extensions: {
        harness: {
          state: {
            flags: {
              planningCaptured: true,
              acceptanceRequested: true,
              acceptanceReviewing: true,
              checklistArtifactsAttached: true,
            },
            counters: { llmTurns: 0, consecutiveToolFailures: 0, totalToolFailures: 0 },
            signals: {
              parsedAttachment: false,
              successfulToolCount: 0,
            },
            pending: { guidance: null, summary: false },
          },
          logs: { planning: [], guidance: [], acceptance: [], review: [] },
        },
      },
    },
  };

  await hookManager.emit("agent.before_turn", {
    userId: "u17-reset",
    sessionId: "s17-reset",
    dialogProcessId: "dp17-reset",
    agentContext,
  });

  assert.equal(agentContext.bindings.extensions.harness.state.flags.acceptanceRequested, false);
  assert.equal(agentContext.bindings.extensions.harness.state.flags.acceptanceReviewing, false);
  assert.equal(
    agentContext.bindings.extensions.harness.state.flags.checklistArtifactsAttached,
    false,
  );
});

test("harness forced acceptance is owned by acceptance without appending to final output", async () => {
  const hookManager = createAgentHookManager();
  registerHarnessCore(
    { hookManager },
    {
      resolveModelMessages: createTestResolveModelMessages(),
      planningGuidanceMode: "inject",
      trace: false,
      promptPolicy: false,
    },
  );

  const agentContext = {
    bindings: {
      extensions: {
        harness: {
          state: {
            flags: { planningCaptured: true, acceptanceRequested: false },
            counters: { llmTurns: 0, consecutiveToolFailures: 0, totalToolFailures: 0 },
            signals: {
              parsedAttachment: false,
              successfulToolCount: 1,
            },
            pending: { guidance: null, summary: false },
          },
          logs: { planning: [], guidance: [], acceptance: [], review: [] },
        },
      },
    },
  };
  const result = { output: "done" };

  await hookManager.emit("agent.before_final_output", {
    userId: "u18",
    sessionId: "s18",
    dialogProcessId: "dp18",
    result,
    agentContext,
  });

  assert.match(String(result.output), /^done/);
  assert.doesNotMatch(String(result.output), /\[Harness-验收\]/);
  assert.doesNotMatch(String(result.output), /NOOBOT_HARNESS_COLLAPSE/);
  assert.doesNotMatch(String(result.output), /acceptanceReport|完整计划清单/);
  assert.equal(agentContext.bindings.extensions.harness.acceptanceReports.length, 1);
  assert.equal(
    agentContext.bindings.extensions.harness.logs.acceptance.some(
      (log) => log.event === "forced_acceptance_triggered",
    ),
    true,
  );
  assert.equal(
    agentContext.bindings.extensions.harness.logs.planning.some(
      (log) => log.event === "forced_acceptance_triggered",
    ),
    false,
  );
});
