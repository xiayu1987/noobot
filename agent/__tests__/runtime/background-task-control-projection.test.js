/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createModelContext } from "@noobot/context-protocol";
import { MESSAGE_ORIGIN } from "@noobot/session-protocol";
import { CONTEXT_INJECTED_MESSAGE_TYPE as type } from "@noobot/context-protocol/policy/injected-message";
import {
  projectSessionRecordToContextMessage,
  projectContextMessageToSessionRecord,
} from "@noobot/context-protocol/message/session-projection";
import { buildHistoryMessages } from "../../src/context/assembly/message-builder/history.js";
import { appendTurnRuntimeInjectedMessage } from "../../src/runtime/turn/turn-context-message-appender.js";
import { appendTaskControls } from "../../src/runtime/tool-tasks/task-controls.js";
import { createCurrentTurnMessagesStore } from "../../src/runtime/turn/current-turn-ledger.js";
import { createTestRuntimeContext } from "../helpers/test-runtime-context.js";

test("overdue controls follow user metadata across projection, restoration and retries", () => {
  const runtime = createTestRuntimeContext();
  const { dialogProcessId, turnScopeId } = runtime.systemRuntime;
  const user = {
    messageUid: "task-user-message",
    role: "user",
    content: "continue",
    messageOrigin: MESSAGE_ORIGIN.NATURAL,
    dialogProcessId,
    turnScopeId,
  };
  runtime.currentTurnMessages.push(user);
  runtime.activeMessageContext = createModelContext({
    activeTurnIdentity: { dialogProcessId, turnScopeId },
    messageBlocks: {
      system: [],
      history: [],
      incremental: buildHistoryMessages({
        effectiveHistoryMessages: [projectSessionRecordToContextMessage(user)],
        runtime,
      }),
    },
  });
  appendTurnRuntimeInjectedMessage({
    runtime,
    internalType: type.TASK_CHECK_PROMPT,
    content: "another control",
  });
  const control = {
    internalType: type.BACKGROUND_TASKS_OVERDUE,
    taskControlKey: `${type.BACKGROUND_TASKS_OVERDUE}:${user.messageUid}`,
    taskControlUserMessageUid: user.messageUid,
    content: "one overdue task",
  };
  appendTaskControls(runtime, [control]);
  const projected = runtime.activeMessageContext.messages;
  assert.equal(projected[1].additional_kwargs.sourceMessageUid, user.messageUid);
  assert.equal(projected[2].additional_kwargs.taskControlKey, control.taskControlKey);
  assert.equal(projected[3].content, "another control");
  appendTaskControls(runtime, [control]);
  assert.equal(projected.length, 4);

  const records = runtime.currentTurnMessages.toArray();
  const restored = buildHistoryMessages({
    effectiveHistoryMessages: records.map(projectSessionRecordToContextMessage),
    runtime,
  });
  assert.deepEqual(
    restored.map((item) => item.content),
    projected.map((item) => item.content),
  );
  const reminder = projectContextMessageToSessionRecord(restored[2]);
  assert.equal(reminder.taskControlKey, control.taskControlKey);
  assert.equal(reminder.taskControlUserMessageUid, user.messageUid);
  runtime.currentTurnMessages = createCurrentTurnMessagesStore();
  for (const record of records) runtime.currentTurnMessages.push(record);
  appendTaskControls(runtime, [control], () => assert.fail("restored reminder must not repeat"));
});
