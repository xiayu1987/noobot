/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomBytes } from "node:crypto";
import { createEventEnvelope, EVENT_FAMILY, getEventFamily } from "@noobot/event-protocol";
import { MESSAGE_EVENT_TYPE } from "@noobot/event-protocol/message-event";
import { createUserInterjectionContentFact } from "@noobot/event-protocol/thinking-detail-content";
import {
  committedAt,
  createMessageCase,
  message,
  openTestMessages,
  prepare,
  scope,
} from "./partition-session-messages.test-helpers.js";

export async function fixture(context, { editable = false, ...options } = {}) {
  const fixture = await createMessageCase(context, { transactionBytes: 16 * 1024 }, options);
  const { journal, sessionId } = fixture;
  const messages = openTestMessages(journal, sessionId);
  const source = message(sessionId, "answer");
  const initialMessages = [source];
  if (editable) {
    const {
      modelMessageId: _model,
      presentationMessageId: _presentation,
      ...fields
    } = message(sessionId, "natural");
    initialMessages.unshift({
      ...fields,
      role: "user",
      userMessageId: "natural-user",
      messageOrigin: "natural",
    });
  }
  await messages.commit(
    await prepare(journal, messages, "seed", {
      messages: initialMessages,
      turnTransition: {
        ...scope,
        sessionId,
        commandId: "accept",
        causationId: "accept",
        eventType: "turn.action_accepted",
        phase: "action",
        action: "send",
        presentationMessageId: source.presentationMessageId,
        executionId: "agent:turn-1",
        executionKind: "agent",
        rootExecutionId: "agent:turn-1",
      },
    }),
  );
  let sequence = 0;
  async function append(payload, ordering = {}) {
    sequence += 1;
    const commandId = `event-${sequence}`;
    const envelope = createEventEnvelope({
      family: EVENT_FAMILY.MESSAGE_TIMELINE,
      schemaVersion: getEventFamily(EVENT_FAMILY.MESSAGE_TIMELINE).schemaVersion,
      identity: {
        eventId: commandId,
        eventType: "message_event",
        sessionId,
        turnScopeId: scope.turnScopeId,
      },
      causality: { commandId, causationId: commandId },
      ordering: {
        domain: "message-event",
        scopeId: source.presentationMessageId,
        sequence,
        ...ordering,
      },
      producer: { type: "agent", id: "test" },
      occurredAt: committedAt,
      payload: {
        ...scope,
        presentationMessageId: ordering.scopeId ?? source.presentationMessageId,
        ...payload,
      },
    });
    await messages.commit(
      await prepare(journal, messages, commandId, {
        artifactEvents: [{ eventId: commandId, envelope, committedAt, deliveries: {} }],
      }),
    );
    return envelope;
  }
  const interject = async (text) => {
    const contentFact = createUserInterjectionContentFact({
      ...scope,
      sessionId,
      messageUid: `interjection-${sequence + 1}`,
      presentationMessageId: source.presentationMessageId,
      message: text,
      receivedAt: committedAt,
      sequence: sequence + 1,
    });
    await append({ eventType: MESSAGE_EVENT_TYPE.USER_INTERJECTION, contentFact });
    return contentFact;
  };
  const appendLargeEvents = async () => {
    const ids = [];
    for (let index = 0; index < 12; index += 1) {
      const toolCallId = `call-${sequence + 1}`;
      ids.push(toolCallId);
      await append({
        eventType: MESSAGE_EVENT_TYPE.TOOL_CALL_START,
        toolCallId,
        tool: "read_file",
        args: { padding: randomBytes(2000).toString("hex") },
      });
      await append({
        eventType: MESSAGE_EVENT_TYPE.TOOL_CALL_END,
        toolCallId,
        tool: "read_file",
        success: true,
        durationMs: 1,
        result: JSON.stringify({
          ok: true,
          path: { view: "workspace", path: `${toolCallId}.txt` },
        }),
      });
    }
    return ids;
  };
  const analysis = (kind, text, ordering) =>
    append(
      {
        eventType:
          kind === "guidance_analysis"
            ? MESSAGE_EVENT_TYPE.THINKING
            : MESSAGE_EVENT_TYPE.MODEL_ANALYSIS,
        activityId: `analysis-${sequence + 1}`,
        activityKind: kind,
        text,
      },
      ordering,
    );
  return { ...fixture, append, interject, appendLargeEvents, analysis, messages, source };
}
