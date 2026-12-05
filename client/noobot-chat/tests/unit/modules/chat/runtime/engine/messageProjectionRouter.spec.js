/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setTransportDiagnosticsLogSink } from "../../../../../../src/modules/debug/loggers/transportDiagnosticsLogger.js";
import { routeMessageProjectionEvent } from "../../../../../../src/modules/chat/runtime/engine/messageProjectionRouter.js";
import { canonicalMessageEvent } from "../../helpers/messageEventFixture.js";
import { buildViewMessage } from "../../../../../../src/modules/chat/model/messageModel.js";
import { EVENT_FAMILY } from "@noobot/event-protocol";

const finalEvent = (overrides = {}) =>
  canonicalMessageEvent({
    eventId: "event-final-1",
    eventType: "authoritative_final_content",
    sessionId: "session-1",
    presentationMessageId: "assistant-message-1",
    dialogProcessId: "dialog-1",
    turnScopeId: "turn-1",
    sequence: 1,
    occurredAt: "2026-07-28T16:00:00.000Z",
    text: "final answer",
    ...overrides,
  });

function contextFor(messages, logSessionEvent = vi.fn()) {
  return {
    channelSessionId: "session-1",
    findMessagesByPresentationId(sessionId, presentationMessageId) {
      return messages.filter(
        (message) =>
          message.sessionId === sessionId &&
          message.presentationMessageId === presentationMessageId,
      );
    },
    materializeTurnPresentation: vi.fn(),
    reduceSubSessionMessageEvent: vi.fn(),
    logSessionEvent,
    navigateOnFirstResponseOnce: vi.fn(),
  };
}

describe("live canonical message projection", () => {
  let diagnostics = [];
  beforeEach(() => {
    diagnostics = [];
    setTransportDiagnosticsLogSink({
      isEnabled: (type) => type === "transport-diagnostics",
      debug: (_debugType, factory) => diagnostics.push(factory()) > 0,
    });
  });
  afterEach(() => setTransportDiagnosticsLogSink(null));

  it("leaves non message timeline families to later routes without diagnostics", () => {
    const logSessionEvent = vi.fn();

    expect(routeMessageProjectionEvent(null, "", contextFor([], logSessionEvent))).toBe(false);

    expect(logSessionEvent).not.toHaveBeenCalled();
    expect(diagnostics).toHaveLength(0);
  });

  it("rejects a split presentation identity without creating a second assistant entity", () => {
    const messages = [
      buildViewMessage(
        {
          presentationMessageId: "assistant-message-1",
          sessionId: "session-1",
          turnScopeId: "turn-1",
          ts: "2026-01-01T00:00:00.000Z",
          role: "assistant",
          content: "",
        },
        { sessionId: "session-1" },
      ),
    ];
    const logSessionEvent = vi.fn();
    const mismatched = finalEvent({
      eventId: "event-split-identity",
      presentationMessageId: "unexpected-assistant-message",
    });

    expect(
      routeMessageProjectionEvent(
        mismatched,
        EVENT_FAMILY.MESSAGE_TIMELINE,
        contextFor(messages, logSessionEvent),
      ),
    ).toBe(true);

    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      presentationMessageId: "assistant-message-1",
      content: "",
    });
    expect(logSessionEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "frontend.messageEvent.reduced",
        level: "warn",
        data: expect.objectContaining({
          presentationMessageId: "unexpected-assistant-message",
          reductions: [],
          target: { found: false },
        }),
      }),
    );
  });

  it("does not project a child authority message into the root channel Session", () => {
    const messages = [
      buildViewMessage(
        {
          presentationMessageId: "assistant-message-1",
          sessionId: "session-1",
          turnScopeId: "turn-1",
          ts: "2026-01-01T00:00:00.000Z",
          role: "assistant",
          content: "",
        },
        { sessionId: "session-1" },
      ),
    ];
    const logSessionEvent = vi.fn();
    const childEvent = finalEvent({
      eventId: "child-event",
      sessionId: "child-session",
      turnScopeId: "child-turn",
    });

    expect(
      routeMessageProjectionEvent(
        childEvent,
        EVENT_FAMILY.MESSAGE_TIMELINE,
        contextFor(messages, logSessionEvent),
      ),
    ).toBe(true);

    expect(messages[0].content).toBe("");
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        event: "frontend.messageEvent.routeEvaluated",
        data: expect.objectContaining({ ownedByChannel: false }),
      }),
    );
    expect(diagnostics.map(({ event }) => event)).not.toContain(
      "frontend.messageEvent.presentationMaterialized",
    );
    expect(logSessionEvent).not.toHaveBeenCalled();
  });

  it("projects live tool events and final content over a retained message with unloaded content", () => {
    const message = buildViewMessage(
      {
        messageUid: "retained-assistant-1",
        presentationMessageId: "assistant-message-1",
        turnScopeId: "turn-1",
        dialogProcessId: "dialog-1",
        ts: "2026-01-01T00:00:00.000Z",
        role: "assistant",
        contentReference: "fixture-content-0",
        contentPreview: "preview",
        contentBytes: 9,
      },
      { sessionId: "session-1" },
    );
    const context = contextFor([message]);
    const toolEvent = canonicalMessageEvent({
      presentationMessageId: message.presentationMessageId,
    });

    expect(message).toMatchObject({ content: null, contentState: "unloaded" });
    expect(routeMessageProjectionEvent(toolEvent, EVENT_FAMILY.MESSAGE_TIMELINE, context)).toBe(
      true,
    );
    expect(message).toMatchObject({
      content: null,
      contentState: "unloaded",
      toolTimeline: [{ toolCallId: "call-1" }],
      messageEventState: { lastSequence: 1 },
    });
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        event: "frontend.messageEvent.reduced",
        data: expect.objectContaining({
          eventId: toolEvent.identity.eventId,
          target: expect.objectContaining({ found: true, contentLength: null }),
        }),
      }),
    );

    expect(
      routeMessageProjectionEvent(
        finalEvent({ sequence: 2 }),
        EVENT_FAMILY.MESSAGE_TIMELINE,
        context,
      ),
    ).toBe(true);
    expect(message.content).toBe("final answer");
    expect(message.messageEventState.lastSequence).toBe(2);
    expect(context.logSessionEvent).not.toHaveBeenCalled();
  });

  it("keeps a single canonical entity after live completion", () => {
    const messages = [
      buildViewMessage(
        {
          presentationMessageId: "assistant-message-1",
          sessionId: "session-1",
          turnScopeId: "turn-1",
          ts: "2026-01-01T00:00:00.000Z",
          role: "assistant",
          content: "",
        },
        { sessionId: "session-1" },
      ),
    ];
    const context = contextFor(messages);

    expect(routeMessageProjectionEvent(finalEvent(), EVENT_FAMILY.MESSAGE_TIMELINE, context)).toBe(
      true,
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      presentationMessageId: "assistant-message-1",
      content: "final answer",
    });
    expect(context.logSessionEvent).not.toHaveBeenCalled();
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        event: "frontend.messageEvent.targetResolved",
        data: expect.objectContaining({
          eventId: "event-final-1",
          target: expect.objectContaining({ found: true, contentLength: 0 }),
        }),
      }),
    );
    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        event: "frontend.messageEvent.reduced",
        data: expect.objectContaining({
          reductions: [{ result: "applied", errors: undefined }],
          target: expect.objectContaining({ found: true, contentLength: 12 }),
        }),
      }),
    );
  });
});
