/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { test, expect } from "../fixtures/noobot.fixture.js";
import {
  selectPlugins,
  sendMessage,
  stopActiveTurn,
  waitForNaturalCompletion,
} from "../helpers/browser-actions.js";
import {
  modelInvocationTraces,
  readSessionExecutionEventTree,
  readSnapshots,
  waitForSessionExecutionEventTree,
} from "../helpers/persistence-audit.js";
import { isMainAgentModelInvocation } from "../helpers/model-message-assertions.js";
import {
  assertSerializedModelMessageSnapshot,
  assertSnapshotRecoveryInModelInput,
} from "../helpers/snapshot-assertions.js";
import {
  assertContinuation,
  commandsForSession,
  waitForCommand,
  waitForLifecycle,
} from "../helpers/scenario-assertions.js";
import { toolEventsForTurn } from "../helpers/thinking-tool-assertions.js";
import { uniquePrompt } from "../helpers/turn-scenarios.js";
import { PROTOCOL_TIMEOUTS } from "../helpers/protocol-timeouts.js";

function firstMainTraceForTurn(records = [], turnScopeId = "") {
  return modelInvocationTraces(records)
    .filter((record) => record.turnScopeId === turnScopeId && isMainAgentModelInvocation(record))
    .sort(
      (left, right) =>
        Number(left.data?.invocationSequence || 0) - Number(right.data?.invocationSequence || 0),
    )[0];
}

function assertToolSchedule(events, commands) {
  const starts = events.filter(({ event }) => event === "tool_call_start");
  expect(starts).toHaveLength(commands.length);
  for (const { data } of starts) {
    expect(data.tool).toBe("execute_script");
    expect(data.modelMessageId).toMatch(/\S/);
  }
  const responses = new Set(starts.map(({ data }) => data.modelMessageId));
  const actual = starts.map(({ data }) => data.args.command);
  if (responses.size === 1) {
    expect(events.slice(0, commands.length)).toEqual(starts);
    expect(actual.sort()).toEqual([...commands].sort());
    return "parallel";
  }
  expect(responses.size, "serial calls require distinct model responses").toBe(commands.length);
  expect(actual).toEqual(commands);
  for (const [index, start] of starts.entries()) {
    expect(events[index * 2]).toBe(start);
    expect(events[index * 2 + 1]).toMatchObject({
      event: "tool_call_end",
      data: { toolCallId: start.data.toolCallId, success: index < commands.length - 1 },
    });
  }
  return "serial";
}

test("@full PBE-045 并行或串行工具停止时结果完整进入快照并由 Continue 恢复", async ({
  noobot,
  protocolCapture,
}, testInfo) => {
  test.setTimeout(PROTOCOL_TIMEOUTS.model * 2 + PROTOCOL_TIMEOUTS.audit);
  await selectPlugins(noobot.page, []);

  const commands = [
    `node -e "setTimeout(()=>console.log(JSON.stringify({slot:1,ok:true})),300)"`,
    `node -e "setTimeout(()=>console.log(JSON.stringify({slot:2,ok:true})),500)"`,
    `node -e "setTimeout(()=>console.log(JSON.stringify({slot:3,ok:true})),700)"`,
    `node -e "setTimeout(()=>console.log(JSON.stringify({slot:4,ok:true})),30000)"`,
  ];
  await sendMessage(
    noobot.page,
    uniquePrompt(
      testInfo,
      [
        `以下 ${commands.length} 条命令各执行一次。每行原样作为一个独立的 execute_script 调用的 command，禁止合并或重复。`,
        "选择一种方式执行到底：在同一条响应中并行发出全部调用，或严格按行顺序每次调用一个，收到结果后立即执行下一行。",
        "所有命令都有结果后再回复，执行过程中不要输出说明文字。",
        ...commands,
      ].join("\n"),
    ),
  );
  const sent = await waitForCommand(protocolCapture, noobot.sessionId, "turn.send");
  const processing = await waitForLifecycle(
    protocolCapture,
    noobot.sessionId,
    "turn.processing_started",
    0,
    sent.identity.turnScopeId,
  );
  const stoppedCommand = {
    ...sent,
    identity: { ...sent.identity, dialogProcessId: processing.dialogProcessId },
  };
  await waitForSessionExecutionEventTree(
    noobot.userId,
    noobot.sessionId,
    (records) => {
      const events = toolEventsForTurn(records, sent.identity.turnScopeId);
      const ends = events.filter((record) => record.event === "tool_call_end");
      const started = events.length - ends.length;
      const completed = records.some(
        (record) =>
          record.turnScopeId === sent.identity.turnScopeId &&
          record.event === "authoritative_final_commit_completed",
      );
      expect(
        completed,
        `Turn completed before stop: ${started} started, ${ends.length} ended`,
      ).toBe(false);
      expect(started).toBeLessThanOrEqual(commands.length);
      expect(ends.length).toBeLessThan(commands.length);
      return (
        started === commands.length && ends.filter(({ data }) => data.success === true).length >= 2
      );
    },
    { timeoutMs: PROTOCOL_TIMEOUTS.model },
  );
  await stopActiveTurn(noobot.page);
  await waitForLifecycle(
    protocolCapture,
    noobot.sessionId,
    "turn.stop_completed",
    0,
    sent.identity.turnScopeId,
  );

  const snapshots = await readSnapshots(noobot.userId, noobot.sessionId);
  expect(snapshots).toHaveLength(1);
  const snapshot = snapshots[0];
  assertSerializedModelMessageSnapshot(snapshot);

  const stoppedRecords = await waitForSessionExecutionEventTree(
    noobot.userId,
    noobot.sessionId,
    (records) => {
      const events = toolEventsForTurn(records, sent.identity.turnScopeId);
      return events.filter((record) => record.event === "tool_call_end").length >= commands.length;
    },
  );
  const toolEvents = toolEventsForTurn(stoppedRecords, sent.identity.turnScopeId);
  const starts = toolEvents.filter((record) => record.event === "tool_call_start");
  const ends = toolEvents.filter((record) => record.event === "tool_call_end");
  expect(ends).toHaveLength(commands.length);
  const mode = assertToolSchedule(toolEvents, commands);
  testInfo.annotations.push({ type: "tool-schedule", description: mode });
  expect(new Set(starts.map(({ data }) => data.toolCallId)).size).toBe(commands.length);
  const results = new Map(ends.map(({ data }) => [data.toolCallId, data]));
  expect(results.size).toBe(commands.length);
  for (const start of starts) {
    expect(start.data.toolCallId).toMatch(/\S/);
    const result = results.get(start.data.toolCallId);
    expect(result, `missing tool result for ${start.data.toolCallId}`).toBeTruthy();
    expect(result.modelMessageId).toBe(start.data.modelMessageId);
    expect(result.tool).toBe(start.data.tool);
    expect(String(result.result || "").trim()).toBeTruthy();
  }
  const aborted = ends.filter((record) => record.data?.success !== true);
  expect(ends.filter((record) => record.data?.success === true).length).toBeGreaterThanOrEqual(2);
  expect(aborted.length).toBeGreaterThanOrEqual(1);
  for (const record of aborted) {
    expect(JSON.parse(record.data.result)).toMatchObject({
      toolName: "execute_script",
      ok: false,
      status: "aborted",
      stopType: "user_stop",
    });
  }

  const beforeContinue = commandsForSession(protocolCapture, noobot.sessionId).length;
  await sendMessage(
    noobot.page,
    "继续。只根据快照中四个已配对的工具结果说明哪些完成、哪个被停止，禁止重新调用工具。",
  );
  const continued = await waitForCommand(
    protocolCapture,
    noobot.sessionId,
    "turn.continue",
    beforeContinue,
  );
  assertContinuation(stoppedCommand, continued);
  await waitForNaturalCompletion({
    page: noobot.page,
    capture: protocolCapture,
    sessionId: noobot.sessionId,
    turnScopeId: continued.identity.turnScopeId,
    timeoutMs: PROTOCOL_TIMEOUTS.model,
  });

  const finalRecords = await readSessionExecutionEventTree(noobot.userId, noobot.sessionId);
  const trace = firstMainTraceForTurn(finalRecords, continued.identity.turnScopeId);
  expect(trace).toBeTruthy();
  assertSnapshotRecoveryInModelInput({
    snapshot,
    continuation: continued,
    trace,
    toolNameBindings: noobot.connectConfig.toolNameBindings,
  });
  expect(toolEventsForTurn(finalRecords, continued.identity.turnScopeId)).toHaveLength(0);
});
