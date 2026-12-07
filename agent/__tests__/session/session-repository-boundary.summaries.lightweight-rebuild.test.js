/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { countCanonicalThinkingDetailEvents } from "@noobot/event-protocol/tool-timeline";
import { buildThinkingDetailPayload } from "@noobot/event-protocol/thinking-detail-projection";
import { TRANSFER_VERSION, TRANSFER_REASON } from "@noobot/semantic-transfer-protocol";
import { selectSessionDetailBlockingEntry } from "@noobot/session-protocol/session-detail";

import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { readFile, writeFile, rm } from "node:fs/promises";

import {
  createTestSessionServices,
  provisionTestSession,
  submitTestSessionRequest,
} from "../helpers/session-services.js";
import { normalizeMessageEntity } from "../../src/session/entities/message-entity.js";
import {
  withTempWorkspace,
  canonicalActivity,
  canonicalToolTimelineItem,
  fileToolResultText,
  canonicalMessages,
} from "./session-repository-boundary.summaries.fixtures.js";
import { initializeUserWorkspace } from "../helpers/user-workspace.js";
import { SESSION_CALLER } from "@noobot/shared/session-caller";
import { TEST_MESSAGE_TS } from "../helpers/session-run-payload.js";

async function readToolTurn(service, selection, generation) {
  const messages = [];
  let cursor = null;
  let messageCount;
  try {
    do {
      const page = await service.getSessionThinkingDetail({ ...selection, cursor, limit: 1 });
      cursor = page.nextCursor;
      assert.equal(page.exists, true);
      assert.equal(page.generation, generation);
      messageCount ??= page.messageCount;
      assert.equal(page.messageCount, messageCount);
      assert.equal(page.messages.length, 1);
      assert.equal(page.messages[0].turnScopeId, selection.turnScopeId);
      messages.push(...page.messages);
      assert.ok(messages.length <= messageCount);
    } while (cursor !== null);
  } finally {
    if (cursor) await service.releaseSessionThinkingDetail({ ...selection, cursor });
  }
  assert.equal(messages.length, messageCount);
  const { messageItem } = buildThinkingDetailPayload({
    ...selection,
    contentRevision: String(generation),
    messages,
  });
  return { messageCount, messageItem };
}

test("partition display projection preserves chat content without a second persisted summary", async () => {
  await withTempWorkspace(async (workspaceRoot) => {
    const userId = "u1";
    await initializeUserWorkspace(workspaceRoot, userId);

    const runtime = createTestSessionServices(
      { workspaceRoot },
      { now: () => "2026-05-14T00:00:00.000Z" },
    );

    await provisionTestSession(runtime, {
      userId,
      sessionId: "A",
      parentSessionId: "",
      caller: SESSION_CALLER.USER,
    });
    await provisionTestSession(runtime, {
      userId,
      sessionId: "B",
      parentSessionId: "A",
      caller: SESSION_CALLER.USER,
    });

    const [userAttachment] = await runtime.attachmentService.ingest({
      userId,
      sessionId: "B",
      attachmentSource: "user",
      attachments: [
        {
          name: "a.txt",
          mimeType: "text/plain",
          contentBase64: Buffer.alloc(12).toString("base64"),
        },
      ],
    });
    const [pluginAttachment] = await runtime.attachmentService.ingestGeneratedArtifacts({
      userId,
      sessionId: "B",
      attachmentSource: "model",
      artifacts: [
        {
          name: "harness-plan-text.txt",
          mimeType: "text/plain",
          contentBase64: Buffer.alloc(123).toString("base64"),
        },
      ],
      owner: { type: "plugin", id: "harness-plugin" },
      generationSource: "harness_plan",
    });

    const userContentTail = "__USER_CONTENT_COMPLETE_TAIL__";
    const assistantContentTail = "__ASSISTANT_CONTENT_COMPLETE_TAIL__";
    const workflowContentTail = "__WORKFLOW_CONTENT_COMPLETE_TAIL__";
    const longUserContent = `show attachment ${"user-long-content-".repeat(400)}${userContentTail}`;
    const longAssistantContent = `final answer ${"assistant-long-content-".repeat(400)}${assistantContentTail}`;
    const longWorkflowContent = `workflow final ${"workflow-long-content-".repeat(400)}${workflowContentTail}`;
    const workflowTransferEnvelope = {
      protocol: "noobot.semantic-transfer",
      version: TRANSFER_VERSION,
      transferId: "transfer:sm-workflow-final:plugin:workflow-node:output:workflow:result",
      presentationMessageId: "sm-workflow-final",
      identity: {
        sessionId: "B",
        turnScopeId: "turn-workflow",
        runId: "run-workflow",
        producer: { type: "plugin", id: "workflow-node" },
      },
      direction: "output",
      payload: {
        mode: "attachment",
        attachments: [
          {
            identity: { attachmentId: "att-workflow-1", sessionId: "B", attachmentSource: "model" },
            role: "primary",
            name: "workflow-result.md",
            mimeType: "text/markdown",
            size: 321,
          },
        ],
      },
      intent: {
        source: "plugin",
        reason: TRANSFER_REASON.HARNESS_SUMMARY,
        scenario: "harness",
        strategy: "harness_summary",
      },
      meta: { persisted: true },
    };

    const sessionB = await runtime.repositories.sessionRepository.findById(userId, "B", {
      persistenceContext: runtime.repositories.sessionRepository.treePersistenceContext(
        userId,
        "B",
      ),
    });
    sessionB.messages = canonicalMessages(
      [
        {
          userMessageId: "u1",
          messageUid: "sm-u1",
          ts: TEST_MESSAGE_TS,
          role: "user",
          messageOrigin: "natural",
          turnScopeId: "turn-scope-u1",
          dialogProcessId: "dp-u1",
          content: longUserContent,
          attachments: [
            {
              attachmentId: userAttachment.attachmentId,
              sessionId: "B",
              attachmentSource: "user",
              name: "a.txt",
              mimeType: "text/plain",
              size: 12,
            },
          ],
        },
        {
          attachments: [],
          role: "system",
          injectedMessage: true,
          content: "injected secret should not be in summary",
        },
        {
          attachments: [],
          modelMessageId: "a1",
          presentationMessageId: "a1",
          role: "assistant",
          turnScopeId: "turn-scope-u1",
          dialogProcessId: "dp-u1",
          content: longAssistantContent,
          activityTimeline: [
            canonicalActivity({
              eventId: "activity-1",
              text: "full thinking",
              sequenceScopeId: "a1",
              sessionId: "A",
              dialogProcessId: "dp-u1",
              turnScopeId: "turn-scope-u1",
              presentationMessageId: "a1",
            }),
          ],
          toolTimeline: [
            canonicalToolTimelineItem({
              toolCallId: "call-1",
              tool: "read_file",
              args: { filePath: "notes.txt" },
              call: { eventId: "tool-call-1" },
              result: fileToolResultText("notes.txt", { content: "notes" }),
              success: true,
              resultEvent: { eventId: "tool-result-1" },
            }),
          ],
          type: "tool_call",
          tool_calls: [
            { id: "call-1", function: { name: "write_file", arguments: { path: "/tmp/a" } } },
          ],
          rawMessages: [
            {
              attachments: [],
              role: "assistant",
              presentationMessageId: "pm_fx1",
              modelMessageId: "mm_session_repository_bound_1",
              content: "raw",
            },
          ],
        },
        {
          modelMessageId: "plugin-attachment-assistant",
          role: "assistant",
          presentationMessageId: "pm_fx2",
          turnScopeId: "turn-scope-plugin",
          content: "plugin attachment result",
          attachments: [
            {
              attachmentId: pluginAttachment.attachmentId,
              sessionId: "B",
              attachmentSource: "model",
              name: "harness-plan-text.txt",
              mimeType: "text/plain",
              size: 123,
              owner: { type: "plugin", id: "harness-plugin" },
              generationSource: "harness_plan",
            },
          ],
        },
        {
          attachments: [],
          role: "tool",
          presentationMessageId: "a1",
          type: "tool_result",
          turnScopeId: "turn-scope-u1",
          dialogProcessId: "dp-u1",
          tool_call_id: "call-1",
          content: JSON.stringify({
            toolName: "write_file",
            state: "OK",
            resolvedPath: "/workspace/u1/project/a.txt",
            fileName: "a.txt",
          }),
        },
        {
          attachments: [],
          role: "tool",
          presentationMessageId: "pm_fx4",
          type: "tool_result",
          tool_call_id: "call-2",
          content: "ordinary tool result should not be in summary".repeat(20),
        },
        {
          attachments: [],
          modelMessageId: "w1",
          role: "assistant",
          type: "workflow",
          turnScopeId: "turn-scope-workflow",
          presentationMessageId: "w1",
          chatPresentation: true,
          content: longWorkflowContent,
          activityTimeline: [
            canonicalActivity({
              eventId: "workflow-activity-1",
              activityKind: "workflow_semantic",
              text: "workflow semantic response",
              sequenceScopeId: "w1",
              sessionId: "A",
              turnScopeId: "turn-scope-workflow",
              presentationMessageId: "w1",
            }),
          ],
          pluginMessage: true,
          pluginMeta: {
            pluginId: "p1",
            source: "workflow-plugin",
            kind: "workflow",
            phase: "final",
            nodeName: "Done",
            internalState: { huge: true },
            payload: {
              workflowRunId: "workflow-run-1",
              runMeta: { sessionId: "A", dialogProcessId: "dp-workflow" },
              semantic: {
                nodes: [
                  { id: "start", type: "state", stateType: "start", name: "Start" },
                  { id: "act", type: "action", name: "Action", task: "Do work" },
                ],
                flowtos: [{ from: "start", to: "act", extra: { keep: true } }],
              },
              nodeSessions: [
                {
                  nodeId: "act",
                  nodeName: "Action",
                  nodeExecutionId: "run-act_act_1",
                  dialogProcessId: "dialog-act",
                  nodeSessionId: "session-act",
                  status: "succeeded",
                },
              ],
              interaction: { semanticTextPreview: "workflow semantic response" },
            },
          },
          transferEnvelopes: [workflowTransferEnvelope],
        },
        {
          attachments: [],
          userMessageId: "u2",
          role: "user",
          messageOrigin: "natural",
          type: "message",
          dialogProcessId: "dp-tool-only",
          content: "run tool only thinking details",
        },
        {
          attachments: [],
          modelMessageId: "tool-display-assistant",
          presentationMessageId: "tool-display-assistant",
          role: "assistant",
          type: "message",
          dialogProcessId: "dp-tool-only",
          content: "tool only final answer",
          toolTimeline: [
            canonicalToolTimelineItem({
              toolCallId: "tool-only-1",
              tool: "read_file",
              args: { filePath: "a.txt" },
              call: { eventId: "tool-only-call-1" },
            }),
            canonicalToolTimelineItem({
              toolCallId: "tool-only-2",
              tool: "read_file",
              args: { filePath: "b.txt" },
              call: { eventId: "tool-only-call-2" },
              result: fileToolResultText("b.txt", { content: "b" }),
              success: true,
              resultEvent: { eventId: "tool-only-result-2" },
            }),
          ],
        },
        {
          attachments: [],
          role: "assistant",
          presentationMessageId: "pm_fx5",
          modelMessageId: "mm_session_repository_bound_2",
          type: "tool_call",
          content: "",
          dialogProcessId: "dp-tool-only",
          tool_calls: [
            { id: "call-tool-only", function: { name: "search", arguments: { q: "demo" } } },
          ],
        },
        {
          attachments: [],
          role: "tool",
          presentationMessageId: "pm_fx6",
          type: "tool_result",
          dialogProcessId: "dp-tool-only",
          tool_call_id: "call-tool-only",
          content: "tool only result detail should not be in summary",
        },
      ],
      "B",
      "lightweight_b",
    );
    const repository = runtime.repositories.sessionRepository;
    const persistenceContext = repository.treePersistenceContext(userId, "B");
    let generation;
    for (const [index, message] of sessionB.messages.entries()) {
      await using reader = await repository.requireSessionReader(userId, "B", {
        persistenceContext,
      });
      const result = await submitTestSessionRequest(
        repository,
        userId,
        "B",
        await reader.prepareRequest({
          operationId: `seed-display-message:${index}`,
          committedAt: sessionB.updatedAt,
          changes: {
            messages: [
              normalizeMessageEntity({ ...message, parentSessionId: sessionB.parentSessionId }),
            ],
          },
        }),
        persistenceContext,
      );
      generation = result.generation;
    }

    const scopeB = await runtime.repositories.sessionRepository.requireSessionScope(
      userId,
      "B",
      runtime.repositories.sessionRepository.treePersistenceContext(userId, "B"),
    );
    const summaryFile = path.join(scopeB.sessionDir, "session-summary.json");
    const persistedSession = await repository.requireById(userId, "B", { persistenceContext });
    assert.equal(
      persistedSession.messages.every((item) => "turnScopeId" in item),
      true,
    );
    const summary = await repository.readSessionDisplaySummary(userId, "B", {
      persistenceContext,
    });
    await assert.rejects(readFile(summaryFile), { code: "ENOENT" });
    assert.equal(summary.sessionId, "B");
    assert.equal(summary.messages.length, 6);
    for (const message of summary.messages) {
      if (message.turnPlaceholder === true) {
        assert.equal(Object.hasOwn(message, "sessionOrdinal"), false);
        continue;
      }
      const index = persistedSession.messages.findIndex(
        ({ messageUid }) => messageUid === message.messageUid,
      );
      assert.ok(index >= 0);
      assert.equal(message.sessionOrdinal, index + 1);
    }
    assert.equal(
      summary.messages.every((item) => "turnScopeId" in item),
      true,
    );
    assert.deepEqual(
      (({ userMessageId, messageUid }) => ({ userMessageId, messageUid }))(summary.messages[0]),
      { userMessageId: "u1", messageUid: "sm-u1" },
    );
    assert.equal(summary.stats.messageCount, 11);
    assert.equal(summary.stats.displayMessageCount, 6);
    assert.equal(summary.stats.injectedMessageCount, 1);
    assert.equal(summary.stats.thinkingMessageCount, 3);
    assert.equal(summary.stats.attachmentCount, 3);
    assert.equal(summary.stats.toolLogCount, 5);
    assert.equal(summary.stats.displayToolLogCount, 0);
    assert.equal(summary.stats.hasToolDetails, true);
    assert.equal("toolLogSummaries" in summary, false);
    assert.equal(
      Object.hasOwn(
        summary.messages.find((item) => item.presentationMessageId === "a1"),
        "thinkingDetailRef",
      ),
      false,
    );
    const assistantMessage = summary.messages.find((item) => item.presentationMessageId === "a1");
    assert.equal(Object.hasOwn(assistantMessage, "toolTimeline"), false);
    assert.equal(Object.hasOwn(assistantMessage, "activityTimeline"), false);
    assert.equal(JSON.stringify(summary).includes("ordinary tool result"), false);
    const readDetail = ({ turnScopeId, dialogProcessId }) =>
      readToolTurn(
        runtime.sessionCrudService,
        { userId, sessionId: "B", turnScopeId, dialogProcessId },
        generation,
      );
    const { messageCount: assistantTurnMessages, messageItem: assistantDetail } =
      await readDetail(assistantMessage);
    assert.ok(assistantTurnMessages > 1);
    assert.equal(assistantDetail.presentationMessageId, "a1");
    assert.deepEqual(
      assistantDetail.toolTimeline.map(({ status, call, resultEvent }) => [
        status,
        call.eventId,
        resultEvent.eventId,
      ]),
      [["completed", "tool-call-1", "tool-result-1"]],
    );
    assert.deepEqual(
      assistantDetail.activityTimeline.map(({ eventId, text }) => [eventId, text]),
      [["activity-1", "full thinking"]],
    );

    const userMessage = summary.messages.find((item) => item.userMessageId === "u1");
    assert.equal(userMessage.turnScopeId, "turn-scope-u1");
    assert.equal(userMessage.content, longUserContent);
    assert.equal(userMessage.content.endsWith(userContentTail), true);
    assert.equal(userMessage.content.includes(`${userContentTail}…`), false);
    assert.deepEqual(userMessage.attachments, [
      {
        attachmentId: userAttachment.attachmentId,
        sessionId: "B",
        attachmentSource: "user",
        name: "a.txt",
        mimeType: "text/plain",
        size: 12,
      },
    ]);
    assert.equal("id" in userMessage.attachments[0], false);
    assert.equal("type" in userMessage.attachments[0], false);
    assert.equal("source" in userMessage.attachments[0], false);
    assert.equal(assistantMessage.content, longAssistantContent);
    assert.equal(assistantMessage.content.endsWith(assistantContentTail), true);
    assert.equal(assistantMessage.content.includes(`${assistantContentTail}…`), false);
    assert.equal(assistantMessage.hasThinkingDetails, true);
    assert.equal(assistantMessage.thinkingDetailCount, 3);
    assert.equal(assistantMessage.thinkingDetailGeneration, generation);
    assert.equal(countCanonicalThinkingDetailEvents(assistantDetail), 3);
    assert.equal("realtimeLogs" in assistantMessage, false);
    assert.equal("completedToolLogs" in assistantMessage, false);
    assert.equal("rawMessages" in assistantMessage, false);
    const pluginAttachmentAssistant = summary.messages.find(
      (item) => item.modelMessageId === "plugin-attachment-assistant",
    );
    assert.deepEqual(pluginAttachmentAssistant.attachments, [
      {
        attachmentId: pluginAttachment.attachmentId,
        name: "harness-plan-text.txt",
        mimeType: "text/plain",
        size: 123,
        attachmentSource: "model",
        sessionId: "B",
        owner: { type: "plugin", id: "harness-plugin" },
        generationSource: "harness_plan",
      },
    ]);
    assert.equal("id" in pluginAttachmentAssistant.attachments[0], false);
    assert.equal("type" in pluginAttachmentAssistant.attachments[0], false);
    assert.equal("source" in pluginAttachmentAssistant.attachments[0], false);
    const toolOnlyAssistantMessage = summary.messages.find(
      (item) => item.presentationMessageId === "tool-display-assistant",
    );
    assert.equal(Object.hasOwn(toolOnlyAssistantMessage, "toolTimeline"), false);
    assert.equal(Object.hasOwn(toolOnlyAssistantMessage, "thinkingDetailRef"), false);
    const { messageCount: toolOnlyTurnMessages, messageItem: toolOnlyDetail } =
      await readDetail(toolOnlyAssistantMessage);
    assert.equal(toolOnlyTurnMessages, 1);
    assert.deepEqual(
      toolOnlyDetail.toolTimeline.map(({ status, call, resultEvent }) => [
        status,
        call.eventId,
        resultEvent?.eventId,
      ]),
      [
        ["running", "tool-only-call-1", undefined],
        ["completed", "tool-only-call-2", "tool-only-result-2"],
      ],
    );
    assert.equal(toolOnlyAssistantMessage.content, "tool only final answer");
    assert.equal(toolOnlyAssistantMessage.hasThinkingDetails, true);
    assert.equal(toolOnlyAssistantMessage.thinkingDetailCount, 3);
    assert.equal(toolOnlyAssistantMessage.thinkingDetailGeneration, generation);
    assert.equal(countCanonicalThinkingDetailEvents(toolOnlyDetail), 3);
    assert.equal("realtimeLogs" in toolOnlyAssistantMessage, false);
    assert.equal("completedToolLogs" in toolOnlyAssistantMessage, false);
    assert.equal(JSON.stringify(summary.messages).includes("tool only result detail"), false);
    const workflowMessage = summary.messages.find((item) => item.presentationMessageId === "w1");
    assert.equal(workflowMessage.type, "workflow");
    assert.equal(workflowMessage.pluginMeta.payload.workflowRunId, "workflow-run-1");
    assert.equal(workflowMessage.content, longWorkflowContent);
    assert.equal(workflowMessage.content.endsWith(workflowContentTail), true);
    assert.equal(workflowMessage.content.includes(`${workflowContentTail}…`), false);
    assert.equal(workflowMessage.pluginMeta.source, "workflow-plugin");
    assert.equal("nodeName" in workflowMessage.pluginMeta, false);
    assert.equal("internalState" in workflowMessage.pluginMeta, false);
    assert.deepEqual(Object.keys(workflowMessage.pluginMeta.payload).sort(), [
      "interaction",
      "nodeSessions",
      "runMeta",
      "semantic",
      "workflowRunId",
    ]);
    assert.deepEqual(workflowMessage.pluginMeta.payload.nodeSessions[0], {
      nodeId: "act",
      nodeName: "Action",
      nodeExecutionId: "run-act_act_1",
      dialogProcessId: "dialog-act",
      nodeSessionId: "session-act",
      status: "succeeded",
    });
    assert.equal(workflowMessage.pluginMeta.payload.semantic.nodes.length, 2);
    assert.equal("transferEnvelopes" in workflowMessage, true);
    assert.equal(Array.isArray(workflowMessage.transferEnvelopes), true);
    assert.equal(workflowMessage.transferEnvelopes[0].protocol, "noobot.semantic-transfer");
    assert.equal("filePath" in workflowMessage.transferEnvelopes[0], false);
    assert.equal(
      workflowMessage.transferEnvelopes[0].payload.attachments[0].identity.attachmentId,
      "att-workflow-1",
    );
    assert.equal(
      workflowMessage.transferEnvelopes[0].payload.attachments[0].identity.sessionId,
      "B",
    );
    assert.equal("files" in workflowMessage.transferEnvelopes[0], false);
    assert.equal(
      JSON.stringify(workflowMessage.pluginMeta.payload).includes("TransferEnvelopes"),
      false,
    );
    assert.equal(
      JSON.stringify(workflowMessage.pluginMeta.payload).includes("transferEnvelopes"),
      false,
    );
    assert.equal(JSON.stringify(summary).includes("injected secret"), false);

    await writeFile(
      summaryFile,
      JSON.stringify({ schemaVersion: 4, sessionId: "B", depth: 2, messages: [] }),
      "utf8",
    );
    const displayBeforeRead = await runtime.sessionCrudService.getSessionDisplayData({
      userId,
      sessionId: "B",
    });
    assert.equal(displayBeforeRead.sessions[0].messages.length, 6);
    await runtime.repositories.sessionRepository.readSessionDisplaySummary(userId, "A", {
      persistenceContext: runtime.repositories.sessionRepository.treePersistenceContext(
        userId,
        "A",
      ),
    });
    const displayData = await runtime.sessionCrudService.getSessionDisplayData({
      userId,
      sessionId: "B",
    });
    assert.equal(displayData.exists, true);
    assert.equal(displayData.sessions.length, 1);
    assert.equal(displayData.sessions[0].availability, "available");
    assert.equal("depth" in displayData.sessions[0], false);
    assert.equal("toolLogSummaries" in displayData.sessions[0], false);
    assert.equal(JSON.parse(await readFile(summaryFile, "utf8")).schemaVersion, 4);
    await rm(summaryFile);
    assert.deepEqual(
      await repository.readSessionDisplaySummary(userId, "B", { persistenceContext }),
      summary,
    );
    assert.equal(
      (await repository.requireSessionReader(userId, "B", { persistenceContext })).generation,
      generation,
    );
    await assert.rejects(readFile(summaryFile), { code: "ENOENT" });

    const summariesBeforeAttachmentDeletion =
      await runtime.sessionCrudService.getAllSessionSummaries({ userId });
    const branchBeforeAttachmentDeletion = await runtime.sessionCrudService.getSessionDisplayData({
      userId,
      sessionId: "A",
    });
    assert.equal(selectSessionDetailBlockingEntry(branchBeforeAttachmentDeletion), null);
    await runtime.attachmentService.deleteScopedAttachmentsBySessionIds({
      userId,
      sessionIds: ["B"],
    });
    const afterAttachmentDeletion = await runtime.sessionCrudService.getSessionDisplayData({
      userId,
      sessionId: "A",
    });
    assert.equal(
      afterAttachmentDeletion.sessions.find((entry) => entry.sessionId === "A").availability,
      "available",
    );
    const unavailable = afterAttachmentDeletion.sessions.find((entry) => entry.sessionId === "B");
    assert.equal(unavailable.availability, "unavailable");
    assert.equal(unavailable.unavailableReason.code, "ATTACHMENT_METADATA_MISSING");
    assert.equal(Object.hasOwn(unavailable, "messages"), false);
    assert.equal(selectSessionDetailBlockingEntry(afterAttachmentDeletion), unavailable);
    assert.deepEqual(
      await runtime.sessionCrudService.getAllSessionSummaries({ userId }),
      summariesBeforeAttachmentDeletion,
    );
  });
});
