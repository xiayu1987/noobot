/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { validateEventEnvelope } from "@noobot/event-protocol";
import { MESSAGE_EVENT_TYPE, MESSAGE_RUNTIME_PRODUCER } from "@noobot/event-protocol/message-event";
import { buildThinkingDetailPagePayload } from "@noobot/event-protocol/thinking-detail-projection";
import { prepareThinkingDetailPageTransition } from "@noobot/session-protocol/message-read-budget";
import { readApiResponseEnvelope } from "@noobot/shared/request-error";
import { SessionTurnPersister } from "../../../agent/src/bot/execution/turn-persister.js";
import { getSessionThinkingDetailApi } from "../../../client/noobot-chat/src/infrastructure/api/chat/chatApi.js";
import { createMessageEventState } from "../../../client/noobot-chat/src/modules/chat/model/messageEventState.js";
import { selectLatestThinkingDetailFacts } from "../../../client/noobot-chat/src/modules/chat/model/thinkingDetailCount.js";
import {
  dispatchTurnEnvelope,
  TURN_PROJECTION_SOURCE,
} from "../../../client/noobot-chat/src/modules/chat/runtime/engine/turnProjectionStore.js";
import {
  AUTHORITY_EVENT_CONSUMER,
  createAuthorityEventDispatcher,
} from "../../ws/chat-websocket/authority-event-dispatcher.js";
import {
  committedAt,
  createPartitionBotFixture,
  firstSend,
  identity,
} from "../partition-bot-assembly.test-helpers.js";
import { createSessionApp, withTestServer } from "./session-routes.helpers.js";

test("live delivery advances the authoritative thinking count without changing a retained HTTP page", async (t) => {
  const { service, access } = await createPartitionBotFixture(t);
  const { bot } = await service.rebuildRuntimeConfig();
  const first = firstSend();
  const { dialogProcessId } = await bot.session.applyTurnLifecycleEvent(first);
  const { turnScopeId, presentationMessageId, executionId, commandId } = first;
  const turn = { ...identity, dialogProcessId, turnScopeId, presentationMessageId };
  const messages = [
    {
      ...turn,
      role: "assistant",
      type: "message",
      messageUid: "assistant-count",
      modelMessageId: "model-count",
      chatPresentation: true,
      content: "answer",
      ts: committedAt,
    },
  ];
  const persister = new SessionTurnPersister({ session: bot.session, now: () => committedAt });
  await persister.appendAgentMessages({
    ...turn,
    messages,
    changes: { messages, messageContentAppends: [], messageMetadataUpdates: [] },
  });
  const commitTool = (toolCallId) =>
    bot.session.commitMessageEvent({
      ...identity,
      turnScopeId,
      executionId,
      commandId,
      correlationId: turnScopeId,
      producer: MESSAGE_RUNTIME_PRODUCER,
      payload: {
        eventType: MESSAGE_EVENT_TYPE.TOOL_CALL_START,
        presentationMessageId,
        dialogProcessId,
        parentSessionId: "",
        toolCallId,
        tool: "read_file",
        args: { filePath: "example.txt" },
      },
    });
  const targetMessage = { ...turn, messageEventState: createMessageEventState() };
  const delivered = new Map();
  const dispatch = createAuthorityEventDispatcher({
    runNewOperation: (operation) => access.runNewOperation(operation),
    resolveBot: () => bot,
    consumerId: AUTHORITY_EVENT_CONSUMER.WEBSOCKET,
    sendEvent(_type, wire) {
      const envelope = JSON.parse(JSON.stringify(wire));
      assert.equal(validateEventEnvelope(envelope).valid, true);
      if (envelope.payload.eventType === MESSAGE_EVENT_TYPE.TOOL_CALL_START) {
        const observation = dispatchTurnEnvelope({
          targetMessage,
          envelope,
          source: TURN_PROJECTION_SOURCE.NORMAL_LIVE,
        });
        assert.equal(observation.applied, true);
        delivered.set(envelope.identity.eventId, envelope.ordering);
      }
      return true;
    },
  });
  const app = createSessionApp({ bot: { session: bot.session } });
  await withTestServer(app, async (baseUrl) => {
    const fetcher = (path, options) => fetch(`${baseUrl}${path.slice("/api".length)}`, options);
    const read = async (cursor, previous) => {
      const selection = { ...turn, cursor, limit: 1 };
      const response = await getSessionThinkingDetailApi(selection, { fetcher });
      const validate = prepareThinkingDetailPageTransition(selection, previous);
      return buildThinkingDetailPagePayload(
        validate(await readApiResponseEnvelope(response)),
        selection,
      );
    };

    const { envelope: firstTool } = await commitTool("first-tool");
    const head = await read(null, null);
    assert.ok(head.page.nextCursor);
    assert.equal(head.page.thinkingDetailCount, 1);
    assert.equal((await dispatch(identity)).dispatched, true);
    assert.equal(delivered.get(firstTool.identity.eventId).thinkingDetailCount, 1);
    assert.equal(targetMessage.thinkingDetailGeneration, head.page.generation);

    const { envelope: secondTool } = await commitTool("second-tool");
    assert.equal((await dispatch(identity)).dispatched, true);
    const live = delivered.get(secondTool.identity.eventId);
    assert.equal(live.thinkingDetailCount, 2);
    assert.ok(live.thinkingDetailGeneration > head.page.generation);

    const tail = await read(head.page.nextCursor, head.page);
    assert.equal(tail.page.nextCursor, null);
    assert.equal(tail.messageItem.thinkingDetailGeneration, head.page.generation);
    assert.equal(tail.messageItem.thinkingDetailCount, 1);
    assert.deepEqual(selectLatestThinkingDetailFacts(targetMessage, tail.messageItem), {
      thinkingDetailCount: 2,
      thinkingDetailGeneration: live.thinkingDetailGeneration,
    });
  });
});
