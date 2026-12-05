/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { selectMessageToolTimeline } from "@noobot/event-protocol/tool-timeline";
import { TRANSFER_VERSION } from "@noobot/semantic-transfer-protocol";
import { describe, expect, it } from "vitest";
import {
  MESSAGE_EVENT_REDUCE_RESULT,
  reduceMessageEvent,
} from "../../../../../../src/modules/chat/runtime/engine/messageEventReducer.js";
import {
  selectCompletedToolArtifacts,
  selectToolTimelineLogs,
} from "../../../../../../src/modules/chat/runtime/engine/toolTimeline.js";
import { selectActivityTimelineLogs } from "../../../../../../src/modules/chat/runtime/engine/activityTimeline.js";
import {
  SECURITY_EVIDENCE_SOURCE,
  createSecurityAssessment,
  raiseSecurityAssessment,
} from "@noobot/security-assessment-protocol";
import { canonicalMessageEvent } from "../../helpers/messageEventFixture.js";
import { buildViewMessage } from "../../../../../../src/modules/chat/model/messageModel.js";

function event(overrides = {}) {
  return canonicalMessageEvent(overrides);
}

function message(overrides = {}) {
  return buildViewMessage(
    {
      ts: "2026-01-01T00:00:00.000Z",
      role: "assistant",
      presentationMessageId: "message-1",
      turnScopeId: "turn-1",
      content: "",
      ...overrides,
    },
    { sessionId: "session-1", userId: "admin" },
  );
}

const reduce = (targetMessage, envelope) =>
  reduceMessageEvent({ targetMessage, state: targetMessage.messageEventState, event: envelope });

function fileResult(path) {
  return { ok: true, path: { view: "workspace", path }, fileName: path.split("/").pop() };
}

function patchResult(path) {
  return { ok: true, changes: [{ path: { view: "workspace", path }, action: "write" }] };
}

const READ_RESULT = fileResult("docs/readme.md");

describe("reduceMessageEvent", () => {
  it("clears retried stream drafts and preserves final content and completed activity", () => {
    const target = message({ pending: true });
    const answer = (eventId, text, reset) =>
      event({ eventId, eventType: "llm_delta", text, reset });
    const activity = (eventId, text, reset) =>
      event({
        eventId,
        eventType: "activity_delta",
        activityEventType: "model_analysis_delta",
        activityId: "analysis",
        text,
        reset,
      });
    reduce(target, answer("answer-partial", "first"));
    reduce(target, activity("activity-partial", "first"));
    reduce(target, answer("answer-reset", "", true));
    reduce(target, activity("activity-reset", "", true));
    expect(target.content).toBe("");
    expect(target.activityTimeline).toEqual([]);

    reduce(target, answer("answer-retry", "second"));
    reduce(target, activity("activity-retry", "second"));
    expect(target.content).toBe("second");
    expect(target.activityTimeline[0].text).toBe("second");
    reduce(
      target,
      event({
        eventId: "activity-final",
        eventType: "model_analysis_delta",
        activityId: "analysis",
        text: "completed",
      }),
    );
    reduce(
      target,
      event({
        eventId: "answer-final",
        eventType: "authoritative_final_content",
        sequence: 2,
        text: "completed",
      }),
    );
    reduce(target, answer("answer-late-reset", "", true));
    reduce(target, activity("activity-late-reset", "", true));
    expect(target.content).toBe("completed");
    expect(target.activityTimeline[0].text).toBe("completed");
  });

  it("preserves the last successful task check when its tool result is superseded", () => {
    const payload = {
      eventType: "tool_call_end",
      toolCallId: "task-check",
      tool: "task_check",
      durationMs: 1,
    };
    const target = message();
    reduce(
      target,
      event({
        ...payload,
        success: true,
        result: JSON.stringify({
          ok: true,
          protocolVersion: 1,
          summary: {
            state: "CONTINUE",
            abstract: "successful check",
            nextAction: "verify",
            contentHash: `sha256:${"a".repeat(64)}`,
          },
        }),
      }),
    );
    const restored = message({ latestTaskCheck: target.latestTaskCheck });
    for (const item of [target, restored]) {
      expect(
        reduce(
          item,
          event({
            ...payload,
            sequence: item === target ? 2 : 1,
            eventId: "failed-result",
            success: false,
            result: JSON.stringify({
              ok: false,
              error: "failed",
              code: "TASK_CHECK_FAILED",
            }),
          }),
        ),
      ).toMatchObject({ applied: true });
      expect(item.toolTimeline[0].status).toBe("failed");
      expect(item.latestTaskCheck.receipt.abstract).toBe("successful check");
    }
  });

  it("reduces an authoritative user interjection event into the thinking timeline", () => {
    const target = message({
      sessionId: "session-1",
      presentationMessageId: "message-1",
      thinkingContentTimeline: [],
    });
    const commandId = "command-live-1";
    const contentFact = {
      contentId: "message:interjection-uid-1",
      contentKind: "user_interjection",
      sourceMessageUid: "interjection-uid-1",
      text: "display this authority event",
      timestamp: "2026-09-18T01:00:00.000Z",
      sequence: 1,
      sessionId: "session-1",
      dialogProcessId: "dialog-1",
      turnScopeId: "turn-1",
      presentationMessageId: "message-1",
    };
    const interjectionEvent = event({
      eventType: "user_interjection",
      commandId,
      causationId: commandId,
      dialogProcessId: "dialog-1",
      contentFact,
    });

    expect(reduce(target, interjectionEvent).result).toBe(MESSAGE_EVENT_REDUCE_RESULT.APPLIED);
    expect(target.thinkingContentTimeline).toEqual([contentFact]);
    expect(target.hasThinkingDetails).toBe(true);
    expect(reduce(target, interjectionEvent).result).toBe(MESSAGE_EVENT_REDUCE_RESULT.DUPLICATE);
    expect(target.thinkingContentTimeline).toHaveLength(1);
  });

  it("applies text and no-text tool lifecycle events", () => {
    const target = message();
    expect(reduce(target, event()).result).toBe(MESSAGE_EVENT_REDUCE_RESULT.APPLIED);
    expect(selectToolTimelineLogs(target)[0]).toMatchObject({
      type: "tool_call",
      toolCallId: "call-1",
      args: {},
      detailText: "{}",
    });
    expect(
      reduce(
        target,
        event({
          eventId: "evt-2",
          eventType: "tool_call_end",
          sequence: 2,
          result: READ_RESULT,
          success: true,
        }),
      ).result,
    ).toBe(MESSAGE_EVENT_REDUCE_RESULT.APPLIED);
    expect(selectToolTimelineLogs(target)[1]).toMatchObject({
      type: "tool_result",
      text: "read_file · docs/readme.md",
      result: READ_RESULT,
      detailText: JSON.stringify(READ_RESULT, null, 2),
    });
    expect(selectMessageToolTimeline(target)).toHaveLength(1);
    expect(
      reduce(
        target,
        event({ eventId: "evt-3", eventType: "llm_delta", sequence: 3, text: "hello" }),
      ).result,
    ).toBe(MESSAGE_EVENT_REDUCE_RESULT.APPLIED);
    expect(target.content).toBe("hello");
  });

  it("preserves a failed tool result as failed in the timeline", () => {
    const target = message();
    reduce(target, event());
    reduce(
      target,
      event({
        eventId: "evt-failed",
        eventType: "tool_call_end",
        sequence: 2,
        result: { ok: false, error: "not found", code: "FILE_NOT_FOUND" },
        success: false,
      }),
    );

    expect(selectMessageToolTimeline(target)[0]).toMatchObject({
      success: false,
      status: "failed",
    });
    expect(selectToolTimelineLogs(target)[1]).toMatchObject({
      success: false,
      status: "failed",
      presentation: { tone: "error" },
    });
  });

  it("projects attachment file results by their file name", () => {
    const target = message();
    reduce(target, event({ args: { filePath: "attachment:att-live-file" } }));
    reduce(
      target,
      event({
        eventId: "evt-attachment-result",
        eventType: "tool_call_end",
        sequence: 2,
        result: {
          ok: true,
          path: { view: "attachment", attachmentRef: "attachment:att-live-file" },
          fileName: "report.pdf",
        },
        success: true,
      }),
    );

    expect(selectToolTimelineLogs(target).map((item) => item.text)).toEqual([
      "read_file · attachment:att-live-file",
      "read_file · report.pdf",
    ]);
  });

  it("uses the canonical presentation protocol for patch and native script summaries", () => {
    const target = message({
      toolTimeline: [
        {
          key: "call:patch-summary",
          toolCallId: "patch-summary",
          tool: "patch_file",
          args: { format: "apply_patch", dryRun: true, patch: "*** Begin Patch" },
          call: {
            eventId: "evt-patch-summary",
            sequence: 1,
          },
        },
        {
          key: "call:native-summary",
          toolCallId: "native-summary",
          tool: "execute_native_script",
          args: { inputs: [{ source: "notes.txt" }], arguments: { phase: "probe" } },
          result: {
            ok: true,
            output_file_count: 1,
            output_bytes: 10,
            transferEnvelopes: [{ payload: { attachments: [{ name: "result.txt" }] } }],
          },
          call: { eventId: "evt-native-call", sequence: 2 },
          success: true,
          resultEvent: { eventId: "evt-native-result", sequence: 3 },
        },
      ],
    });

    expect(selectToolTimelineLogs(target).map((item) => item.text)).toEqual([
      "patch_file · apply_patch · dry-run",
      "execute_native_script · 1 input · phase=probe",
      "execute_native_script · result.txt · 10 B",
    ]);
  });

  it("replaces declared risk with the authoritative server-assessed risk", () => {
    const target = message();
    const initialAssessment = createSecurityAssessment({
      toolName: "write_file",
      args: { riskLevel: "low" },
    });
    const raisedAssessment = raiseSecurityAssessment(initialAssessment, {
      source: SECURITY_EVIDENCE_SOURCE.NORMALIZED_RESOURCE,
      riskLevel: "high",
    });
    reduce(
      target,
      event({
        eventId: "evt-risk-call",
        eventType: "tool_call_start",
        sequence: 1,
        tool: "write_file",
        toolCallId: "call-risk",
        args: { filePath: "notes.txt", riskLevel: "low" },
        riskLevel: initialAssessment.effectiveRiskLevel,
        securityAssessment: initialAssessment,
      }),
    );
    reduce(
      target,
      event({
        eventId: "evt-risk-result",
        eventType: "tool_call_end",
        sequence: 2,
        tool: "write_file",
        toolCallId: "call-risk",
        result: fileResult("notes.txt"),
        success: true,
        riskLevel: "high",
        securityAssessment: raisedAssessment,
      }),
    );

    expect(selectToolTimelineLogs(target).map((item) => item.riskLevel)).toEqual(["high", "high"]);
  });

  it("projects search overflow transfer attachments during live tool events", () => {
    const target = message({ sessionId: "session-1", attachments: [] });
    const transferEnvelope = {
      protocol: "noobot.semantic-transfer",
      version: TRANSFER_VERSION,
      transferId: "transfer-search-overflow",
      presentationMessageId: "message-1",
      identity: {
        sessionId: "session-1",
        turnScopeId: "turn-1",
        runId: "run-1",
        producer: { type: "tool", id: "call-1" },
      },
      direction: "output",
      payload: {
        mode: "attachment",
        attachments: [
          {
            identity: {
              attachmentId: "att-search-result",
              sessionId: "session-1",
              attachmentSource: "model",
            },
            role: "primary",
            name: "search.result.txt",
            mimeType: "text/plain",
            size: 1301812,
          },
        ],
      },
      intent: {
        source: "tool",
        reason: "tool_result_overflow",
        scenario: "tool",
        strategy: "tool_result_text",
      },
      meta: {},
    };

    expect(
      reduce(
        target,
        event({
          eventId: "evt-search-overflow",
          eventType: "tool_call_end",
          sequence: 1,
          tool: "search",
          result: { ok: true, overflowed: true },
          success: true,
          transferEnvelopes: [transferEnvelope],
        }),
      ).result,
    ).toBe(MESSAGE_EVENT_REDUCE_RESULT.APPLIED);

    expect(target.transferEnvelopes).toEqual([transferEnvelope]);
    expect(target.attachments).toEqual([
      expect.objectContaining({
        attachmentId: "att-search-result",
        sessionId: "session-1",
        attachmentSource: "model",
        name: "search.result.txt",
        mimeType: "text/plain",
        size: 1301812,
        transferId: "transfer-search-overflow",
      }),
    ]);

    expect(
      reduce(
        target,
        event({
          eventId: "evt-search-final",
          eventType: "authoritative_final_content",
          sequence: 2,
          text: "search complete",
          transferEnvelopes: [transferEnvelope],
        }),
      ).result,
    ).toBe(MESSAGE_EVENT_REDUCE_RESULT.APPLIED);
    expect(target.content).toBe("search complete");
    expect(target.attachments).toEqual([
      expect.objectContaining({
        attachmentId: "att-search-result",
        transferId: "transfer-search-overflow",
      }),
    ]);
  });

  it("projects persisted timeline entry detail through the same selector as live events", () => {
    const target = message({
      toolTimeline: [
        {
          key: "call:call-persisted",
          toolCallId: "call-persisted",
          tool: "execute_script",
          args: { command: "npm test" },
          result: { ok: true, exitCode: 0 },
          call: {
            sequence: 1,
            sequenceScopeId: "source-message-1",
            authority: "authoritative",
            sequenceDomain: "message-event",
            log: { event: "tool_call", type: "tool_call", text: "execute_script" },
          },
          success: true,
          resultEvent: {
            sequence: 2,
            sequenceScopeId: "source-message-1",
            authority: "authoritative",
            sequenceDomain: "message-event",
            log: { event: "tool_result", type: "tool_result", text: "execute_script" },
          },
        },
      ],
    });

    expect(selectToolTimelineLogs(target)).toEqual([
      expect.objectContaining({
        toolCallId: "call-persisted",
        tool: "execute_script",
        args: { command: "npm test" },
        detailText: '{\n  "command": "npm test"\n}',
      }),
      expect.objectContaining({
        toolCallId: "call-persisted",
        tool: "execute_script",
        result: { ok: true, exitCode: 0 },
        detailText: '{\n  "ok": true,\n  "exitCode": 0\n}',
        presentation: { tone: "success" },
      }),
    ]);
  });

  it("returns observable idempotency and stale outcomes", () => {
    const target = message();
    reduce(target, event());
    expect(reduce(target, event()).result).toBe(MESSAGE_EVENT_REDUCE_RESULT.DUPLICATE);
    expect(reduce(target, event({ eventId: "evt-stale", sequence: 1 })).result).toBe(
      MESSAGE_EVENT_REDUCE_RESULT.STALE,
    );
  });

  it("converges streamed deltas and non-streamed final content to the same projection", () => {
    const streamed = message({ pending: true });
    reduce(
      streamed,
      event({ eventId: "evt-1", eventType: "llm_delta", sequence: 1, text: "draft " }),
    );
    reduce(
      streamed,
      event({ eventId: "evt-2", eventType: "llm_delta", sequence: 2, text: "tokens" }),
    );
    reduce(
      streamed,
      event({
        eventId: "evt-3",
        eventType: "authoritative_final_content",
        sequence: 3,
        text: "authoritative final",
      }),
    );

    const nonStreamed = message({ pending: true });
    reduce(
      nonStreamed,
      event({
        eventId: "evt-final",
        eventType: "authoritative_final_content",
        sequence: 1,
        text: "authoritative final",
      }),
    );

    expect(streamed.content).toBe("authoritative final");
    expect(nonStreamed.content).toBe(streamed.content);
    expect(streamed.messageEventState.finalContentSequence).toBe(3);
    expect(nonStreamed.messageEventState.finalContentSequence).toBe(1);
    expect(streamed.hasFirstStreamEvent).toBe(true);
    expect(nonStreamed.hasFirstStreamEvent).toBe(true);
    expect(streamed.pending).toBe(true);
    expect(nonStreamed.pending).toBe(true);
  });

  it("atomically replaces final content, attachments and semantic transfers", () => {
    const target = message({
      content: "draft",
      attachments: [
        {
          identity: { attachmentId: "att-stale", sessionId: "session-1", attachmentSource: "test" },
          attachmentId: "att-stale",
          sessionId: "session-1",
          attachmentSource: "test",
          name: "stale.md",
        },
      ],
      transferEnvelopes: [],
    });
    const attachments = [
      {
        identity: {
          attachmentId: "att-final",
          sessionId: "session-1",
          attachmentSource: "test",
        },
        attachmentId: "att-final",
        sessionId: "session-1",
        attachmentSource: "test",
        name: "final.md",
      },
    ];
    const transferEnvelopes = [
      {
        protocol: "noobot.semantic-transfer",
        version: TRANSFER_VERSION,
        transferId: "transfer-final",
        presentationMessageId: "message-final",
        identity: {
          sessionId: "session-1",
          turnScopeId: "turn-1",
          runId: "run-1",
          producer: { type: "tool", id: "call-final" },
        },
        direction: "output",
        payload: {
          mode: "attachment",
          attachments: [
            {
              identity: {
                attachmentId: "att-final",
                sessionId: "session-1",
                attachmentSource: "test",
              },
              role: "primary",
              name: "final.md",
            },
          ],
        },
        intent: {
          source: "tool",
          reason: "semantic_transfer_tool_result",
          scenario: "tool",
          strategy: "tool_result_text",
        },
        meta: {},
      },
    ];

    expect(
      reduce(
        target,
        event({
          eventId: "evt-final-payload",
          eventType: "authoritative_final_content",
          text: "complete final",
          attachments,
          transferEnvelopes,
        }),
      ).result,
    ).toBe(MESSAGE_EVENT_REDUCE_RESULT.APPLIED);

    expect(target).toMatchObject({ content: "complete final", attachments, transferEnvelopes });
  });

  it("does not project tool implementation paths as completed artifacts", () => {
    const target = message({ pending: true });
    reduce(target, event());
    reduce(
      target,
      event({
        eventId: "evt-tool-end",
        eventType: "tool_call_end",
        sequence: 2,
        result: READ_RESULT,
        success: true,
        writtenFiles: [
          {
            toolName: "write_file",
            resolvedPath: "/workspace/admin/runtime/ops_workdir/write_test.txt",
            fileName: "write_test.txt",
          },
        ],
      }),
    );
    reduce(
      target,
      event({
        eventId: "evt-final",
        eventType: "authoritative_final_content",
        sequence: 3,
        text: "done",
      }),
    );

    expect(target.pending).toBe(true);
    expect(target.hasFirstStreamEvent).toBe(true);
    expect(selectCompletedToolArtifacts(target)).toEqual(
      expect.objectContaining({
        resultCount: 1,
      }),
    );
    expect(selectCompletedToolArtifacts(target)).not.toHaveProperty("writtenFiles");
  });

  function mutationRef(overrides = {}) {
    return {
      mutationId: "mutation-1",
      revision: 1,
      operation: "update",
      locator: { view: "workspace", path: "docs/one.txt" },
      fileName: "one.txt",
      beforeSha256: "a".repeat(64),
      afterSha256: "b".repeat(64),
      size: 3,
      additions: 1,
      deletions: 0,
      snapshot: "available",
      ...overrides,
    };
  }

  it("projects every file mutation from resultEvent.mutationRefs, ignoring result text", () => {
    const first = mutationRef();
    const second = mutationRef({ mutationId: "mutation-2", fileName: "two.txt" });
    expect(
      selectCompletedToolArtifacts({
        toolTimeline: [
          {
            tool: "patch_file",
            toolCallId: "call-patch",
            success: true,
            resultEvent: { eventId: "result-patch", mutationRefs: [first, second] },
            result: JSON.stringify(patchResult("ignored.txt")),
          },
        ],
      }).patchMutations,
    ).toEqual([first, second]);
  });

  it("keeps write and patch mutations in their canonical tool groups", () => {
    const written = mutationRef({ mutationId: "write-1", operation: "create" });
    const patched = mutationRef({ mutationId: "patch-1" });
    const artifacts = selectCompletedToolArtifacts({
      toolTimeline: [
        {
          tool: "write_file",
          result: fileResult("docs/one.txt"),
          success: true,
          resultEvent: { eventId: "result-write", mutationRefs: [written] },
        },
        {
          tool: "patch_file",
          result: patchResult("docs/one.txt"),
          success: true,
          resultEvent: { eventId: "result-patch", mutationRefs: [patched] },
        },
        {
          tool: "read_file",
          result: READ_RESULT,
          success: true,
          resultEvent: { eventId: "result-read" },
        },
      ],
    });

    expect(artifacts.writeMutations).toEqual([written]);
    expect(artifacts.patchMutations).toEqual([patched]);
  });

  it("projects one latest mutation fact for repeated aggregate results", () => {
    const latest = mutationRef({ mutationId: "aggregate-1", revision: 2 });
    const artifacts = selectCompletedToolArtifacts({
      toolTimeline: [
        {
          tool: "patch_file",
          result: patchResult("docs/one.txt"),
          success: true,
          resultEvent: {
            eventId: "result-patch-1",
            mutationRefs: [mutationRef({ mutationId: "aggregate-1" })],
          },
        },
        {
          tool: "patch_file",
          result: patchResult("docs/one.txt"),
          success: true,
          resultEvent: { eventId: "result-patch-2", mutationRefs: [latest] },
        },
      ],
    });

    expect(artifacts.patchMutations).toEqual([latest]);
  });

  it("keeps authoritative final content immutable against later deltas", () => {
    const target = message();
    expect(
      reduce(
        target,
        event({
          eventId: "evt-final",
          eventType: "authoritative_final_content",
          sequence: 1,
          text: "authoritative final",
        }),
      ).result,
    ).toBe(MESSAGE_EVENT_REDUCE_RESULT.APPLIED);

    expect(
      reduce(
        target,
        event({
          eventId: "evt-late-delta",
          eventType: "llm_delta",
          sequence: 2,
          text: " late",
        }),
      ).result,
    ).toBe(MESSAGE_EVENT_REDUCE_RESULT.FINAL_CONTENT_LOCKED);
    expect(target.content).toBe("authoritative final");
    expect(target.messageEventState.finalContentSequence).toBe(1);
    expect(target.messageEventState.lastSequence).toBe(1);
  });

  it("rejects identity conflicts", () => {
    expect(reduce(message({ presentationMessageId: "other" }), event()).result).toBe(
      MESSAGE_EVENT_REDUCE_RESULT.MESSAGE_IDENTITY_CONFLICT,
    );
  });

  it("keeps guidance and model analysis on the same presentation activity timeline", () => {
    const target = message({ presentationMessageId: "presentation-1" });
    expect(
      reduce(
        target,
        event({
          eventId: "evt-guidance-analysis",
          eventType: "thinking",
          activityKind: "guidance_analysis",
          purpose: "guidance",
          pluginFlow: "analysis",
          chain: "auxiliary",
          presentationMessageId: "presentation-1",
          tool: "",
          toolCallId: "",
          args: undefined,
          text: "guidance analysis",
        }),
      ).result,
    ).toBe(MESSAGE_EVENT_REDUCE_RESULT.APPLIED);
    const projected = event({
      eventId: "evt-model-analysis",
      sequence: 2,
      eventType: "model_analysis_delta",
      presentationMessageId: "presentation-1",
      tool: "",
      toolCallId: "",
      args: undefined,
      text: "intermediate model analysis",
    });

    expect(reduce(target, projected).result).toBe(MESSAGE_EVENT_REDUCE_RESULT.APPLIED);
    expect(target.content).toBe("");
    expect(target.activityTimeline).toHaveLength(2);
    expect(selectActivityTimelineLogs(target)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          eventType: "thinking",
          activityKind: "guidance_analysis",
          text: "guidance analysis",
        }),
        expect.objectContaining({
          eventType: "model_analysis_delta",
          text: "intermediate model analysis",
          presentationMessageId: "presentation-1",
        }),
      ]),
    );
  });
});
