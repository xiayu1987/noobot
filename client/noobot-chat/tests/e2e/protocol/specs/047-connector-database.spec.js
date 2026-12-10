/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createHash, randomUUID } from "node:crypto";
import { projectSelectedConnectorContext } from "@noobot/connector-protocol";
import { composeSystemInfoSections } from "../../../../../../agent/src/context/formatters/system-prompt-formatter.js";
import { test, expect } from "../fixtures/noobot.fixture.js";
import {
  openComposerOptions,
  closeComposerOptions,
  sendMessage,
  waitForNaturalCompletion,
} from "../helpers/browser-actions.js";
import { playwrightRequestWithHttpAdmission } from "../helpers/http-admission.js";
import {
  modelInvocationTraces,
  readSessionExecutionEventTree,
  readSessionFact,
  waitForModelInvocationTraces,
} from "../helpers/persistence-audit.js";
import { reloadAndWaitForReconnect } from "../helpers/reconnect-scenarios.js";
import { commandsForSession, waitForCommand } from "../helpers/scenario-assertions.js";
import { uniquePrompt } from "../helpers/turn-scenarios.js";
import { PROTOCOL_TIMEOUTS } from "../helpers/protocol-timeouts.js";

function requiredMysqlConfig() {
  const config = {};
  for (const field of ["HOST", "PORT", "USER", "PASSWORD", "DATABASE"]) {
    const name = `NOOBOT_E2E_MYSQL_${field}`;
    const value = process.env[name];
    if (typeof value !== "string" || !value.trim()) throw new Error(`${name} is required`);
    config[field.toLowerCase()] = field === "PASSWORD" ? value : value.trim();
  }
  const port = Number(config.port);
  if (!/^\d+$/.test(config.port) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("NOOBOT_E2E_MYSQL_PORT must be a valid TCP port");
  }
  config.serverPublicKey = process.env.NOOBOT_E2E_MYSQL_SERVER_PUBLIC_KEY;
  return config;
}

async function selectOption(select, text) {
  await select.click();
  const option = select
    .page()
    .locator(".el-select-dropdown:visible .el-select-dropdown__item", {
      hasText: text,
    })
    .first();
  await expect(option).toBeVisible();
  await option.click();
}

function connectorContextMessage(connector, locale) {
  const connectorStatusSection = {
    connectors: projectSelectedConnectorContext([connector.connectorId], [connector]),
  };
  const sections = composeSystemInfoSections({ locale, connectorStatusSection });
  const connectorSections = sections.filter(
    (section) =>
      typeof section === "string" &&
      section.endsWith(JSON.stringify(connectorStatusSection, null, 2)),
  );
  expect(connectorSections).toHaveLength(1);
  return connectorSections[0];
}

function diagnosticContentHash(content) {
  return createHash("sha256").update(content).digest("hex").slice(0, 16);
}

test("@full PBE-047 添加 MySQL 连接器、选择、查询及上下文与 Session 审计", async ({
  noobot,
  protocolCapture,
  request,
}, testInfo) => {
  test.setTimeout(PROTOCOL_TIMEOUTS.model * 2 + PROTOCOL_TIMEOUTS.audit);
  const mysql = requiredMysqlConfig();
  await sendMessage(noobot.page, uniquePrompt(testInfo, "只回复 OK。"));
  const provisionCommand = await waitForCommand(protocolCapture, noobot.sessionId, "turn.send");
  expect(provisionCommand.session).toEqual({
    createIfAbsent: true,
    selectedConnectorIds: [],
  });
  await waitForNaturalCompletion({
    page: noobot.page,
    capture: protocolCapture,
    sessionId: noobot.sessionId,
    turnScopeId: provisionCommand.identity.turnScopeId,
  });
  await reloadAndWaitForReconnect(noobot.page, protocolCapture);
  await expect(noobot.page.locator('.session-item[aria-current="true"]')).toHaveAttribute(
    "data-session-id",
    noobot.sessionId,
  );

  const connectorName = `e2e-mysql-${randomUUID().slice(0, 8)}`;
  const overview = noobot.page.locator(".connector-overview-panel");
  await overview.getByTestId("right-connector-panel-toggle").click();
  await overview.locator(".manager-actions .el-button--primary").click();

  const drawer = noobot.page.locator(".connector-add-drawer");
  await expect(drawer).toBeVisible();
  await drawer.getByRole("textbox", { name: /^\*?(名称|Name)$/i }).fill(connectorName);
  const connectorTypeSelects = drawer.locator(".type-grid .el-select");
  await selectOption(connectorTypeSelects.nth(0), "database");
  await selectOption(connectorTypeSelects.nth(1), "mysql");
  await drawer.getByRole("textbox", { name: /^\*?(主机|Host)$/i }).fill(mysql.host);
  await drawer.getByRole("spinbutton", { name: /^(端口|Port)$/i }).fill(mysql.port);
  await drawer.getByRole("textbox", { name: /^\*?(用户名|Username)$/i }).fill(mysql.user);
  await drawer.getByRole("textbox", { name: /^\*?(密码|Password)$/i }).fill(mysql.password);
  await drawer.getByRole("textbox", { name: /^\*?(数据库|Database)$/i }).fill(mysql.database);
  if (mysql.serverPublicKey) {
    await drawer.getByRole("textbox", { name: /MySQL.*RSA/ }).fill(mysql.serverPublicKey);
  }

  const createdResponse = noobot.page.waitForResponse(
    (response) =>
      /\/internal\/connectors\/[^/]+$/.test(new URL(response.url()).pathname) &&
      response.request().method() === "POST",
  );
  await drawer.getByRole("button", { name: /连接|Connect/i }).click();
  const createdHttpResponse = await createdResponse;
  expect(createdHttpResponse.ok()).toBe(true);
  const createdPayload = await createdHttpResponse.json();
  expect(createdPayload.connection?.connected, JSON.stringify(createdPayload.connection)).toBe(
    true,
  );
  const connectorId = String(createdPayload?.connection?.connector?.connectorId || "").trim();
  expect(connectorId).not.toBe("");

  let releaseSelectionWrite = null;
  try {
    const connectorRow = overview.locator(".connector-row", { hasText: connectorName });
    await expect(connectorRow.locator(".connector-status-icon.is-connected")).toBeVisible();
    await expect(
      connectorRow.locator('[aria-label="已连接"], [aria-label="Connected"]'),
    ).toBeVisible();

    const options = await openComposerOptions(noobot.page);
    const connectorOption = options.locator(".connector-option", { hasText: connectorName });
    await expect(connectorOption).toBeVisible();

    let markSelectionWriteStarted;
    const selectionWriteStarted = new Promise((resolve) => {
      markSelectionWriteStarted = resolve;
    });
    const selectionWriteGate = new Promise((resolve) => {
      releaseSelectionWrite = resolve;
    });
    await noobot.page.route("**/selection", async (route) => {
      markSelectionWriteStarted();
      await selectionWriteGate;
      await route.continue();
    });
    const selectionResponse = noobot.page.waitForResponse(
      (response) => response.url().endsWith("/selection") && response.request().method() === "PUT",
    );
    await connectorOption.click();
    await selectionWriteStarted;
    await closeComposerOptions(noobot.page);

    const pendingSend = sendMessage(
      noobot.page,
      uniquePrompt(
        testInfo,
        "这是本地数据库连接器质量验证。必须实际调用当前已选择的 access_connector 执行只读查询 SELECT * FROM users WHERE 1=1;，并等待真实工具结果后再回复。没有真实工具调用和工具结果时，不得声称查询已执行或返回结果。",
      ),
    );
    await noobot.page.waitForTimeout(250);
    expect(commandsForSession(protocolCapture, noobot.sessionId)).toHaveLength(1);

    releaseSelectionWrite();
    releaseSelectionWrite = null;
    const selectionHttpResponse = await selectionResponse;
    expect(selectionHttpResponse.ok()).toBe(true);
    const selectionPayload = await selectionHttpResponse.json();
    expect(selectionPayload.selectedConnectorIds).toEqual([connectorId]);
    await pendingSend;

    const command = await waitForCommand(protocolCapture, noobot.sessionId, "turn.send", 1);
    expect(command.session).toEqual({ createIfAbsent: false, selectedConnectorIds: [] });
    await waitForNaturalCompletion({
      page: noobot.page,
      capture: protocolCapture,
      sessionId: noobot.sessionId,
      turnScopeId: command.identity.turnScopeId,
    });

    await openComposerOptions(noobot.page);
    await expect(connectorOption.locator(".el-checkbox__input")).toHaveClass(/is-checked/);
    await closeComposerOptions(noobot.page);

    const session = await readSessionFact(noobot.userId, noobot.sessionId);
    expect(session.selectedConnectorIds).toEqual([connectorId]);
    const executionEvents = await readSessionExecutionEventTree(noobot.userId, noobot.sessionId);
    const connectorCall = executionEvents.find(
      (record) =>
        record.event === "tool_call_end" &&
        record.turnScopeId === command.identity.turnScopeId &&
        record.data?.tool === "access_connector",
    );
    expect(connectorCall?.data?.success).toBe(true);
    const connectorCallStart = executionEvents.find(
      (record) =>
        record.event === "tool_call_start" &&
        record.turnScopeId === command.identity.turnScopeId &&
        record.data?.toolCallId === connectorCall.data.toolCallId,
    );
    const connectorArgs = connectorCallStart?.data?.args;
    expect(Object.keys(connectorArgs || {}).sort()).toEqual(["connector_id", "input", "operation"]);
    expect(connectorArgs.connector_id).toBe(connectorId);
    expect(connectorArgs.operation).toBe("execute");
    expect(Object.keys(connectorArgs.input || {})).toEqual(["command"]);
    expect(connectorArgs.input.command.trim()).toBe("SELECT * FROM users WHERE 1=1;");

    let traces = modelInvocationTraces(executionEvents).filter(
      (record) => record.turnScopeId === command.identity.turnScopeId,
    );
    if (!traces.length) {
      traces = await waitForModelInvocationTraces(
        noobot.userId,
        noobot.sessionId,
        (records) => records.some((record) => record.turnScopeId === command.identity.turnScopeId),
        { timeoutMs: PROTOCOL_TIMEOUTS.model },
      );
      traces = traces.filter((record) => record.turnScopeId === command.identity.turnScopeId);
    }
    const expectedConnectorContext = connectorContextMessage(
      createdPayload.connection.connector,
      command.preferences.locale,
    );
    const primaryEvidence = traces
      .filter((record) => record.data?.invocation?.flow === "agent.main")
      .flatMap((record) => record.data?.messages?.evidence || []);
    expect(primaryEvidence).toContainEqual(
      expect.objectContaining({
        role: "system",
        contentLength: expectedConnectorContext.length,
        contentHash: diagnosticContentHash(expectedConnectorContext),
      }),
    );
  } finally {
    releaseSelectionWrite?.();
    const cleanupResponse = await playwrightRequestWithHttpAdmission(() =>
      request.delete(
        `/api/internal/connectors/${encodeURIComponent(noobot.userId)}/${encodeURIComponent(connectorId)}`,
        { headers: { "x-api-key": noobot.connectConfig.apiKey } },
      ),
    );
    const cleanupPayload = await cleanupResponse.json();
    if (!cleanupResponse.ok() || cleanupPayload?.ok !== true || cleanupPayload?.deleted !== true) {
      throw new Error(
        `PBE connector cleanup failed (${cleanupResponse.status()}): ${String(cleanupPayload?.error || "unknown error")}`,
      );
    }
  }
});
