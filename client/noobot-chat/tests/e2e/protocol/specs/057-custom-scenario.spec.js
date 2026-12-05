/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { test, expect } from "../fixtures/noobot.fixture.js";
import { readFile } from "node:fs/promises";
import { resolveGlobalConfigPath } from "@noobot/runtime-topology-protocol/workspace-root";
import { mergeConfig, normalizeKnownConfigKeys } from "@noobot/agent-config-protocol";
import { summarizeDiagnosticMessages } from "@noobot/shared/message-diagnostics";
import { composeSystemInfoSections } from "../../../../../../agent/src/context/formatters/system-prompt-formatter.js";
import { fileURLToPath } from "node:url";
import { createNamespacedToolId } from "@noobot/model-protocol/tool-identity-node";
import { createToolNameBinding, projectToolNamePrompt } from "@noobot/model-protocol";
import { translateMessageKey } from "../../../../src/shared/i18n/messageCatalog.js";
import { resolveConfigFieldLabel } from "../../../../src/modules/settings/state/configLabels.js";
import {
  openComposerOptions,
  closeComposerOptions,
  sendMessage,
  waitForNaturalCompletion,
} from "../helpers/browser-actions.js";
import { reloadAndWaitForReconnect } from "../helpers/reconnect-scenarios.js";
import { waitForCommand } from "../helpers/scenario-assertions.js";
import { uniquePrompt } from "../helpers/turn-scenarios.js";
import {
  modelInvocationTraces,
  readSessionExecutionEventTree,
} from "../helpers/persistence-audit.js";
import { PROTOCOL_TIMEOUTS } from "../helpers/protocol-timeouts.js";
import { MCP_TEST_SERVICE } from "../../../../../../scripts/mcp-test-service/config.mjs";

async function setLanguage(page, label) {
  await page.locator(".settings-dropdown").click();
  await page.locator(".noobot-settings-dropdown:visible").getByText(label, { exact: true }).click();
}

async function openConfiguration(page) {
  await page.getByRole("button", { name: "Configuration Management", exact: true }).click();
  await page.getByRole("tab", { name: "User Config", exact: true }).click();
  const panel = page.locator('[id="pane-config"]');
  await expect(panel.locator(".config-section-editor")).toBeVisible();
  return panel;
}

async function selectSection(panel, path) {
  const keys = path.split("/");
  for (let index = 1; index < keys.length; index++) {
    const parent = panel.locator(`.el-tree-node[data-key="${keys.slice(0, index).join("/")}"]`);
    if ((await parent.getAttribute("aria-expanded")) !== "true")
      await parent.locator(":scope > .el-tree-node__content .el-tree-node__expand-icon").click();
  }
  await panel.locator(`.el-tree-node[data-key="${path}"] > .el-tree-node__content`).click();
}

function field(panel, key) {
  return panel.locator(".config-field").filter({
    has: panel.page().getByText(
      resolveConfigFieldLabel((labelKey) => translateMessageKey("en-US", labelKey), key),
      { exact: true },
    ),
  });
}

async function selectValues(panel, key, values) {
  const select = field(panel, key).locator(".el-select");
  for (const value of values) {
    await select.click();
    await panel
      .page()
      .locator(".el-select-dropdown:visible")
      .getByRole("option", { name: value, exact: true })
      .click();
    await panel.page().keyboard.press("Escape");
  }
  await expect(select.locator(".el-tag__content")).toHaveText(values);
}

async function saveConfiguration(panel) {
  const responsePromise = panel
    .page()
    .waitForResponse(
      (response) =>
        response.url().includes("/workspace/") &&
        response.url().endsWith("/file") &&
        response.request().method() === "PUT",
    );
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  const response = await responsePromise;
  expect(await response.json()).toMatchObject({ ok: true });
  const request = response.request().postDataJSON();
  return JSON.parse(request.content);
}

async function closeConfiguration(panel) {
  await panel
    .locator("xpath=ancestor::div[contains(@class,'el-drawer')]")
    .locator(".el-drawer__close-btn")
    .click();
  await expect(panel).toBeHidden();
}

async function expectedContext(saved, key, model, localizations, selection, toolNameBindings) {
  const serviceDir = fileURLToPath(new URL("../../../../../../service", import.meta.url));
  const globalConfig = JSON.parse(await readFile(resolveGlobalConfigPath({ serviceDir }), "utf8"));
  const config = mergeConfig(
    normalizeKnownConfigKeys(globalConfig),
    normalizeKnownConfigKeys(saved),
  );
  const services = selection.services.map((ref) => {
    const [serviceName, endpointName] = ref.split(".");
    const service = config.services[serviceName];
    const endpoint = service.endpoints[endpointName];
    return {
      serviceName,
      endpointName,
      description: endpoint.description || "",
      url: endpoint.url,
      handler: service.handler,
      query_string_format: endpoint.query_string_format || "",
      body_format: endpoint.body_format || "",
      custom_param_format: endpoint.custom_param_format || "",
    };
  });
  const mcpServers = selection.mcpServers.map((name) => {
    const server = config.mcpServers[name];
    return { name, type: server.type, description: server.description };
  });
  const sectionContent = (section) =>
    JSON.stringify(typeof section === "string" ? section : section.content);
  const baseContents = new Set(composeSystemInfoSections({ locale: "en-US" }).map(sectionContent));
  const sections = composeSystemInfoSections({
    locale: "en-US",
    scenarioSection: { key, localizations, model, ...selection, ...localizations["en-US"] },
    services,
    mcpServers,
  });
  const messages = sections
    .filter((section) => !baseContents.has(sectionContent(section)))
    .map((section) =>
      typeof section === "string" ? { role: "system", content: section } : section,
    );
  expect(messages).toHaveLength(3);
  const binding = createToolNameBinding({ bindings: toolNameBindings });
  return summarizeDiagnosticMessages(
    messages.map((message) => ({
      ...message,
      content: projectToolNamePrompt(message.content, binding),
    })),
  ).evidence.map(({ contentHash }) => contentHash);
}

test("@core PBE-059 custom scenario visual configuration reaches the selected real turn", async ({
  noobot,
  protocolCapture,
}, testInfo) => {
  test.setTimeout(PROTOCOL_TIMEOUTS.toolChain);
  const { page } = noobot;
  const key = `e2e_custom_${testInfo.testId.replace(/\W/g, "_")}`;
  const model = noobot.modelAlias;
  const localizations = {
    "zh-CN": {
      name: "自定义验收情景",
      description: "E2E 自定义情景：仅开放指定工具、服务和 MCP。",
    },
    "en-US": {
      name: "Custom acceptance scenario",
      description: "E2E custom scenario: expose only the selected tools, service and MCP.",
    },
  };
  const selection = {
    tools: ["help", "call_mcp_task", "call_service"],
    context: ["scenario", "services", "mcp_servers"],
    services: ["weather_service.get_weather"],
    mcpServers: [MCP_TEST_SERVICE.name],
  };
  await setLanguage(page, "English");
  await sendMessage(
    page,
    uniquePrompt(testInfo, "Reply exactly CASE059-BASELINE without calling tools."),
  );
  const baseline = await waitForCommand(protocolCapture, noobot.sessionId, "turn.send");
  await waitForNaturalCompletion({
    page,
    capture: protocolCapture,
    sessionId: noobot.sessionId,
    turnScopeId: baseline.identity.turnScopeId,
  });
  let created = false;
  try {
    let panel = await openConfiguration(page);
    await selectSection(panel, "scenarios/definitions");
    await panel.locator(".entry-key-input input").fill(key);
    await panel.getByRole("button", { name: "Add entry", exact: true }).click();
    created = true;
    for (const [language, localized] of Object.entries(localizations)) {
      await selectSection(panel, `scenarios/definitions/${key}/localizations/${language}`);
      for (const [name, value] of Object.entries(localized))
        await field(panel, name).locator("input, textarea").fill(value);
    }
    await selectSection(panel, `scenarios/definitions/${key}`);
    await field(panel, "model").locator(".model-picker-trigger").click();
    const picker = page.locator(".model-picker-drawer:visible");
    await picker.locator(".model-picker-search input").fill(model);
    await picker.locator(".model-picker-option").filter({ hasText: model }).click();
    for (const [name, values] of Object.entries(selection)) await selectValues(panel, name, values);
    const saved = await saveConfiguration(panel);
    expect(saved.scenarios.definitions[key]).toMatchObject({ localizations, model, ...selection });
    const expectedHashes = await expectedContext(
      saved,
      key,
      model,
      localizations,
      selection,
      noobot.connectConfig.toolNameBindings,
    );
    await closeConfiguration(panel);
    await reloadAndWaitForReconnect(page, protocolCapture);

    panel = await openConfiguration(page);
    await selectSection(panel, `scenarios/definitions/${key}`);
    for (const [name, values] of Object.entries(selection))
      await expect(field(panel, name).locator(".el-tag__content")).toHaveText(values);
    await closeConfiguration(panel);
    for (const [language, label] of [
      ["zh-CN", "中文"],
      ["en-US", "English"],
    ]) {
      await setLanguage(page, label);
      const options = await openComposerOptions(page);
      const button = options.getByRole("button", {
        name: localizations[language].name,
        exact: true,
      });
      await expect(button).toHaveAttribute("title", localizations[language].description);
      await button.click();
      await expect(button).toHaveClass(/el-button--primary/);
      await expect(options.locator(".scenario-description")).toHaveText(
        localizations[language].description,
      );
      await closeComposerOptions(page);
    }
    const options = await openComposerOptions(page);
    const memoryPicker = options.locator(".model-select-card").filter({
      hasText: "Long-term memory experiences and lessons",
    });
    await memoryPicker.locator(".model-picker-trigger").click();
    const modelDrawer = page.locator(".model-picker-drawer:visible");
    await modelDrawer.locator(".model-picker-search input").fill(model);
    await modelDrawer.locator(".model-picker-option").filter({ hasText: model }).click();
    await closeComposerOptions(page);
    await sendMessage(
      page,
      uniquePrompt(
        testInfo,
        `Call help once with command --runtime. Call call_service once with serviceName weather_service, endpointName get_weather, queryString {"city":"Shanghai"}, custom_param j1 and wait for success. Then call call_mcp_task once with mcpName ${MCP_TEST_SERVICE.name}, requiring the child to call echo with text CASE059-MCP-OK and return it unchanged. Finally reply exactly CASE059-SERVICE-OK CASE059-MCP-OK after both calls succeed. Do not call any other tools.`,
      ),
    );
    const command = await waitForCommand(protocolCapture, noobot.sessionId, "turn.send", 1);
    expect(command.preferences.scenario).toBe(key);
    expect(command.preferences.memoryModel).toBe(model);
    await waitForNaturalCompletion({
      page,
      capture: protocolCapture,
      sessionId: noobot.sessionId,
      turnScopeId: command.identity.turnScopeId,
      timeoutMs: PROTOCOL_TIMEOUTS.toolChain,
    });

    const events = await readSessionExecutionEventTree(noobot.userId, noobot.sessionId);
    const rootEvents = events.filter(
      (event) =>
        event.sessionId === noobot.sessionId && event.turnScopeId === command.identity.turnScopeId,
    );
    const bindings = rootEvents.filter((event) => event.event === "tool_binding_ready");
    expect(bindings.length).toBeGreaterThan(0);
    for (const event of bindings)
      expect(event.data.toolNames.toSorted()).toEqual(selection.tools.toSorted());
    const calls = rootEvents.filter((event) => event.event === "tool_call_start");
    expect(calls.map((event) => event.data.tool).toSorted()).toEqual(selection.tools.toSorted());
    expect(calls.find((event) => event.data.tool === "call_service")?.data.args).toMatchObject({
      serviceName: "weather_service",
      endpointName: "get_weather",
      queryString: { city: "Shanghai" },
    });
    for (const call of calls)
      expect(
        rootEvents.find(
          (event) =>
            event.event === "tool_call_end" && event.data.toolCallId === call.data.toolCallId,
        )?.data.success,
      ).toBe(true);
    const echo = events.find(
      (event) =>
        event.event === "tool_call_start" &&
        event.sessionId !== noobot.sessionId &&
        event.data.tool === createNamespacedToolId("mcp", MCP_TEST_SERVICE.name, "echo"),
    );
    expect(echo?.data.args).toEqual({ text: "CASE059-MCP-OK" });
    expect(
      events.find(
        (event) =>
          event.event === "tool_call_end" && event.data.toolCallId === echo.data.toolCallId,
      )?.data.success,
    ).toBe(true);

    const traces = modelInvocationTraces(rootEvents);
    expect(traces.length).toBeGreaterThan(0);
    const marker = "excluded-custom-scenario-context";
    const excludedTitles = composeSystemInfoSections({
      locale: "en-US",
      dynamicInfo: { now: marker, caller: "user", config: { allowUserInteraction: true } },
      longMemory: marker,
      modelSection: { marker },
      skills: [{ marker }],
      connectorStatusSection: { connectors: [{ marker }] },
      attachments: [
        {
          attachmentId: "excluded",
          sessionId: noobot.sessionId,
          attachmentSource: "user",
          name: marker,
        },
      ],
    })
      .filter((section) => typeof section === "string" && section.includes(marker))
      .map((section) => section.split("\n", 1)[0]);
    expect(excludedTitles).toHaveLength(6);
    for (const trace of traces) {
      expect(trace.data.model.alias).toBe(model);
      const system = trace.data.messages.evidence.filter(({ role }) => role === "system");
      expect(system).toHaveLength(7);
      expect(system.map(({ contentHash }) => contentHash)).toEqual(
        expect.arrayContaining(expectedHashes),
      );
      const previews = trace.data.messages.preview.filter(({ role }) => role === "system");
      for (const excluded of excludedTitles)
        expect(
          previews.some(({ contentPreview }) => contentPreview.startsWith(`${excluded} `)),
          `excluded context ${excluded}`,
        ).toBe(false);
    }
    await expect(
      page.getByRole("paragraph").filter({ hasText: /^CASE059-SERVICE-OK CASE059-MCP-OK$/ }),
    ).toBeVisible();
    await testInfo.attach("custom-scenario-acceptance.json", {
      body: JSON.stringify(
        {
          key,
          localizations,
          selection,
          turnScopeId: command.identity.turnScopeId,
          bindingCount: bindings.length,
          modelInvocationCount: traces.length,
          expectedContextHashes: expectedHashes,
          rootTools: calls.map((event) => event.data.tool),
          mcpEcho: echo.data.args,
        },
        null,
        2,
      ),
      contentType: "application/json",
    });
  } finally {
    if (created) {
      await page.keyboard.press("Escape");
      const options = page.locator(".composer-more-drawer");
      if (await options.isVisible()) await closeComposerOptions(page);
      const existing = page.locator('[id="pane-config"]');
      const panel = (await existing.isVisible()) ? existing : await openConfiguration(page);
      await selectSection(panel, "scenarios/definitions");
      await panel
        .locator(".entry-row")
        .filter({ has: page.getByText(key, { exact: true }) })
        .getByRole("button")
        .click();
      const saved = await saveConfiguration(panel);
      expect(saved.scenarios.definitions).not.toHaveProperty(key);
      await closeConfiguration(panel);
      const verified = await openConfiguration(page);
      await selectSection(verified, "scenarios/definitions");
      await expect(
        verified.locator(".entry-row").filter({ has: page.getByText(key, { exact: true }) }),
      ).toHaveCount(0);
      await closeConfiguration(verified);
    }
  }
});
