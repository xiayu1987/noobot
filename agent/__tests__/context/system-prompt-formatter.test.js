/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";

import { composeSystemInfoSections as composeSections } from "../../src/context/formatters/system-prompt-formatter.js";
import { createToolNameBinding, projectToolNamePrompt } from "@noobot/model-protocol";
import { SESSION_CALLER } from "@noobot/shared/session-caller";

function composeSystemInfoSections(options) {
  return composeSections(options).map((section) =>
    typeof section === "string"
      ? section
      : projectToolNamePrompt(section.content, createToolNameBinding())
          .map((block) => block.text)
          .join(""),
  );
}

test("system section arrays reject malformed inputs instead of hiding them", () => {
  for (const field of ["skills", "services", "mcpServers", "attachments"]) {
    for (const value of [null, {}, "invalid"]) {
      assert.throws(() => composeSystemInfoSections({ [field]: value }), TypeError, field);
    }
  }
});

test("workspace descriptions preserve exact lookup and ordered path matching", () => {
  const paths = ["runtime/attach", "C:\\runtime\\attach", "/workspace/skills", "other"];
  const sections = composeSystemInfoSections({ locale: "en-US", workspaceDirectories: paths });
  const heading = "# Workspace directories\n";
  const section = sections.find((item) => item.startsWith(heading));
  assert.ok(section);
  assert.deepEqual(JSON.parse(section.slice(heading.length)), [
    { path: paths[0], description: "Attachment directory; use attachmentRef unchanged." },
    { path: paths[1], description: "Runtime data root" },
    { path: paths[2], description: "Skills directory" },
    { path: paths[3], description: "User workspace directory" },
  ]);
});

test("system runtime projection rejects missing caller without inventing user ownership", () => {
  const dynamicInfo = { now: "2026-08-05T12:00:00.000Z", config: {} };
  const before = structuredClone(dynamicInfo);
  assert.throws(() => composeSystemInfoSections({ dynamicInfo }));
  assert.deepEqual(dynamicInfo, before);
  assert.throws(() => composeSystemInfoSections({ dynamicInfo: null }));
  assert.throws(() => composeSystemInfoSections({ dynamicInfo: { caller: SESSION_CALLER.USER } }));
  assert.equal(
    composeSystemInfoSections({ locale: "en-US", dynamicInfo: {} }).join("\n").includes('"caller"'),
    false,
  );
});

test("composeSystemInfoSections omits conditional sections when data is empty", () => {
  const sections = composeSystemInfoSections({
    locale: "en-US",
    systemPrompt: "base",
    staticInfo: {},
    dynamicInfo: {},
    scenarioSection: {},
    workspaceDirectories: [],
    modelSection: {},
    skills: [],
    services: [],
    mcpServers: [],
    attachments: [],
    connectorStatusSection: {},
  });

  const joined = sections.join("\n\n");
  assert.equal(joined.includes("Available MCP servers"), false);
  assert.equal(joined.includes("Current connector information"), false);
  assert.equal(joined.includes("Current attachment metadata"), false);
});

test("composeSystemInfoSections includes MCP/connectors/attachments when data exists", () => {
  const sections = composeSystemInfoSections({
    locale: "en-US",
    systemPrompt: "base",
    staticInfo: { a: 1 },
    dynamicInfo: {},
    scenarioSection: { key: "coding" },
    workspaceDirectories: ["runtime"],
    modelSection: { current: { name: "gpt" } },
    skills: [{ name: "skill-a" }],
    services: [{ serviceName: "svc", endpointName: "query" }],
    mcpServers: [{ name: "mcp-a", type: "stdio" }],
    attachments: [{ attachmentId: "att_1", sessionId: "s1", attachmentSource: "user" }],
    connectorStatusSection: {
      connectors: [
        {
          connector_id: "con_prod_db",
          connector_name: "prod-db",
          connector_type: "database",
          connector_sub_type: "postgres",
        },
      ],
    },
  });

  const joined = sections.join("\n\n");
  assert.equal(joined.includes("Available MCP servers"), true);
  assert.equal(joined.includes("Current connector information"), true);
  assert.equal(joined.includes("Current attachment metadata"), true);
});

test("composeSystemInfoSections projects only model-owned execution context", () => {
  const sections = composeSystemInfoSections({
    locale: "en-US",
    dynamicInfo: {
      now: "2026-08-05T12:00:00.000Z",
      caller: SESSION_CALLER.USER,
      sessionId: "session-secret",
      dialogProcessId: "dialog-secret",
      currentDialogProcessId: "dialog-current-secret",
      parentDialogProcessId: "dialog-parent-secret",
      turnScopeId: "turn-secret",
      config: {
        allowUserInteraction: false,
        safeConfirm: true,
        safeConfirmLevel: "critical",
        sanitizeOutput: true,
        streaming: true,
        toolPolicy: { denyToolNames: ["secret-tool"] },
      },
      sessionTree: {
        nodes: { "unrelated-session-secret": { sessionId: "unrelated-session-secret" } },
      },
      nested: [{ dialogProcessId: "dialog-nested-secret", value: "kept" }],
    },
  });

  const joined = sections.join("\n\n");
  assert.equal(joined.includes("2026-08-05T12:00:00.000Z"), true);
  assert.equal(joined.includes('"caller": "user"'), true);
  assert.equal(joined.includes('"allowUserInteraction": false'), true);
  for (const forbidden of [
    "session-secret",
    "dialogProcessId",
    "currentDialogProcessId",
    "parentDialogProcessId",
    "turnScopeId",
    "sessionTree",
    "unrelated-session-secret",
    "dialog-secret",
    "turn-secret",
    "safeConfirm",
    "safeConfirmLevel",
    "sanitizeOutput",
    "streaming",
    "toolPolicy",
    "secret-tool",
    "nested",
    "value",
  ]) {
    assert.equal(joined.includes(forbidden), false, forbidden);
  }
});

test("composeSystemInfoSections describes the active workspace execution view", () => {
  const regularSandboxSections = composeSystemInfoSections({
    locale: "en-US",
    systemPrompt: "base",
    staticInfo: {
      directories: { view: "sandbox", allowedRoots: ["/workspace"] },
      identity: { isSuperUser: false },
    },
  });
  const regularSandboxText = regularSandboxSections.join("\n\n");
  assert.equal(regularSandboxText.includes("# Path rules"), true);
  assert.equal(regularSandboxText.includes("workspace logical view"), true);
  assert.equal(regularSandboxText.includes("Sandbox mode is active"), true);
  assert.equal(regularSandboxText.includes("does not expose host paths"), true);
  assert.equal(regularSandboxText.includes("Super user"), false);
  assert.equal(regularSandboxText.includes("Extra mounts"), false);
  assert.equal(regularSandboxText.includes("Sandbox is disabled"), false);
  assert.equal(regularSandboxText.includes("/project"), false);

  const mountedSandboxSections = composeSystemInfoSections({
    locale: "en-US",
    systemPrompt: "base",
    staticInfo: {
      directories: {
        view: "sandbox",
        allowedRoots: ["/workspace", "/data"],
        extraMountTargets: ["/data"],
      },
      identity: { isSuperUser: true },
    },
  });
  const mountedSandboxText = mountedSandboxSections.join("\n\n");
  assert.equal(mountedSandboxText.includes("workspace logical view"), true);
  assert.equal(mountedSandboxText.includes("Extra mounts"), false);
  assert.equal(mountedSandboxText.includes("does not expose host paths"), true);
  assert.equal(mountedSandboxText.includes("host absolute paths are allowed"), false);

  const superHostSections = composeSystemInfoSections({
    locale: "en-US",
    systemPrompt: "base",
    staticInfo: {
      directories: { view: "host" },
      identity: { isSuperUser: true },
    },
  });
  const superHostText = superHostSections.join("\n\n");
  assert.equal(superHostText.includes("workspace logical view"), true);
  assert.equal(superHostText.includes("Super user"), true);
  assert.equal(superHostText.includes("Host mode is active"), true);
  assert.equal(superHostText.includes("task-local paths last for one call"), true);
  assert.equal(superHostText.includes("pass attachmentRef unchanged across tools"), true);
});

test("composeSystemInfoSections uses attachments as attachment context", () => {
  const sections = composeSystemInfoSections({
    locale: "en-US",
    systemPrompt: "base",
    attachments: [{ attachmentId: "input_att", sessionId: "s1", attachmentSource: "user" }],
  });

  const joined = sections.join("\n\n");
  assert.equal(joined.includes("attachment:v1:s1/user/input_att"), true);
  assert.equal(joined.includes('\"attachmentId\"'), false);
  assert.equal(joined.includes('\"sessionId\"'), false);
  assert.equal(joined.includes('\"attachmentSource\"'), false);
});

test("attachment context preserves a zero-byte size fact", () => {
  const sections = composeSystemInfoSections({
    locale: "en-US",
    attachments: [
      {
        attachmentId: "empty",
        sessionId: "s1",
        attachmentSource: "user",
        size: 0,
      },
    ],
  });
  assert.equal(sections.join("\n").includes('"size": 0'), true);
});

test("attachment context exposes one authoritative model reference", () => {
  const sections = composeSystemInfoSections({
    locale: "en-US",
    systemPrompt: "base",
    workspaceDirectories: ["runtime", "runtime/attach", "runtime/ops_workdir"],
    attachments: [{ attachmentId: "input_att", sessionId: "s1", attachmentSource: "user" }],
  });

  const joined = sections.join("\n\n");
  assert.equal(joined.includes("attachment:v1:s1/user/input_att"), true);
  assert.equal(joined.includes("runtime/attach/scoped/"), false);
  assert.equal(joined.includes("Attachment directory; use attachmentRef unchanged."), true);
  assert.equal(joined.includes("/workspace/"), false);
});
