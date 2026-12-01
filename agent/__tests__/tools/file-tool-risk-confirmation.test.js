/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  test,
  assert,
  fs,
  os,
  path,
  createFileTool,
  buildAgentContext,
  parseToolResult,
} from "./helpers/file-script-length-guards-helper.js";
import { PATH_CAPABILITIES, resolvePathRef } from "@noobot/path-resolver";
import { invokePatchFile } from "./helpers/patch-base-versions.js";
import { RESOURCE_OPERATION, classifyResourceRisk } from "@noobot/security-assessment-protocol";
import { resolveAuthorizedUserWorkspaceFilePath } from "../../src/tools/core/check-tool-input.js";
import { resolveFileResourceRiskScope } from "../../src/tools/execution/file-tool-shared.js";
function createContext(
  basePath,
  { safeConfirm = true, safeConfirmLevel = "low", confirmed = true, requests = [] } = {},
) {
  const bridge = {
    async requestUserInteraction(payload) {
      requests.push(payload);
      return { confirmed };
    },
  };
  return buildAgentContext(basePath, "u-risk", {
    identity: { userId: "u-risk", sessionId: "s-risk" },
    runtime: {
      systemRuntime: {
        persistenceScope: null,
        config: { safeConfirm, safeConfirmLevel },
      },
      userInteractionBridge: bridge,
    },
  });
}

test("model-declared critical risk raises a server-classified workspace read", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-risk-threshold-"));
  await fs.writeFile(path.join(basePath, "a.txt"), "safe", "utf8");
  const requests = [];
  const tool = getTool(
    createContext(basePath, { safeConfirmLevel: "critical", requests }),
    "read_file",
  );
  await tool.invoke({ filePath: "a.txt", riskLevel: "critical" });
  assert.equal(requests.length, 1);
  assert.match(requests[0].content, /critical/);
});

test("host file risk honors wildcard and concrete trusted directories", () => {
  const pathRef = resolvePathRef({ input: "/srv/project/file.js" });
  assert.equal(
    classifyResourceRisk({
      operation: RESOURCE_OPERATION.READ,
      scope: resolveFileResourceRiskScope({
        pathRef,
        resourcePath: "/srv/project/file.js",
        runtime: { globalConfig: {} },
      }),
    }),
    "low",
  );
  assert.equal(
    classifyResourceRisk({
      operation: RESOURCE_OPERATION.WRITE,
      scope: resolveFileResourceRiskScope({
        pathRef,
        resourcePath: "/srv/project/file.js",
        runtime: { globalConfig: { security: { trustedDirectories: ["/opt/trusted"] } } },
      }),
    }),
    "critical",
  );
  assert.equal(
    classifyResourceRisk({
      operation: RESOURCE_OPERATION.WRITE,
      scope: resolveFileResourceRiskScope({
        pathRef,
        resourcePath: "/srv/project/file.js",
        runtime: { globalConfig: { security: { trustedDirectories: ["/srv/project"] } } },
      }),
    }),
    "medium",
  );
});

test("host file risk uses the canonical resource path behind directory symlinks", async () => {
  const workspacePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-risk-workspace-"));
  const trustedPath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-trusted-link-"));
  const untrustedPath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-untrusted-target-"));
  try {
    await fs.writeFile(path.join(untrustedPath, "secret.txt"), "secret", "utf8");
    await fs.symlink(untrustedPath, path.join(trustedPath, "link"));
    const agentContext = buildAgentContext(workspacePath, "u-risk", {
      runtime: {
        globalConfig: {
          security: {
            trustedDirectories: [trustedPath],
            executionIsolation: { mode: "host" },
          },
        },
        systemRuntime: { persistenceScope: null, isSuperUser: true },
      },
    });
    const resolution = await resolveAuthorizedUserWorkspaceFilePath({
      filePath: path.join(trustedPath, "link", "secret.txt"),
      agentContext,
      capability: PATH_CAPABILITIES.FILE_READ,
      mustExist: true,
    });
    assert.equal(resolution.resourcePath, path.join(untrustedPath, "secret.txt"));
    assert.equal(
      classifyResourceRisk({
        operation: RESOURCE_OPERATION.READ,
        scope: resolveFileResourceRiskScope({
          pathRef: resolution.pathRef,
          resourcePath: resolution.resourcePath,
          runtime: agentContext.bindings.runtime,
        }),
      }),
      "high",
    );
  } finally {
    await fs.rm(workspacePath, { recursive: true, force: true });
    await fs.rm(trustedPath, { recursive: true, force: true });
    await fs.rm(untrustedPath, { recursive: true, force: true });
  }
});

test("missing write targets enforce the required execution root through parent aliases", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-write-boundary-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const workspace = path.join(root, "workspace");
  const outside = path.join(root, "outside");
  await fs.mkdir(workspace);
  await fs.mkdir(outside);
  await fs.symlink(outside, path.join(workspace, "escape"), "junction");
  const agentContext = buildAgentContext(workspace, "u-risk", {
    runtime: {
      globalConfig: { security: { executionIsolation: { mode: "host" } } },
      systemRuntime: { persistenceScope: null, isSuperUser: true },
    },
  });
  const input = {
    agentContext,
    capability: PATH_CAPABILITIES.FILE_WRITE,
    requiredExecutionRoot: workspace,
  };
  const accepted = await resolveAuthorizedUserWorkspaceFilePath({
    ...input,
    filePath: path.join(workspace, "nested/new.txt"),
  });
  assert.equal(accepted.resourcePath, path.join(await fs.realpath(workspace), "nested/new.txt"));
  await assert.rejects(
    resolveAuthorizedUserWorkspaceFilePath({
      ...input,
      filePath: path.join(workspace, "escape/nested/new.txt"),
    }),
    (error) => error.details?.reason === "real_path_outside_required_root",
  );
  await assert.rejects(fs.access(path.join(outside, "nested")), { code: "ENOENT" });
});

function getTool(context, name) {
  const tool = createFileTool({ agentContext: context }).find((item) => item?.name === name);
  assert.ok(tool);
  return tool;
}

test("file risk schema requires the model declaration", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-risk-schema-"));
  await fs.writeFile(path.join(basePath, "a.txt"), "safe", "utf8");
  const tool = getTool(createContext(basePath, { safeConfirm: false }), "read_file");
  assert.equal(Object.hasOwn(tool.schema.shape, "riskLevel"), true);
  const result = parseToolResult(await tool.invoke({ filePath: "a.txt", riskLevel: "critical" }));
  assert.equal(result.ok, true);
});

test("file risk schema rejects a missing or unknown riskLevel", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-risk-required-"));
  const tool = getTool(createContext(basePath, { safeConfirm: false }), "read_file");
  const missing = tool.schema.safeParse({ filePath: "a.txt" });
  assert.equal(missing.success, false);
  assert.deepEqual(missing.error.issues[0].path, ["riskLevel"]);
  const invalid = tool.schema.safeParse({ filePath: "a.txt", riskLevel: "none" });
  assert.equal(invalid.success, false);
  assert.equal(invalid.error.issues[0].code, "invalid_value");
  await fs.rm(basePath, { recursive: true, force: true });
});

test("server-classified read confirms after normalization and reconfirms each call", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-risk-read-"));
  const secretPath = "private-token-file.txt";
  const secretValue = "ghp_should_not_appear_in_confirmation";
  await fs.writeFile(path.join(basePath, secretPath), secretValue, "utf8");
  const requests = [];
  const tool = getTool(
    createContext(basePath, { requests, safeConfirmLevel: "critical" }),
    "read_file",
  );

  for (let index = 0; index < 2; index += 1) {
    const result = parseToolResult(await tool.invoke({ filePath: secretPath, riskLevel: "low" }));
    assert.equal(result.ok, true);
  }
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.toolName, "read_file");
    assert.match(request.content, new RegExp(secretPath));
    assert.doesNotMatch(request.content, new RegExp(secretValue));
  }
});

test("server-classified writes are blocked at the medium-risk confirmation threshold", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-risk-block-"));
  const target = path.join(basePath, "blocked.txt");
  const rejected = createContext(basePath, { confirmed: false, safeConfirmLevel: "high" });
  const writeTool = getTool(rejected, "write_file");
  await assert.rejects(
    () =>
      writeTool.invoke({ filePath: "blocked.txt", content: "must-not-write", riskLevel: "low" }),
    /cancel|取消|confirm/i,
  );
  await assert.rejects(() => fs.stat(target), /ENOENT/);
});

test("rejected writes and patches leave pending append recovery untouched", async (t) => {
  const { STORAGE_TEXT_LAYOUT } = await import("@noobot/storage-protocol");
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-risk-pending-"));
  t.after(() => fs.rm(basePath, { recursive: true, force: true }));
  const target = path.join(basePath, "memory.md");
  const pending = target + STORAGE_TEXT_LAYOUT.appendIntentSuffix;
  const intent = JSON.stringify({ version: 1, offset: 5, payload: "tail\n" });
  await fs.writeFile(target, "base\n");
  await fs.writeFile(pending, intent);
  const requests = [];
  const context = createContext(basePath, { confirmed: false, safeConfirmLevel: "high", requests });
  const entries = await fs.readdir(basePath);
  const invocations = [
    () =>
      getTool(context, "write_file").invoke({
        filePath: "memory.md",
        content: "denied\n",
        riskLevel: "low",
      }),
    () =>
      invokePatchFile(getTool(context, "patch_file"), basePath, {
        format: "apply_patch",
        riskLevel: "low",
        patch: "*** Begin Patch\n*** Update File: memory.md\n@@\n-base\n+denied\n*** End Patch",
      }),
  ];
  for (const invoke of invocations) {
    await assert.rejects(invoke, /cancel|取消|confirm/i);
    assert.equal(await fs.readFile(target, "utf8"), "base\n");
    assert.equal(await fs.readFile(pending, "utf8"), intent);
    assert.deepEqual(await fs.readdir(basePath), entries);
  }
  assert.equal(requests.length, 2);
});

test("server-classified search and patch confirmations omit query and patch content", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-risk-content-"));
  await fs.writeFile(path.join(basePath, "a.txt"), "one\n", "utf8");
  const requests = [];
  const context = createContext(basePath, { requests, safeConfirmLevel: "high" });
  const searchTool = getTool(context, "search");
  const patchTool = getTool(context, "patch_file");
  const query = "highly-secret-query";
  await searchTool.invoke(
    { query, riskLevel: "critical" },
    { signal: new AbortController().signal },
  );
  const patch =
    "*** Begin Patch\n*** Update File: a.txt\n@@\n-one\n+private-replacement\n*** End Patch\n";
  await invokePatchFile(patchTool, basePath, {
    format: "apply_patch",
    patch,
    dryRun: false,
    riskLevel: "low",
  });
  assert.equal(requests.length, 2);
  const combined = requests.map((item) => item.content).join("\n");
  for (const sensitive of [query, patch, "private-replacement"]) {
    assert.equal(combined.includes(sensitive), false);
  }
});

test("unified delete patch confirms the deleted file instead of the absent side", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-risk-delete-target-"));
  await fs.writeFile(path.join(basePath, "gone.txt"), "one\n", "utf8");
  const requests = [];
  const patchTool = getTool(
    createContext(basePath, { requests, safeConfirmLevel: "high" }),
    "patch_file",
  );
  const patch = "--- a/gone.txt\n+++ /dev/null\n@@ -1,1 +0,0 @@\n-one\n";
  await invokePatchFile(patchTool, basePath, {
    format: "unified_diff",
    patch,
    strip: 1,
    dryRun: false,
    riskLevel: "low",
  });
  assert.equal(requests.length, 1);
  assert.match(requests[0].content, /gone\.txt/);
  assert.equal(requests[0].content.includes("/dev/null"), false);
  await assert.rejects(() => fs.stat(path.join(basePath, "gone.txt")), /ENOENT/);
});
