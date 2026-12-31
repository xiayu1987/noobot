/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import { formatAttachmentIdentityRef } from "@noobot/attachment-protocol";
import { createNamespacedToolId } from "@noobot/model-protocol/tool-identity-node";
import { THINKING_TOOL_EVENT_LIMIT } from "@noobot/event-protocol/tool-timeline";
import { test, expect } from "../fixtures/noobot.fixture.js";
import { connectThroughUi, readE2eCredentials } from "../fixtures/auth.fixture.js";
import {
  selectPlugins,
  sendMessage,
  setHarnessCapability,
  waitForNaturalCompletion,
} from "../helpers/browser-actions.js";
import { waitForCommand } from "../helpers/scenario-assertions.js";
import { reloadAndWaitForReconnect } from "../helpers/reconnect-scenarios.js";
import { uniquePrompt } from "../helpers/turn-scenarios.js";
import {
  assertAttachmentHttpAccess,
  readRenderedFileNames,
  writeFileResultsForTurn,
  mutationResultsForTurn,
} from "../helpers/attachment-assertions.js";
import {
  modelInvocationTraces,
  readFileMutationRecords,
  readAttachmentRecords,
  readSessionExecutionEventTree,
  readSessionExecutionEvents,
} from "../helpers/persistence-audit.js";
import {
  assertCanonicalToolPairs,
  assertRealtimeToolDetails,
  expectedRealtimeToolRows,
  assertThinkingDetailsDrawer,
  installRunningThinkingElapsedCapture,
  observeRealtimeThinkingChanges,
  readFirstCapturedThinkingElapsedSeconds,
  readRealtimeToolProjection,
  toolEventsForTurn,
  waitForThinkingElapsedSeconds,
} from "../helpers/thinking-tool-assertions.js";
import { findProtocolObjects } from "../helpers/websocket-capture.js";
import { PROTOCOL_TIMEOUTS } from "../helpers/protocol-timeouts.js";
import { runOpsWorkdir, runOpsWorkdirPath } from "../helpers/run-ops-workdir.js";
import { MCP_TEST_SERVICE } from "../../../../../../scripts/mcp-test-service/config.mjs";

const EXTRA_SCRIPT_COMMANDS = Array.from(
  { length: 5 },
  (_, index) => `echo CASE036-EXTRA-${index + 1}`,
);
const EXPECTED_TOOLS = Object.freeze([
  "write_file",
  "read_file",
  "search",
  "patch_file",
  "execute_script",
  "list_skills",
  ...EXTRA_SCRIPT_COMMANDS.map(() => "execute_script"),
  "user_interaction",
]);
const EXTERNAL_AND_NATIVE_TOOLS = Object.freeze([
  "execute_native_script",
  "multimodal_parse",
  "multimodal_gen_img",
  "call_service",
  "do_search_web",
  "help",
  "call_mcp_task",
]);

function recentToolEvents(events) {
  return events.slice(-THINKING_TOOL_EVENT_LIMIT);
}

function thinkingCountLabel(count) {
  return new RegExp(`\\(${count}\\)$`);
}

function latestThinkingCount(capture, turnScopeId) {
  const events = findProtocolObjects(capture.websocketReceived);
  let latest;
  for (const { event, data } of events) {
    if (event !== "message_event" || data.identity.turnScopeId !== turnScopeId) continue;
    const { ordering } = data;
    if (
      Number.isSafeInteger(ordering.thinkingDetailGeneration) &&
      (latest === undefined || ordering.thinkingDetailGeneration > latest.thinkingDetailGeneration)
    )
      latest = ordering;
  }
  return latest?.thinkingDetailCount;
}

async function assertThinkingCountAcrossPages(page, turnScopeId, total) {
  const routePattern = "**/thinking-detail?*";
  const isThinkingPage = (url, method) =>
    method === "GET" &&
    url.pathname.endsWith("/thinking-detail") &&
    url.searchParams.get("turnScopeId") === turnScopeId;
  const requestShortPage = (route) => {
    const url = new URL(route.request().url());
    if (!isThinkingPage(url, route.request().method())) return route.fallback();
    url.searchParams.set("limit", "1");
    return route.continue({ url: url.href });
  };
  async function readPage(button) {
    const [response] = await Promise.all([
      page.waitForResponse((response) =>
        isThinkingPage(new URL(response.url()), response.request().method()),
      ),
      button.click(),
    ]);
    expect(response.ok()).toBe(true);
    return response.json();
  }

  await page.route(routePattern, requestShortPage);
  try {
    const panel = page.locator(".thinking-details-panel");
    const start = await readPage(panel.getByRole("button", { name: /^(Refresh|刷新)$/ }));
    expect(start).toMatchObject({ turnScopeId, thinkingDetailCount: total });
    expect(start.nextCursor).toMatchObject({ after: 1 });
    const next = await readPage(panel.getByRole("button", { name: /^(Next page|下一页)$/ }));
    expect(next).toMatchObject({
      turnScopeId,
      generation: start.generation,
      messageCount: start.messageCount,
      thinkingDetailCount: total,
    });
    expect(start.messages).toEqual([expect.objectContaining({ messageUid: expect.any(String) })]);
    expect(next.messages).toEqual([expect.objectContaining({ messageUid: expect.any(String) })]);
    expect(next.messages[0].messageUid).not.toBe(start.messages[0].messageUid);
    await expect(panel.locator(".thinking-page-range")).toHaveText(/2–2/);
    await expect(page.locator(".thinking-detail-action-button").last()).toHaveText(
      thinkingCountLabel(total),
    );
  } finally {
    await page.unroute(routePattern, requestShortPage);
  }
}

async function assertGeneratedFilesConverged({ page, userId, sessionId, turnScopeId, filePath }) {
  let executionMutations = [];
  await expect
    .poll(
      async () => {
        const events = await readSessionExecutionEvents(userId, sessionId);
        const executionResults = writeFileResultsForTurn(events, turnScopeId);
        executionMutations = executionResults.flatMap(
          ({ data }) => JSON.parse(data.result).mutations,
        );
        const executionIds = executionMutations.map(({ id }) => id).sort();
        const expectedIds = new Set(executionIds);
        const persistedIds = (await readFileMutationRecords(userId, sessionId))
          .flatMap(({ mutations }) => mutations.map(({ id }) => id))
          .filter((id) => expectedIds.has(id))
          .sort();
        return {
          executionCount: executionResults.length,
          executionFileCount: executionIds.length,
          persistedCount: persistedIds.length,
          receiptsMatch: persistedIds.every((id, index) => id === executionIds[index]),
        };
      },
      { timeout: 30000 },
    )
    .toEqual({
      executionCount: 1,
      executionFileCount: 1,
      persistedCount: 1,
      receiptsMatch: true,
    });

  expect(executionMutations[0].locator).toEqual({ view: "workspace", path: filePath });
  await expect
    .poll(() => readRenderedFileNames(page), { timeout: 30000 })
    .toEqual(expect.arrayContaining([executionMutations[0].fileName]));
  await expect(page.locator(".mutation-file-item .file-name").last()).toHaveAttribute(
    "title",
    filePath,
  );
}

async function assertFileMutationArtifacts(page, records, turnScopeId, filePath) {
  const writes = mutationResultsForTurn(records, turnScopeId, "write_file");
  const updates = mutationResultsForTurn(records, turnScopeId, "patch_file");
  expect(writes).toHaveLength(1);
  expect(updates).toHaveLength(1);

  const writeMutation = writes[0].result.mutations[0];
  const updateMutation = updates[0].result.mutations[0];
  expect(writeMutation).toMatchObject({
    locator: { view: "workspace", path: filePath },
    operation: "create",
    before: { exists: false },
    after: { exists: true, isText: true },
  });
  expect(updateMutation).toMatchObject({
    locator: { view: "workspace", path: filePath },
    operation: "update",
    aggregate: { revision: 1, diffCount: 1 },
    before: { exists: true, isText: true },
    after: { exists: true, isText: true },
  });
  expect(updateMutation.diff).toMatchObject({ additions: 1, deletions: 1, changedLines: 2 });

  const artifactTabs = page.locator(".message-artifact-tabs").last();
  await expect(artifactTabs).toBeVisible();
  const writeTab = artifactTabs.getByRole("tab", { name: /文件写入|File Writes/i });
  const updateTab = artifactTabs.getByRole("tab", { name: /文件更新|File Updates/i });
  await expect(writeTab).toBeVisible();
  await expect(updateTab).toBeVisible();

  await writeTab.click();
  const writeCard = artifactTabs
    .getByRole("tabpanel", { name: /文件写入|File Writes/i })
    .locator(".mutation-file-item");
  await expect(writeCard).toHaveCount(1);
  await writeCard.click();
  const writeDialog = page.locator(".generated-file-preview-drawer:visible");
  await expect(writeDialog).toBeVisible();
  await expect(writeDialog.locator(".preview-text")).toContainText("CASE036-TOOL-CONTENT");
  await expect(page).toHaveURL(/overlay=file-preview/);
  await writeDialog.locator(".el-drawer__close-btn").click();
  await expect(writeDialog).toBeHidden();

  await updateTab.click();
  const updateCard = artifactTabs
    .getByRole("tabpanel", { name: /文件更新|File Updates/i })
    .locator(".mutation-file-item");
  await expect(updateCard).toHaveCount(1);
  await updateCard.click();
  const updateDialog = page.locator(".generated-file-preview-drawer:visible");
  await expect(updateDialog).toBeVisible();
  await expect(updateDialog.locator(".mutation-diff-split")).toBeVisible();
  await expect(updateDialog.locator(".mutation-diff-pane")).toHaveCount(2);
  await expect(updateDialog.locator(".mutation-diff-line.is-removed")).toHaveCount(1);
  await expect(updateDialog.locator(".mutation-diff-line.is-added")).toHaveCount(1);
  await expect(updateDialog.locator(".mutation-line-sign")).toContainText(["-", "+"]);
  await expect(page).toHaveURL(/overlay=file-preview/);
  await page.goBack();
  await expect(updateDialog).toBeHidden();
}

test("@full PBE-036 全工具、实时思考明细与交互结果闭环", async ({
  noobot,
  protocolCapture,
  createClient,
}, testInfo) => {
  test.setTimeout(PROTOCOL_TIMEOUTS.toolChain);
  await selectPlugins(noobot.page, ["harness"]);
  await setHarnessCapability(noobot.page, "Planning", false);
  await setHarnessCapability(noobot.page, "Planning Acceptance", false);
  const generatedFileName = `case036-${randomUUID().slice(0, 8)}.txt`;
  const generatedFilePath = runOpsWorkdirPath(generatedFileName);
  await sendMessage(
    noobot.page,
    uniquePrompt(
      testInfo,
      [
        `本轮总共且仅允许 ${EXPECTED_TOOLS.length} 次工具调用，每个编号只执行一次，按编号串行等待结果。`,
        "续跑时按检查点记录的进度接续；若有更新的工具回执，先据此更新进度。每次从首个未完成编号继续到交互，不重放已完成步骤。",
        `1) write_file 写 ${generatedFilePath}，content=${JSON.stringify("CASE036-TOOL-CONTENT\n")}（末尾保留换行），overwrite=true，riskLevel=low；`,
        `2) read_file 读取 ${generatedFilePath}，riskLevel=low；`,
        `3) search 在 ${generatedFilePath} 中查 CASE036-TOOL-CONTENT，riskLevel=low；`,
        `4) patch_file 使用以下完整参数，仅将 baseVersions 内两个占位符替换为步骤 2 回执的对应原值。补丁已有文件头，不传顶层 filePath：${JSON.stringify(
          {
            format: "unified_diff",
            patch: `--- a/${generatedFileName}\n+++ b/${generatedFileName}\n@@ -1 +1 @@\n-CASE036-TOOL-CONTENT\n+CASE036-PATCH-CONTENT\n`,
            baseVersions: [{ filePath: "<path.path>", sha256: "<baseSha256>" }],
            dryRun: false,
            root: runOpsWorkdir(),
            strip: 1,
            riskLevel: "low",
          },
        )}；`,
        "5) execute_script 执行 echo CASE036-SCRIPT，riskLevel=low；",
        "6) list_skills 使用空参数；",
        ...EXTRA_SCRIPT_COMMANDS.map(
          (command, index) => `${index + 7}) execute_script 执行 ${command}，riskLevel=low；`,
        ),
        `${EXPECTED_TOOLS.length}) user_interaction 使用以下完整参数：${JSON.stringify({
          content: "CASE036-INTERACTION",
          fields: {
            fields: [
              { name: "verificationCode", displayName: "Verification Code", required: true },
            ],
          },
        })}。`,
        "交互返回后回复 CASE036-UI-VALUE 和 read/search/script 的实际结果。",
      ].join(" "),
    ),
  );
  const command = await waitForCommand(protocolCapture, noobot.sessionId, "turn.send");

  const elapsedBeforeSecondBrowser = await waitForThinkingElapsedSeconds(noobot.page);
  const secondClient = await createClient();
  const secondPage = secondClient.page;
  await installRunningThinkingElapsedCapture(secondPage);
  protocolCapture.bindPage(secondPage);
  try {
    const sessionUrl = new URL(
      `/?session=${encodeURIComponent(noobot.sessionId)}`,
      noobot.page.url(),
    ).toString();
    await secondPage.goto(sessionUrl);
    await connectThroughUi(secondPage, readE2eCredentials());
    await expect(secondPage.locator('.session-item[aria-current="true"]')).toHaveAttribute(
      "data-session-id",
      noobot.sessionId,
    );
    expect(await readFirstCapturedThinkingElapsedSeconds(secondPage)).toBeGreaterThanOrEqual(
      elapsedBeforeSecondBrowser,
    );
  } finally {
    await secondClient.close();
  }

  const interaction = noobot.page.locator(".interaction-card");
  const timeout = 360000;
  const [shell] = await Promise.all([
    observeRealtimeThinkingChanges(noobot.page, { timeout }),
    expect(interaction).toBeVisible({ timeout }),
  ]);
  await expect(interaction.locator(".interaction-title")).toContainText("CASE036-INTERACTION");
  await assertGeneratedFilesConverged({
    page: noobot.page,
    userId: noobot.userId,
    sessionId: noobot.sessionId,
    turnScopeId: command.identity.turnScopeId,
    filePath: generatedFilePath,
  });
  const pendingEvents = toolEventsForTurn(
    await readSessionExecutionEvents(noobot.userId, noobot.sessionId),
    command.identity.turnScopeId,
  );
  const pendingCalls = pendingEvents.filter(({ event }) => event === "tool_call_start");
  expect(pendingEvents.length).toBeGreaterThan(THINKING_TOOL_EVENT_LIMIT);
  expect(pendingEvents.filter(({ event }) => event === "tool_call_end")).toHaveLength(
    pendingCalls.length - 1,
  );
  await assertRealtimeToolDetails(shell, recentToolEvents(pendingEvents));
  const pendingProjectionBeforeRefresh = await readRealtimeToolProjection(noobot.page);
  const action = shell.locator(".thinking-detail-action-button");
  const turnScopeId = command.identity.turnScopeId;
  const pendingCount = latestThinkingCount(protocolCapture, turnScopeId);
  expect(pendingCount).toBeGreaterThan(THINKING_TOOL_EVENT_LIMIT);
  await expect(action).toHaveText(thinkingCountLabel(pendingCount));
  const elapsedBeforeRefresh = await waitForThinkingElapsedSeconds(noobot.page);

  await reloadAndWaitForReconnect(noobot.page, protocolCapture);
  await expect(interaction).toBeVisible({ timeout: 60000 });
  await expect(interaction.locator(".interaction-title")).toContainText("CASE036-INTERACTION");
  await expect(interaction.locator(".el-form-item__label")).toContainText("Verification Code");
  await assertGeneratedFilesConverged({
    page: noobot.page,
    userId: noobot.userId,
    sessionId: noobot.sessionId,
    turnScopeId: command.identity.turnScopeId,
    filePath: generatedFilePath,
  });
  const pendingProjectionAfterRefresh = await readRealtimeToolProjection(noobot.page);
  await expect(action).toHaveText(thinkingCountLabel(pendingCount));
  await waitForThinkingElapsedSeconds(noobot.page, elapsedBeforeRefresh);
  expect(pendingProjectionAfterRefresh.map(({ key, event }) => ({ key, event }))).toEqual(
    pendingProjectionBeforeRefresh.map(({ key, event }) => ({ key, event })),
  );

  await interaction.locator(".el-input input").fill("CASE036-UI-VALUE");
  const interactionSubmit = interaction.locator(".el-button--primary");
  await expect(interactionSubmit).toBeEnabled();
  await interactionSubmit.click();
  await expect(interaction).toBeHidden();

  await waitForNaturalCompletion({
    page: noobot.page,
    capture: protocolCapture,
    sessionId: noobot.sessionId,
    turnScopeId: command.identity.turnScopeId,
    timeoutMs: 240000,
  });
  const records = await readSessionExecutionEventTree(noobot.userId, noobot.sessionId);
  const events = toolEventsForTurn(records, command.identity.turnScopeId);
  expect(events).toHaveLength(events.filter(({ event }) => event === "tool_call_start").length * 2);
  const requestedTools = new Set(EXPECTED_TOOLS);
  const successfulRequestedCalls = new Set(
    events
      .filter(
        ({ event, data }) =>
          event === "tool_call_end" && data.success && requestedTools.has(data.tool),
      )
      .map(({ data }) => data.toolCallId),
  );
  const { calls, results } = assertCanonicalToolPairs(
    events.filter(({ data }) => successfulRequestedCalls.has(data.toolCallId)),
    EXPECTED_TOOLS,
  );
  const recentEvents = recentToolEvents(events);
  const expectedRows = expectedRealtimeToolRows(recentEvents);
  expect(expectedRows.size).toBe(THINKING_TOOL_EVENT_LIMIT);
  const completedProjectionBeforeRefresh = await readRealtimeToolProjection(noobot.page);
  expect(completedProjectionBeforeRefresh.map(({ key }) => key)).toEqual([...expectedRows.keys()]);
  const completedCount = latestThinkingCount(protocolCapture, turnScopeId);
  expect(completedCount).toBeGreaterThan(pendingCount);
  await expect(action).toHaveText(thinkingCountLabel(completedCount));
  await assertFileMutationArtifacts(
    noobot.page,
    records,
    command.identity.turnScopeId,
    generatedFilePath,
  );
  await reloadAndWaitForReconnect(noobot.page, protocolCapture);
  await assertFileMutationArtifacts(
    noobot.page,
    records,
    command.identity.turnScopeId,
    generatedFilePath,
  );
  const interactionCall = calls.find((event) => event.data?.tool === "user_interaction");
  const interactionResult = results.find(
    (event) => event.data?.toolCallId === interactionCall.data?.toolCallId,
  );
  expect(interactionCall.data?.args).toMatchObject({ content: "CASE036-INTERACTION" });
  expect(String(interactionResult.data?.result)).toContain("CASE036-UI-VALUE");
  const readResult = JSON.parse(results.find(({ data }) => data.tool === "read_file").data.result);
  expect(readResult).toMatchObject({
    path: { view: "workspace", path: generatedFilePath },
    numberedContent: expect.stringContaining("CASE036-TOOL-CONTENT"),
  });
  expect(calls.find(({ data }) => data.tool === "patch_file").data.args.baseVersions).toEqual([
    { filePath: readResult.path.path, sha256: readResult.baseSha256 },
  ]);
  expect(String(results.find((event) => event.data?.tool === "search")?.data?.result)).toContain(
    "CASE036-TOOL-CONTENT",
  );

  const modelTraces = modelInvocationTraces(
    await readSessionExecutionEventTree(noobot.userId, noobot.sessionId),
  );
  expect(
    modelTraces.some(
      (trace) =>
        trace.data?.invocation?.purpose === "guidance" &&
        trace.data?.invocation?.flow === "harness.analysis",
    ),
    "the scenario must execute the real Harness guidance analysis model flow",
  ).toBe(true);
  expect(
    modelTraces.some((trace) =>
      trace.data?.messages?.preview?.some(
        (message) => message.injectedMessageType === "separate_model_relay:guidance",
      ),
    ),
    "Harness guidance output must be relayed into a later provider model request",
  ).toBe(true);

  await assertGeneratedFilesConverged({
    page: noobot.page,
    userId: noobot.userId,
    sessionId: noobot.sessionId,
    turnScopeId: command.identity.turnScopeId,
    filePath: generatedFilePath,
  });
  await reloadAndWaitForReconnect(noobot.page, protocolCapture);
  await expect(interaction).toBeHidden();
  const completedProjectionAfterRefresh = await readRealtimeToolProjection(noobot.page);
  await expect(action).toHaveText(thinkingCountLabel(completedCount));
  await assertGeneratedFilesConverged({
    page: noobot.page,
    userId: noobot.userId,
    sessionId: noobot.sessionId,
    turnScopeId: command.identity.turnScopeId,
    filePath: generatedFilePath,
  });
  expect(completedProjectionAfterRefresh.map(({ key, event }) => ({ key, event }))).toEqual(
    completedProjectionBeforeRefresh.map(({ key, event }) => ({ key, event })),
  );
  const detailProjection = await assertThinkingDetailsDrawer(noobot.page, events.length / 2);
  expect(detailProjection.slice(-recentEvents.length).map(({ event }) => event)).toEqual(
    completedProjectionAfterRefresh.map(({ event }) => event),
  );
  await assertThinkingCountAcrossPages(noobot.page, turnScopeId, completedCount);
});

test("@full PBE-043 普通用户原生、多模态与外部工具结果闭环", async ({
  noobot,
  protocolCapture,
}, testInfo) => {
  test.setTimeout(PROTOCOL_TIMEOUTS.harness + PROTOCOL_TIMEOUTS.audit);
  await selectPlugins(noobot.page, []);
  await sendMessage(
    noobot.page,
    uniquePrompt(
      testInfo,
      [
        "严格按顺序且每种只调用一次以下七个工具；即使某个外部服务失败，也必须继续后续步骤，不得调用 switch_model：",
        '1) execute_native_script 不传输入，先 const target = await output.file(\'case036-native.svg\'); 再执行 await files.writeText(target, \'<svg xmlns="http://www.w3.org/2000/svg" width="320" height="80"><rect width="320" height="80" fill="white"/><text x="10" y="45" fill="black" font-size="24">CASE036-NATIVE</text></svg>\');；',
        `2) multimodal_parse 的 inputs[0].source 原样使用上一步返回的 attachmentRef，model_name 使用 ${noobot.modelAlias}，提示词为 Extract the exact visible text；`,
        "3) multimodal_gen_img 不传 model_name，生成一张简洁的红色正方形图片，n=1；",
        "4) call_service 调用 weather_service.get_weather，queryString.city=Shanghai，custom_param=j1；",
        "5) do_search_web 搜索 Noobot GitHub；",
        "6) help 使用 command=--experience；",
        `7) call_mcp_task 调用 ${MCP_TEST_SERVICE.name}，任务为只调用一次 echo，text 为 CASE043-MCP-ECHO，原样返回结果；`,
        "每一步必须等到工具返回后再继续。最终按七个工具的真实返回逐项报告成功或失败，不得把未调用的工具报告为已执行。",
      ].join(" "),
    ),
  );
  const command = await waitForCommand(protocolCapture, noobot.sessionId, "turn.send");
  await waitForNaturalCompletion({
    page: noobot.page,
    capture: protocolCapture,
    sessionId: noobot.sessionId,
    turnScopeId: command.identity.turnScopeId,
    timeoutMs: PROTOCOL_TIMEOUTS.harness,
  });

  let events = [];
  await expect
    .poll(
      async () => {
        const records = await readSessionExecutionEvents(noobot.userId, noobot.sessionId);
        events = toolEventsForTurn(records, command.identity.turnScopeId);
        return [
          ...new Set(
            events
              .filter((event) => event.event === "tool_call_start")
              .map((event) => event.data?.tool),
          ),
        ].sort();
      },
      { timeout: 30000 },
    )
    .toEqual([...EXTERNAL_AND_NATIVE_TOOLS].sort());

  const calls = events.filter((event) => event.event === "tool_call_start");
  const results = events.filter((event) => event.event === "tool_call_end");
  expect(calls).toHaveLength(EXTERNAL_AND_NATIVE_TOOLS.length);
  expect(results).toHaveLength(calls.length);
  expect(calls.some((event) => event.data?.tool === "switch_model")).toBe(false);
  for (const call of calls) {
    const result = results.find((event) => event.data?.toolCallId === call.data?.toolCallId);
    expect(result, `missing tool result for ${call.data?.tool}`).toBeTruthy();
    expect(result.data?.tool).toBe(call.data?.tool);
    expect(typeof result.data.success).toBe("boolean");
    expect(result.data.result.trim()).toBeTruthy();
  }
  const nativeResult = results.find((event) => event.data.tool === "execute_native_script");
  expect(nativeResult.data.success, nativeResult.data.result).toBe(true);
  const native = JSON.parse(nativeResult.data.result);
  expect(native).toMatchObject({ ok: true, output_file_count: 1 });
  expect(native.outputResources).toHaveLength(1);
  const [resource] = native.outputResources;
  expect(resource.logical).toEqual({ view: "attachment", path: "case036-native.svg" });
  const parseCall = calls.find((event) => event.data.tool === "multimodal_parse");
  expect(parseCall.data.args.inputs).toEqual([
    { source: formatAttachmentIdentityRef(resource.attachment) },
  ]);
  expect(parseCall.data.args.model_name).toBe(noobot.modelAlias);
  const parseResult = results.find((event) => event.data.toolCallId === parseCall.data.toolCallId);
  expect(parseResult.data.success, parseResult.data.result).toBe(true);
  expect(JSON.parse(parseResult.data.result).text).toContain("CASE036-NATIVE");
  const generationCall = calls.find((event) => event.data.tool === "multimodal_gen_img");
  const generationResult = results.find(
    (event) => event.data.toolCallId === generationCall.data.toolCallId,
  );
  expect(generationResult.data.success, generationResult.data.result).toBe(true);
  const generated = JSON.parse(generationResult.data.result);
  expect(generated.ok).toBe(true);
  expect(generated.summary.generated_image_count).toBe(1);
  expect(generated.summary.saved_attachment_count).toBe(1);
  const attachments = await readAttachmentRecords(noobot.userId, noobot.sessionId, "model");
  const generatedImages = attachments.filter(
    (item) => item.mimeType === "image/png" && item.generatedByModel === true,
  );
  expect(generatedImages).toHaveLength(1);
  expect(generatedImages[0].size).toBeGreaterThan(0);
  await assertAttachmentHttpAccess(noobot.page, {
    apiKey: noobot.connectConfig.apiKey,
    userId: noobot.userId,
    sessionId: noobot.sessionId,
    attachmentSource: "model",
    attachmentId: generatedImages[0].attachmentId,
    expectedName: generatedImages[0].name,
  });
  const mcpCall = calls.find((event) => event.data.tool === "call_mcp_task");
  expect(mcpCall.data.args.mcpName).toBe(MCP_TEST_SERVICE.name);
  const mcpResult = results.find((event) => event.data.toolCallId === mcpCall.data.toolCallId);
  expect(mcpResult.data.success, mcpResult.data.result).toBe(true);
  const mcpTaskResult = JSON.parse(mcpResult.data.result);
  const echoToolId = createNamespacedToolId("mcp", MCP_TEST_SERVICE.name, "echo");
  expect(mcpTaskResult.tools).toEqual([echoToolId]);
  const mcpEvents = await readSessionExecutionEventTree(noobot.userId, noobot.sessionId);
  const echoResults = mcpEvents.filter(
    (event) =>
      event.sessionId === mcpTaskResult.sessionId &&
      event.event === "tool_call_end" &&
      event.data?.tool === echoToolId,
  );
  expect(echoResults).toHaveLength(1);
  expect(echoResults[0].data.success, echoResults[0].data.result).toBe(true);
  expect(echoResults[0].data.result).toContain("CASE043-MCP-ECHO");
});
