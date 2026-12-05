/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { openPartitionSessionReader } from "../../src/session/partition-storage/partition-session-reader.js";
import { PartitionSessionTransactions } from "../../src/session/partition-storage/partition-session-transactions.js";
import { readPartitionDisplayPresentations } from "../../src/session/partition-storage/partition-display-publication.js";
import {
  createMessageCase,
  openTestMessages,
  message,
  prepare,
} from "./partition-session-messages.test-helpers.js";

for (const anchor of ["assistant", "user", "lifecycle", "completed-user", "completed-lifecycle"]) {
  test(`presentation lookup reads the published ${anchor} anchor in its retained snapshot`, async (t) => {
    const { journal, sessionId } = await createMessageCase(t, {});
    const repository = openTestMessages(journal, sessionId);
    const scope = { turnScopeId: "turn-1", dialogProcessId: "dialog-1" };
    let sources = [];
    const answer = message(sessionId, "answer");
    if (anchor === "assistant") {
      sources = [
        {
          ...answer,
          messageUid: "first",
          modelMessageId: "first-model",
          type: "intermediate",
          activityTimeline: [
            {
              eventId: "analysis-1",
              eventType: "model_analysis_delta",
              activityId: "analysis-1",
              activityKind: "model_analysis",
              text: "analysis",
              sequence: 1,
              sequenceScopeId: "turn-1",
              sequenceDomain: "message",
              authority: "authoritative",
              timestamp: answer.ts,
              sessionId,
              ...scope,
              presentationMessageId: answer.presentationMessageId,
            },
          ],
        },
        answer,
      ];
    }
    if (anchor === "user" || anchor === "completed-user") {
      const { modelMessageId, presentationMessageId, ...fields } = message(sessionId, "user");
      sources = [{ ...fields, role: "user", userMessageId: "user-id", messageOrigin: "natural" }];
    }
    await repository.commit(
      await prepare(journal, repository, "start", {
        messages: sources,
        turnTransition: {
          ...scope,
          sessionId,
          commandId: "start",
          causationId: "start",
          eventType: "turn.action_accepted",
          phase: "action",
          action: "send",
          presentationMessageId: answer.presentationMessageId,
          executionId: "agent:turn-1",
          executionKind: "agent",
          rootExecutionId: "agent:turn-1",
        },
      }),
    );
    const terminalTransitions =
      anchor === "user" || anchor === "lifecycle"
        ? [
            ["turn.processing_started", "processing", {}],
            [
              "turn.failed",
              "processing",
              {
                failure: { code: "test_failure", message: "test failure", retryable: false },
                terminalStatus: { command: "error", description: "test failure" },
              },
            ],
          ]
        : [
            ["turn.processing_started", "processing", {}],
            ["turn.processing_completed", "completion", { completionCommitId: "completed" }],
            [
              "turn.completed",
              "completion",
              { commandId: "completed", terminalStatus: { command: "completed" } },
            ],
          ];
    for (const [eventType, phase, extra] of terminalTransitions) {
      const result = await repository.commit(
        await prepare(journal, repository, eventType, {
          turnTransition: {
            ...scope,
            sessionId,
            commandId: eventType,
            causationId: eventType,
            eventType,
            phase,
            ...extra,
          },
        }),
      );
      assert.equal(result.result.turnTransition.applied, true, JSON.stringify(result));
      assert.equal(result.result.turnTransition.turn.turnScopeId, scope.turnScopeId);
      assert.equal(
        result.result.turnTransition.committedEvent.envelope.payload.eventType,
        eventType,
      );
    }
    const next = { turnScopeId: "turn-2", dialogProcessId: "dialog-2" };
    const nextResult = await repository.commit(
      await prepare(journal, repository, "next", {
        messages: [],
        turnTransition: {
          ...next,
          sessionId,
          commandId: "next",
          causationId: "next",
          eventType: "turn.action_accepted",
          phase: "action",
          action: "send",
          presentationMessageId: "presentation-next",
          executionId: "agent:turn-2",
          executionKind: "agent",
          rootExecutionId: "agent:turn-2",
        },
      }),
    );
    assert.equal(nextResult.result.turnTransition.applied, true, JSON.stringify(nextResult));
    assert.equal(nextResult.result.turnTransition.turn.turnScopeId, next.turnScopeId);
    await using reader = await openPartitionSessionReader({
      journal,
      sessionId,
      parentSessionId: "",
    });
    const start = await reader.readDisplayPage({
      cursor: null,
      direction: "backward",
      limit: 1,
      maxBytes: 16384,
    });
    const lifecycle = await reader.readLifecycleSource({
      terminalLimit: 10,
      reconcileTurnScopeIds: [scope.turnScopeId],
    });
    assert.equal(
      start.messages[0].turnScopeId,
      next.turnScopeId,
      JSON.stringify({ start, lifecycle }),
    );
    assert.equal(lifecycle.turnLifecycle.activeTurnScopeId, next.turnScopeId);
    assert.equal(
      start.messages.some((row) => row.turnScopeId === scope.turnScopeId),
      false,
    );
    const page = await reader.readDisplayPage({
      cursor: null,
      direction: "backward",
      limit: 10,
      maxBytes: 16384,
    });
    const expected = page.messages.find(
      (row) => row.role === "assistant" && row.turnScopeId === scope.turnScopeId,
    );
    const rows = await reader.readDisplayPresentations([scope.turnScopeId]);
    if (anchor.startsWith("completed-")) {
      assert.equal(expected, undefined);
      assert.deepEqual(rows, []);
    } else {
      assert.equal(rows.length, 1);
      assert.deepEqual(rows[0].message, expected);
      assert.equal(rows[0].message.turnPlaceholder === true, anchor !== "assistant");
      if (anchor === "assistant") assert.equal(rows[0].message.messageUid, "answer");
    }
    const lookups = [];
    const transactions = new PartitionSessionTransactions(journal, {
      sessionId,
      parentSessionId: "",
    });
    const direct = await journal.usingSnapshot((snapshot) =>
      transactions.read(snapshot, (read, { parentSessionId }, { aggregateVersion }) =>
        readPartitionDisplayPresentations(
          (query) => {
            lookups.push(...query.keys);
            return read(query);
          },
          { journal, snapshot, parentSessionId, aggregateVersion },
          [scope.turnScopeId],
        ),
      ),
    );
    assert.deepEqual(direct, rows);
    assert.equal(
      lookups.some((key) => key.startsWith("display:order:")),
      false,
      "point lookup must not scan display order pages",
    );
    assert.deepEqual(await reader.readDisplayPresentations(["missing"]), []);
    await assert.rejects(
      reader.readDisplayPresentations([scope.turnScopeId, scope.turnScopeId]),
      TypeError,
    );
  });
}
