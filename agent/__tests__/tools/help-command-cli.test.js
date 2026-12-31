/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";

import accessibilityContract from "@noobot/execution-isolation-protocol/android-accessibility-contract" with { type: "json" };
import { createAgentContextEnvelope } from "@noobot/context-protocol";
import {
  NATIVE_SCRIPT_BROWSER_LOCATOR_METHODS,
  NATIVE_SCRIPT_BROWSER_PAGE_METHODS,
} from "@noobot/execution-isolation-protocol/native-script";
import { createAgentExecutionScope } from "../../src/context/agent-execution-scope.js";
import { createMainFlowControlPort } from "../../src/runtime/main-flow-control.js";
import {
  createTestAttachmentService,
  createTestRuntimeContext,
} from "../helpers/test-runtime-context.js";
import {
  TEST_AGENT_EXECUTION,
  createTestAgentEnvironment,
} from "../helpers/agent-execution-scope.js";
import { PATH_REF_VIEWS, isHostFilesystemSentinel } from "@noobot/path-resolver";
import { formatAttachmentIdentityRef } from "@noobot/attachment-protocol";
import { TOOL_NAME } from "../../src/tools/constants/index.js";
import {
  HELP_COMMAND,
  HELP_COMMAND_NAMES,
  HELP_COMMAND_OPTIONS,
  HELP_OPTION,
} from "../../src/tools/collaboration/help-command-contract.js";
import {
  HELP_PARSE_ERROR,
  parseHelpCommand,
} from "../../src/tools/collaboration/help-command-parser.js";
import {
  ATTACHMENT_SOURCES,
  EXPERIENCE_PATH_FIELDS,
  MEMORY_PATH_FIELDS,
  TOOL_SOURCE,
  buildContextSection,
  buildIsolationSection,
  buildModelsSection,
  buildRuntimeSection,
  projectAttachmentRecord,
  projectPathFields,
  resolveAvailableTools as readAvailableTools,
} from "../../src/tools/collaboration/help-sections.js";
import { nativeFeatures } from "../../src/tools/execution/runtime/native-features.js";
import { createHelpTool } from "../../src/tools/collaboration/help-tool.js";
import { projectToolResultForModel } from "../../src/tools/core/tool-json-result.js";
import { SESSION_CALLER } from "@noobot/shared/session-caller";
import {
  createDirectToolNameBinding,
  resolveDirectToolNameBinding,
} from "../../src/tools/core/structured-tool.js";
import { resolveToolBindings } from "@noobot/agent-config-protocol";
import {
  getToolNameBinding,
  runWithToolNameBinding,
} from "@noobot/model-protocol/tool-binding-scope-node";
import { TOOL_MANUAL_PROVIDER } from "@noobot/model-protocol";
import { tToolManual } from "../../src/tools/core/tool-schema-i18n.js";
import { executeToolCall } from "../../src/runtime/tool-execution/tool-runner.js";
import { bindTestIdentityToRuntime } from "../helpers/test-turn-identity.js";
import { buildLangChainMcpTools } from "../../src/integrations/mcp/tool-adapter.js";
import { createReadFileTool } from "../../src/tools/execution/file-read-tool.js";

function resolveAvailableTools(scope) {
  const runtime = scope.bindings.runtime;
  const tools = resolveToolBindings({
    sourceTools: scope.bindings.tools,
    runConfig: runtime.runConfig,
  });
  return runWithToolNameBinding(createDirectToolNameBinding(runtime, tools), () =>
    readAvailableTools(scope),
  );
}

function isAbsoluteAnyPlatform(value) {
  return /^([A-Za-z]:[\\/]|[\\/])/.test(String(value || ""));
}

const IDENTITY = Object.freeze({
  userId: "tester",
  sessionId: "sess-1",
  rootSessionId: "sess-1",
  parentSessionId: "",
  dialogProcessId: "dialog-1",
  turnScopeId: "client-turn:1",
  runId: "run-1",
  presentationMessageId: "presentation-1",
});

const FIXTURE_TOOL_NAMES = Object.freeze(["help", "read_file", "search"]);

function createScope({
  attachmentService = createTestAttachmentService(),
  toolNames = FIXTURE_TOOL_NAMES,
  globalConfig = {},
  identity = IDENTITY,
  runConfig = { hookManager: null },
} = {}) {
  const runtime = createTestRuntimeContext({
    basePath: "/tmp/help-scope",
    globalConfig,
    runConfig,
    attachmentService,
    identity: {
      userId: identity.userId,
      sessionId: identity.sessionId,
      dialogProcessId: identity.dialogProcessId,
      turnScopeId: identity.turnScopeId,
      caller: SESSION_CALLER.USER,
    },
    systemRuntime: {
      now: "2026-01-01T00:00:00.000Z",
      isSuperUser: true,
    },
  });
  return createAgentExecutionScope({
    context: createAgentContextEnvelope({
      identity,
      environment: createTestAgentEnvironment({ basePath: "/tmp/help-scope" }),
      execution: TEST_AGENT_EXECUTION,
      messageBlocks: { system: [], history: [], incremental: [] },
    }),
    bindings: {
      runtime,
      mainFlowControl: createMainFlowControlPort(runtime),
      tools: toolNames.map((name) => ({
        name,
        func: async () => "",
        [TOOL_MANUAL_PROVIDER]: () => tToolManual(runtime, name),
      })),
      extensions: {},
    },
  });
}

test("empty command resolves to the command index instead of failing", () => {
  for (const input of ["", "   ", undefined]) {
    const parsed = parseHelpCommand(input);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.command, "");
  }
});

test("every declared command parses without options", () => {
  for (const name of HELP_COMMAND_NAMES) {
    const parsed = parseHelpCommand(`--${name}`);
    assert.equal(parsed.ok, true, `--${name} must parse`);
    assert.equal(parsed.command, name);
  }
});

test("command options parse and stay bound to their command", () => {
  const withName = parseHelpCommand("--tools --name read_file");
  assert.equal(withName.ok, true);
  assert.equal(withName.command, HELP_COMMAND.TOOLS);
  assert.equal(withName.options[HELP_OPTION.NAME], "read_file");

  const withCapability = parseHelpCommand(
    "--tools --name execute_native_script --capability media",
  );
  assert.equal(withCapability.ok, true);
  assert.equal(withCapability.options[HELP_OPTION.NAME], "execute_native_script");
  assert.equal(withCapability.options[HELP_OPTION.CAPABILITY], "media");

  const withId = parseHelpCommand("--attachs --id abc-123");
  assert.equal(withId.ok, true);
  assert.equal(withId.options[HELP_OPTION.ID], "abc-123");

  const crossed = parseHelpCommand("--tools --id abc-123");
  assert.equal(crossed.ok, false);
  assert.equal(crossed.reason, HELP_PARSE_ERROR.OPTION_NOT_SUPPORTED);
  assert.deepEqual(crossed.allowedOptions, [...HELP_COMMAND_OPTIONS[HELP_COMMAND.TOOLS]]);
});

test("malformed commands fail with a specific reason rather than a fuzzy match", () => {
  for (const [command, options] of Object.entries(HELP_COMMAND_OPTIONS)) {
    for (const name of options) {
      const parsed = parseHelpCommand(`--${command} --${name}=a --${name} b`);
      assert.equal(parsed.reason, HELP_PARSE_ERROR.MALFORMED);
      assert.equal(parsed.token, `--${name}`);
    }
  }
  assert.equal(parseHelpCommand("--nope").reason, HELP_PARSE_ERROR.UNKNOWN_COMMAND);
  assert.equal(parseHelpCommand("tools").reason, HELP_PARSE_ERROR.MALFORMED);
  assert.equal(parseHelpCommand("--tools --runtime").reason, HELP_PARSE_ERROR.MULTIPLE_COMMANDS);
  assert.equal(parseHelpCommand("--tools --bogus x").reason, HELP_PARSE_ERROR.UNKNOWN_OPTION);
});

test("experience and memory fields project as workspace refs with no host path", () => {
  const projected = {
    ...projectPathFields(EXPERIENCE_PATH_FIELDS),
    ...projectPathFields(MEMORY_PATH_FIELDS),
  };
  const entries = Object.entries(projected);
  assert.ok(entries.length > 0);
  for (const [field, ref] of entries) {
    assert.equal(ref.view, PATH_REF_VIEWS.WORKSPACE, `${field} must project as workspace`);
    assert.equal(isAbsoluteAnyPlatform(ref.path), false, `${field} must not expose a host path`);
    assert.equal(Object.isFrozen(ref), true, `${field} must be frozen`);
  }
});

test("isolation section narrows to the available tools and keeps empty classes", () => {
  const isolation = buildIsolationSection(FIXTURE_TOOL_NAMES);
  assert.ok(isolation.modes.length > 0);
  assert.ok(isolation.executionClasses.length > 0);
  const covered = Object.keys(isolation.toolsByExecutionClass);
  assert.deepEqual(
    covered.sort(),
    [...isolation.executionClasses].sort(),
    "every execution class must keep its key even when it holds no available tool",
  );
  const flattened = Object.values(isolation.toolsByExecutionClass).flat();
  assert.ok(flattened.includes("help"), "help itself must be classified");
  for (const toolName of flattened) {
    assert.ok(
      FIXTURE_TOOL_NAMES.includes(toolName),
      `${toolName} is in the static registry but was not assembled, so it must not be classified`,
    );
  }
  assert.deepEqual(
    Object.keys(buildIsolationSection().toolsByExecutionClass).sort(),
    covered.sort(),
  );
  assert.deepEqual(Object.values(buildIsolationSection().toolsByExecutionClass).flat(), []);
});

test("attachment projection strips host paths and emits an attachment ref", () => {
  const projected = projectAttachmentRecord({
    attachmentId: "att-1",
    sessionId: "sess-1",
    attachmentSource: ATTACHMENT_SOURCES[0],
    name: "note.txt",
    mimeType: "text/plain",
    size: 12,
    relativePath: "runtime/attach/note.txt",
    path: "/host/abs/runtime/attach/note.txt",
    absolutePath: "/host/abs/runtime/attach/note.txt",
  });

  assert.equal("path" in projected, false, "host path must be dropped");
  assert.equal("absolutePath" in projected, false, "host absolute path must be dropped");
  assert.equal("relativePath" in projected, false, "raw relative path must be replaced by pathRef");
  assert.equal(projected.name, "note.txt");
  assert.equal(projected.mimeType, "text/plain");
  assert.equal(projected.size, 12);
  assert.equal(
    "attachmentId" in projected,
    false,
    "raw attachment id must not sit beside attachmentRef",
  );
  assert.equal("sessionId" in projected, false, "raw session id must not sit beside attachmentRef");
  assert.equal(
    "attachmentSource" in projected,
    false,
    "raw attachment source must not sit beside attachmentRef",
  );
  assert.equal(projected.pathRef.view, PATH_REF_VIEWS.WORKSPACE);
  assert.equal(isAbsoluteAnyPlatform(projected.pathRef.path), false);
  assert.equal(
    typeof projected.attachmentRef,
    "string",
    "attachmentRef must stay a flat string produced by formatAttachmentIdentityRef",
  );
  assert.equal(
    projected.attachmentRef,
    formatAttachmentIdentityRef({
      attachmentId: "att-1",
      sessionId: "sess-1",
      attachmentSource: ATTACHMENT_SOURCES[0],
    }),
  );
});

test("runtime section projects every directory through the path resolver", () => {
  const runtime = buildRuntimeSection(createScope());
  assert.ok(Object.keys(runtime.directories).length > 0, "directories must not be empty");
  const refs = [
    ...Object.values(runtime.directories),
    ...runtime.allowedRoots,
    ...runtime.extraMountTargets,
  ];
  for (const ref of refs) {
    assert.ok(Object.values(PATH_REF_VIEWS).includes(ref.view), "view must be a declared view");
    assert.equal(Object.isFrozen(ref), true);
  }
  assert.equal(typeof runtime.relativePathBase, "string");
  assert.equal(typeof runtime.sandbox.enabled, "boolean");
});

test("runtime section keeps the host filesystem sentinel out of path projection", () => {
  const runtime = buildRuntimeSection(createScope());
  for (const ref of runtime.allowedRoots) {
    if (!isHostFilesystemSentinel(ref.scope)) continue;
    assert.equal(ref.view, PATH_REF_VIEWS.HOST);
    assert.equal(ref.path, undefined, "a sentinel is not a real path and must stay in scope only");
  }
  const projected = runtime.allowedRoots.filter((ref) => typeof ref.path === "string");
  for (const ref of projected) {
    assert.equal(isHostFilesystemSentinel(ref.path), false);
  }
});

test("tool manual result never overrides the help tool identity", async () => {
  const [helpTool] = createHelpTool({ agentContext: createScope() });
  for (const command of ["--tools --name patch_file", "--tools --name no_such_tool"]) {
    const parsed = JSON.parse(await helpTool.func({ command }));
    assert.equal(parsed.toolName, "help", `${command} must keep help identity`);
    assert.equal(typeof parsed.queriedTool, "string");
  }
});

test("help exposes the session artifact publication option and result for every file producer", async () => {
  const options = {
    write_file: "publish",
    patch_file: "publishPaths",
    execute_script: "outputFiles",
    execute_native_script: "output://",
  };
  const [helpTool] = createHelpTool({
    agentContext: createScope({ toolNames: ["help", ...Object.keys(options)] }),
  });
  for (const [name, option] of Object.entries(options)) {
    const { manual } = JSON.parse(await helpTool.func({ command: `--tools --name ${name}` }));
    if (name === "execute_native_script") {
      assert.ok(manual.bindings.output.includes(option));
    } else {
      assert.equal(typeof manual.params[option], "string");
      assert.ok(manual.usage.some((usage) => usage.includes(option)));
    }
    assert.match(JSON.stringify(manual), /artifactPublication\.status/);
  }
});

test("accessibility help resolves all category manuals through the public command", async () => {
  const [tool] = createHelpTool({
    agentContext: createScope({ toolNames: ["help", "execute_android_accessibility"] }),
  });
  const overview = JSON.parse(
    await tool.invoke({ command: "--tools --name execute_android_accessibility" }),
  );
  assert.equal(overview.ok, true);
  assert.deepEqual(
    overview.capabilities.map(({ name }) => name),
    Object.keys(accessibilityContract.categories),
  );
  for (const { name } of overview.capabilities) {
    const detail = JSON.parse(
      await tool.invoke({
        command: `--tools --name execute_android_accessibility --capability ${name}`,
      }),
    );
    assert.equal(detail.ok, true);
    assert.equal(detail.queriedCapability, name);
    assert.deepEqual(
      new Set(detail.manual.methods.map(({ operation }) => operation)),
      new Set(accessibilityContract.categories[name]),
    );
    for (const method of detail.manual.methods)
      assert.ok(["android", "Page", "Node"].includes(method.receiver));
  }
});

test("native script manual separates shared rules from mapped specialized capabilities", async () => {
  const toolNames = [...FIXTURE_TOOL_NAMES, TOOL_NAME.EXECUTE_NATIVE_SCRIPT];
  const [helpTool] = createHelpTool({ agentContext: createScope({ toolNames }) });
  const overview = JSON.parse(
    await helpTool.func({ command: "--tools --name execute_native_script" }),
  );

  assert.equal(overview.ok, true);
  assert.equal(overview.queriedTool, TOOL_NAME.EXECUTE_NATIVE_SCRIPT);
  assert.equal(typeof overview.manual.bindings.ui, "string");
  assert.equal(typeof overview.manual.bindings.files, "string");
  assert.equal("browser" in overview.manual.bindings, false);
  assert.equal("libreoffice" in overview.manual.bindings, false);
  assert.equal("capabilities" in overview.manual, false);
  const features = await nativeFeatures();
  const advertised = Object.hasOwn(overview, "capabilities") ? overview.capabilities : [];
  assert.deepEqual(
    advertised.map(({ name, bindings, command }) => ({ name, bindings, command })),
    [
      {
        name: "browser",
        bindings: ["browser"],
        command: "--tools --name execute_native_script --capability browser",
      },
      {
        name: "document",
        bindings: ["libreoffice"],
        command: "--tools --name execute_native_script --capability document",
      },
      {
        name: "media",
        bindings: ["ffmpeg", "ffprobe"],
        command: "--tools --name execute_native_script --capability media",
      },
    ].filter(({ name }) => features[name]),
  );

  for (const { name, bindings } of advertised) {
    const detail = JSON.parse(
      await helpTool.func({
        command: `--tools --name execute_native_script --capability ${name}`,
      }),
    );
    assert.equal(detail.ok, true);
    assert.equal(detail.queriedCapability, name);
    assert.deepEqual(detail.capability, { name, bindings });
    assert.equal(typeof detail.manual.summary, "string");
    assert.ok(Array.isArray(detail.manual.usage));
    assert.equal("bindings" in detail.manual, false);
  }

  const scope = createScope({ toolNames });
  const binding = resolveAvailableTools(scope).binding;
  const browserManual = runWithToolNameBinding(
    binding,
    () => binding.getToolManual(TOOL_NAME.EXECUTE_NATIVE_SCRIPT).manual.capabilities.browser,
  );
  for (const method of NATIVE_SCRIPT_BROWSER_PAGE_METHODS) {
    assert.match(browserManual.api.pageMethods, new RegExp(`\\b${method}\\b`));
  }
  for (const method of NATIVE_SCRIPT_BROWSER_LOCATOR_METHODS) {
    assert.match(browserManual.api.locatorMethods, new RegExp(`\\b${method}\\b`));
  }
});

test("capability queries require a tool name and a declared capability", async () => {
  const toolNames = [...FIXTURE_TOOL_NAMES, TOOL_NAME.EXECUTE_NATIVE_SCRIPT];
  const [helpTool] = createHelpTool({ agentContext: createScope({ toolNames }) });
  const missingName = JSON.parse(await helpTool.func({ command: "--tools --capability browser" }));
  assert.equal(missingName.ok, false);
  assert.equal(missingName.code, "RECOVERABLE_MISSING_REQUIRED_FIELD");
  assert.ok(missingName.error.length > 0);

  const unknown = JSON.parse(
    await helpTool.func({
      command: "--tools --name execute_native_script --capability interaction",
    }),
  );
  assert.equal(unknown.ok, false);
  assert.equal(unknown.queriedCapability, "interaction");
  const features = await nativeFeatures();
  assert.deepEqual(
    unknown.capabilities.map(({ name }) => name),
    ["browser", "document", "media"].filter((name) => features[name]),
  );
});

test("context section exposes only whitelisted identity plus harmless metadata", () => {
  const context = buildContextSection(createScope());
  assert.deepEqual(Object.keys(context).sort(), ["caller", "identity", "isSuperUser", "timestamp"]);
  const allowed = [
    "userId",
    "sessionId",
    "rootSessionId",
    "parentSessionId",
    "dialogProcessId",
    "turnScopeId",
  ];
  for (const field of Object.keys(context.identity)) {
    assert.ok(allowed.includes(field), `${field} must be whitelisted`);
  }
  const serialized = JSON.stringify(context).toLowerCase();
  for (const forbidden of ["apikey", "api_key", "secret", "token", "password", "config"]) {
    assert.equal(serialized.includes(forbidden), false, `${forbidden} must never be exposed`);
  }
});

test("attachs results survive the model projection layer without mixed or incomplete attachment identity", async () => {
  const record = {
    attachmentId: "att-1",
    sessionId: IDENTITY.sessionId,
    attachmentSource: ATTACHMENT_SOURCES[0],
    name: "note.txt",
    mimeType: "text/plain",
    size: 12,
    path: "/host/abs/runtime/attach/note.txt",
    relativePath: "runtime/attach/note.txt",
  };
  const attachmentService = createTestAttachmentService({
    async readAttachmentMetas({ attachmentSource }) {
      return attachmentSource === ATTACHMENT_SOURCES[0] ? [record] : [];
    },
    async getAttachmentById({ attachmentSource, attachmentId }) {
      return attachmentSource === ATTACHMENT_SOURCES[0] && attachmentId === record.attachmentId
        ? record
        : null;
    },
  });
  const [tool] = createHelpTool({ agentContext: createScope({ attachmentService }) });

  for (const command of [
    "--attachs",
    "--attachs --id att-1",
    "--attachs --id missing",
    `--attachs --source ${ATTACHMENT_SOURCES[1]}`,
    "--attachs --source bogus",
  ]) {
    const raw = await tool.func({ command });
    const projected = projectToolResultForModel(raw);
    assert.equal(typeof projected, "string", `${command} must project to a string`);
    assert.doesNotMatch(projected, /"path":"\/host/, `${command} must not leak host paths`);
  }

  const listed = JSON.parse(projectToolResultForModel(await tool.func({ command: "--attachs" })));
  assert.equal(listed.bySource[0].source, ATTACHMENT_SOURCES[0]);
  assert.equal(typeof listed.bySource[0].attachments[0].attachmentRef, "string");
});

test("parse failures surface a translated reason rather than the raw key", async () => {
  const [tool] = createHelpTool({ agentContext: createScope() });
  const raw = await tool.func({ command: "--bogus" });
  const payload = typeof raw === "string" ? JSON.parse(raw) : raw;
  assert.equal(payload.ok, false);
  assert.equal(payload.code, "RECOVERABLE_INVALID_INPUT");
  assert.notEqual(payload.error, HELP_PARSE_ERROR.UNKNOWN_COMMAND);
  assert.ok(payload.error.length > 0);
  assert.deepEqual(
    payload.commands,
    HELP_COMMAND_NAMES.map((name) => `--${name}`),
  );
});

test("tools listing comes from runtime bindings rather than the static registry", async () => {
  const available = resolveAvailableTools(createScope());
  assert.equal(available.source, TOOL_SOURCE.RUNTIME_BINDINGS);
  assert.deepEqual(available.toolNames, [...FIXTURE_TOOL_NAMES].sort());

  const [tool] = createHelpTool({ agentContext: createScope() });
  const listed = JSON.parse(await tool.func({ command: "--tools" }));
  assert.equal(listed.toolSource, TOOL_SOURCE.RUNTIME_BINDINGS);
  assert.deepEqual(listed.toolNames, [...FIXTURE_TOOL_NAMES].sort());
  assert.equal(
    listed.toolNames.includes(TOOL_NAME.EXECUTE_SCRIPT),
    false,
    "a registered but unassembled tool must never reach the listing",
  );
});

test("help resolves binding names across listing, manuals, capabilities and isolation", async () => {
  const globalConfig = {
    tools: {
      bindings: {
        help: { bindingName: "nb_help" },
        read_file: { bindingName: "nb_read" },
        execute_native_script: { bindingName: "nb_native" },
      },
    },
  };
  const [tool] = createHelpTool({
    agentContext: createScope({
      globalConfig,
      toolNames: [...FIXTURE_TOOL_NAMES, TOOL_NAME.EXECUTE_NATIVE_SCRIPT],
    }),
  });
  const query = async (command) => JSON.parse(await tool.func({ command }));
  for (const command of ["", "--bogus"]) {
    const index = await query(command);
    assert.ok(index.usage.some((usage) => usage.includes("--name nb_read")));
    assert.ok(index.usage.every((usage) => usage.startsWith("nb_help(")));
  }
  const listed = await query("--tools");
  assert.deepEqual(listed.toolNames, ["nb_help", "nb_native", "nb_read", "search"]);
  const manual = await query("--tools --name nb_read");
  assert.equal(manual.ok, true);
  assert.notEqual(manual.manual, null);
  assert.doesNotMatch(JSON.stringify(manual.manual), /\{\{tool:/);
  const oldName = await query("--tools --name read_file");
  assert.equal(oldName.manual, null);
  const native = await query("--tools --name nb_native");
  const features = await nativeFeatures();
  const namesByFeature = Object.keys(features).filter((name) => features[name]);
  const advertised = Object.hasOwn(native, "capabilities") ? native.capabilities : [];
  assert.deepEqual(
    advertised.map(({ name }) => name),
    namesByFeature,
  );
  assert.ok(advertised.every(({ command }) => command.includes("--name nb_native")));
  for (const [name, available] of Object.entries(features)) {
    const detail = await query("--tools --name nb_native --capability " + name);
    assert.equal(detail.ok, available);
  }
  const isolation = await query("--isolation");
  const names = Object.values(isolation.isolation.toolsByExecutionClass).flat();
  assert.ok(names.includes("nb_read"));
  assert.equal(names.includes("read_file"), false);
});

test("tools listing applies the same runtime tool policy that narrows the model bindings", async () => {
  const scopeOptions = {
    toolNames: [...FIXTURE_TOOL_NAMES, TOOL_NAME.EXECUTE_SCRIPT],
    runConfig: { hookManager: null, toolPolicy: { denyToolNames: [TOOL_NAME.EXECUTE_SCRIPT] } },
  };
  const available = resolveAvailableTools(createScope(scopeOptions));
  assert.equal(available.source, TOOL_SOURCE.RUNTIME_BINDINGS);
  assert.deepEqual(
    available.toolNames,
    [...FIXTURE_TOOL_NAMES].sort(),
    "a denied tool must not be reported as available",
  );

  const [tool] = createHelpTool({ agentContext: createScope(scopeOptions) });
  const listed = JSON.parse(await tool.func({ command: "--tools" }));
  assert.equal(
    listed.toolNames.includes(TOOL_NAME.EXECUTE_SCRIPT),
    false,
    "help must not advertise a tool the runtime policy denied",
  );
});

test("querying an inactive tool reports it as unavailable and hides its manual", async () => {
  const [tool] = createHelpTool({ agentContext: createScope() });
  const parsed = JSON.parse(
    await tool.func({ command: `--tools --name ${TOOL_NAME.EXECUTE_SCRIPT}` }),
  );
  assert.equal(parsed.queriedTool, TOOL_NAME.EXECUTE_SCRIPT);
  assert.equal(parsed.manual, null, "an unavailable tool must not expose its manual");
  assert.ok(parsed.reason.length > 0);
  assert.equal(parsed.toolSource, TOOL_SOURCE.RUNTIME_BINDINGS);

  const availableQuery = JSON.parse(await tool.func({ command: "--tools --name read_file" }));
  assert.equal(availableQuery.queriedTool, "read_file");
  assert.notEqual(availableQuery.manual, null, "an available tool must expose its manual");
});

test("inactive configured names, internal identities and unknown names share an unavailable result", async () => {
  const [help] = createHelpTool({
    agentContext: createScope({
      toolNames: ["help"],
      globalConfig: { tools: { bindings: { execute_script: { bindingName: "run_shell" } } } },
    }),
  });
  const reasons = new Set();
  for (const name of ["run_shell", "execute_script", "unknown", "__proto__", "constructor"]) {
    const result = JSON.parse(await help.invoke({ command: `--tools --name ${name}` }));
    assert.equal(result.queriedTool, name);
    assert.equal(result.manual, null);
    assert.deepEqual(result.toolNames, ["help"]);
    assert.ok(result.reason.length > 0);
    reasons.add(result.reason);
  }
  assert.equal(reasons.size, 1);
});

test("direct invoke and executor share the policy-selected tool view", async () => {
  const scope = createScope({
    runConfig: { hookManager: null, toolPolicy: { denyToolNames: ["search"] } },
    globalConfig: { tools: { bindings: { read_file: { bindingName: "bound_read" } } } },
  });
  const runtime = scope.bindings.runtime;
  bindTestIdentityToRuntime(runtime, IDENTITY);
  const [help] = createHelpTool({ agentContext: scope });
  const clonedHelp = Object.assign(Object.create(Object.getPrototypeOf(help)), help);
  assert.deepEqual(resolveDirectToolNameBinding(runtime, clonedHelp).toolIds, [
    "help",
    "read_file",
  ]);
  assert.throws(
    () => resolveDirectToolNameBinding(runtime, { name: "unregistered" }),
    /requires its tool context/,
  );
  assert.deepEqual(resolveDirectToolNameBinding(runtime, { name: "unregistered" }, scope).toolIds, [
    "help",
    "read_file",
  ]);
  for (const command of ["--tools", "--tools --name bound_read"]) {
    const direct = JSON.parse(await help.invoke({ command }));
    const result = await executeToolCall({
      call: { id: "direct-help", name: "help", args: { command } },
      tool: help,
      runtime,
      agentContext: scope,
      abortSignal: runtime.abortSignal,
      toolStartedAtMs: Date.now(),
    });
    assert.equal(result.success, true, result.toolResultText);
    assert.deepEqual(JSON.parse(result.toolResultText), direct);
    if (command === "--tools") assert.deepEqual(direct.toolNames, ["bound_read", "help"]);
    else assert.ok(direct.manual.usage.length);
  }
});

test("real read_file construction retains the context and honors an explicit execution context", async () => {
  const scope = createScope({
    toolNames: ["read_file", "help", "search"],
    runConfig: { hookManager: null, toolPolicy: { denyToolNames: ["search"] } },
  });
  const runtime = scope.bindings.runtime;
  const read = createReadFileTool({ agentContext: scope, runtime });
  assert.deepEqual(resolveDirectToolNameBinding(runtime, read).toolIds, ["read_file", "help"]);
  const override = createScope({ toolNames: ["read_file", "help", "web_search"] });
  assert.deepEqual(resolveDirectToolNameBinding(runtime, read, override).toolIds, [
    "read_file",
    "help",
    "web_search",
  ]);
  const stop = new Error("stop before file access");
  await assert.rejects(
    () =>
      read.func({
        get filePath() {
          assert.deepEqual(getToolNameBinding().toolIds, ["read_file", "help"]);
          throw stop;
        },
      }),
    (error) => error === stop,
  );
  assert.equal(getToolNameBinding(), undefined);
  const detached = createReadFileTool({ runtime });
  assert.throws(() => resolveDirectToolNameBinding(runtime, detached), /requires its tool context/);
  assert.deepEqual(resolveDirectToolNameBinding(runtime, detached, scope).toolIds, [
    "read_file",
    "help",
  ]);
  await assert.rejects(
    () => detached.invoke({ filePath: "unused.txt", riskLevel: "low" }),
    /requires its tool context/,
  );
});

test("external help uses declared manual support without consulting built-in catalogs", async () => {
  const scope = createScope({ toolNames: ["help"] });
  const runtime = scope.bindings.runtime;
  const [mcp] = buildLangChainMcpTools({
    serverName: "help-test",
    mcpTools: [
      { name: "lookup", description: "literal {{tool:bad.name}}", inputSchema: { type: "object" } },
    ],
    client: {
      callTool: async () => {
        throw new Error("help must not invoke remote tools");
      },
    },
  });
  const manual = { summary: "literal {{tool:bad.name}}", usage: ["external usage"] };
  scope.bindings.tools.push(mcp, { name: "plugin_tool", [TOOL_MANUAL_PROVIDER]: () => manual });
  for (const name of ["__proto__", "constructor", "toString"]) scope.bindings.tools.push({ name });
  const [help] = createHelpTool({ agentContext: scope });
  for (const name of [mcp.name, "__proto__", "constructor", "toString"]) {
    const result = JSON.parse(await help.invoke({ command: `--tools --name ${name}` }));
    assert.equal(result.ok, true);
    assert.equal(result.manual, null);
    assert.equal(result.manualStatus, "unsupported");
  }
  const result = JSON.parse(await help.invoke({ command: "--tools --name plugin_tool" }));
  assert.deepEqual(result.manual, manual);
  assert.throws(() => tToolManual(runtime, "__proto__"), /manual i18n not configured/);
  scope.bindings.tools.push({ name: "broken_plugin", [TOOL_MANUAL_PROVIDER]: () => ({}) });
  await assert.rejects(
    help.invoke({ command: "--tools --name broken_plugin" }),
    /non-empty object/,
  );
});

test("models section excludes providers disabled by enabled false", async () => {
  const globalConfig = {
    default_provider: "alpha",
    providers: {
      alpha: {
        model: "alpha-1",
        description: "on",
        used_for_conversation: true,
        reasoning_effort_parameter: "reasoning_effort",
        reasoning_effort_options: ["none"],
      },
      beta: { model: "beta-1", enabled: false, used_for_conversation: true },
    },
  };
  const section = buildModelsSection(createScope({ globalConfig }));
  const aliases = section.available.map((entry) => entry.alias);
  assert.ok(aliases.includes("alpha"));
  assert.equal(aliases.includes("beta"), false, "a disabled provider must not be listed");
  assert.equal(typeof section.current.alias, "string");

  const [tool] = createHelpTool({ agentContext: createScope({ globalConfig }) });
  const parsed = JSON.parse(await tool.func({ command: `--${HELP_COMMAND.MODELS}` }));
  assert.equal(parsed.ok, true);
  assert.deepEqual(
    parsed.available.map((entry) => entry.alias),
    aliases,
  );
  assert.equal(typeof parsed.current, "object");
});
