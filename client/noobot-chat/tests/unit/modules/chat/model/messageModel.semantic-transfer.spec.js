/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { TRANSFER_VERSION } from "@noobot/semantic-transfer-protocol";
import { describe, expect, it } from "vitest";
import { isReactive, reactive } from "vue";
import { buildViewMessage as buildMessage } from "../../../../../src/modules/chat/model/messageModel.js";

const buildViewMessage = (message, options) =>
  buildMessage(message, { ...options, userId: "admin" });

const envelope = {
  protocol: "noobot.semantic-transfer",
  version: TRANSFER_VERSION,
  transferId: "transfer-model-1",
  presentationMessageId: "message-model-1",
  identity: {
    sessionId: "test-session",
    turnScopeId: "turn-1",
    runId: "run-1",
    producer: { type: "tool", id: "call-1" },
  },
  direction: "output",
  payload: {
    mode: "attachment",
    attachments: [
      {
        identity: { attachmentId: "att-1", sessionId: "test-session", attachmentSource: "test" },
        role: "primary",
        name: "report.md",
        mimeType: "text/markdown",
      },
    ],
  },
  intent: {
    source: "tool",
    reason: "semantic_transfer_tool_result",
    scenario: "tool",
    strategy: "tool_result_text",
  },
  meta: { persisted: true },
};

describe("messageModel attachments and semantic transfer", () => {
  it("owns immutable transfer snapshots that remain unproxied in reactive message state", () => {
    const input = structuredClone(envelope);
    const message = reactive(
      buildViewMessage(
        {
          ts: "2026-01-01T00:00:00.000Z",
          role: "assistant",
          content: "done",
          transferEnvelopes: [input],
        },
        { sessionId: "s1" },
      ),
    );
    input.payload.attachments[0].name = "changed externally";
    expect(message.transferEnvelopes[0].payload.attachments[0].name).toBe("report.md");
    expect(isReactive(message.transferEnvelopes[0])).toBe(false);
    expect(isReactive(message.transferEnvelopes[0].payload.attachments)).toBe(false);
    expect(() => {
      message.transferEnvelopes[0].meta.persisted = false;
    }).toThrow(TypeError);
  });

  it("preserves the attachment protocol identity independently from its owning message", () => {
    const message = buildViewMessage(
      {
        ts: "2026-01-01T00:00:00.000Z",
        role: "user",
        content: "",
        sessionId: "session-1",
        attachments: [
          {
            attachmentId: "source-att",
            sessionId: "session-1",
            attachmentSource: "user",
            name: "source.docx",
            mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          },
        ],
      },
      { sessionId: "session-1" },
    );

    expect(message.attachments[0]).toMatchObject({
      attachmentId: "source-att",
      sessionId: "session-1",
      attachmentSource: "user",
    });
  });

  it("projects ordinary attachments independently from semantic transfer envelopes", () => {
    const message = buildViewMessage(
      {
        ts: "2026-01-01T00:00:00.000Z",
        role: "assistant",
        content: "done",
        attachments: [
          {
            attachmentId: "ordinary-1",
            sessionId: "s1",
            attachmentSource: "test",
            name: "input.md",
            mimeType: "text/plain",
          },
        ],
        transferEnvelopes: [envelope],
      },
      { sessionId: "s1" },
    );
    expect(message.transferEnvelopes).toHaveLength(1);
    expect(message.attachments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ attachmentId: "ordinary-1", name: "input.md" }),
        expect.objectContaining({ attachmentId: "att-1", name: "report.md" }),
      ]),
    );
  });

  it("restores V2 transfer attachment identity after refresh", () => {
    const message = buildViewMessage(
      {
        ts: "2026-01-01T00:00:00.000Z",
        role: "assistant",
        content: "done after refresh",
        transferEnvelopes: [envelope],
      },
      { sessionId: "s1" },
    );
    expect(message.attachments).toEqual([
      expect.objectContaining({
        attachmentId: "att-1",
        name: "report.md",
        sessionId: "test-session",
      }),
    ]);
  });

  it("rejects path-based transfer payloads without rebuilding an attachment", () => {
    expect(() =>
      buildViewMessage(
        {
          ts: "2026-01-01T00:00:00.000Z",
          role: "assistant",
          content: "done",
          transferEnvelopes: [{ ...envelope, filePath: "/legacy/result.md" }],
        },
        { sessionId: "s1" },
      ),
    ).toThrow("invalid_transfer_envelope:forbidden_path_field:envelope.filePath");
  });

  it("preserves canonical parsed-result relations without creating derived fields", () => {
    const message = buildViewMessage(
      {
        ts: "2026-01-01T00:00:00.000Z",
        role: "user",
        content: "source",
        attachments: [
          {
            attachmentId: "src-1",
            sessionId: "s1",
            attachmentSource: "test",
            name: "source.pdf",
            mimeType: "application/pdf",
            relations: [
              {
                relationType: "parsed_result",
                sourceIdentity: {
                  attachmentId: "src-1",
                  sessionId: "s1",
                  attachmentSource: "test",
                },
                targetIdentity: {
                  attachmentId: "parsed-1",
                  sessionId: "s1",
                  attachmentSource: "test",
                },
                name: "source.md",
                mimeType: "text/markdown",
                createdAt: "2026-08-16T00:00:00.000Z",
              },
            ],
          },
        ],
      },
      { sessionId: "s1", userId: "admin" },
    );

    expect(message.attachments).toHaveLength(1);
    expect(message.attachments[0]).toMatchObject({
      attachmentId: "src-1",
      relations: [
        expect.objectContaining({
          relationType: "parsed_result",
          targetIdentity: { attachmentId: "parsed-1", sessionId: "s1", attachmentSource: "test" },
        }),
      ],
    });
  });

  it("builds attachment access from the canonical stable identity", () => {
    const message = buildViewMessage(
      {
        ts: "2026-01-01T00:00:00.000Z",
        role: "assistant",
        content: "generated file",
        attachments: [
          {
            attachmentId: "att-1",
            name: "result.md",
            sessionId: "session-1",
            attachmentSource: "model",
          },
        ],
      },
      { sessionId: "s1", userId: "admin" },
    );

    expect(message.attachments[0]).toMatchObject({
      attachmentId: "att-1",
      sessionId: "session-1",
      attachmentSource: "model",
    });
    expect(message.attachments[0].url).toBe(
      "/api/internal/attachment/admin/att-1?sessionId=session-1&attachmentSource=model",
    );
  });

  it("keeps canonical attachments after refresh", () => {
    const message = buildViewMessage(
      {
        ts: "2026-01-01T00:00:00.000Z",
        role: "user",
        content: "source",
        attachments: [
          {
            attachmentId: "attachment-1",
            sessionId: "s1",
            attachmentSource: "test",
            name: "source.pdf",
          },
        ],
      },
      { sessionId: "s1" },
    );

    expect(message.attachments).toHaveLength(1);
    expect(message.attachments[0]).toMatchObject({
      attachmentId: "attachment-1",
      name: "source.pdf",
    });
  });

  it("does not restore attachment metadata from legacy snake_case attachment_metas", () => {
    const message = buildViewMessage(
      {
        ts: "2026-01-01T00:00:00.000Z",
        role: "user",
        content: "source",
        attachment_metas: [
          {
            attachmentId: "snake-1",
            sessionId: "s1",
            attachmentSource: "test",
            name: "snake.pdf",
          },
        ],
      },
      { sessionId: "s1" },
    );

    expect(message.attachments).toEqual([]);
  });
});
