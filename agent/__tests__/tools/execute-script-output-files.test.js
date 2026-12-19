/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createLocator } from "@noobot/shared/locator";
import { TOOL_MANUAL_PROVIDER } from "@noobot/model-protocol";
import { runWithToolNameBinding } from "@noobot/model-protocol/tool-binding-scope-node";
import { resolveDirectToolNameBinding } from "../../src/tools/core/structured-tool.js";
import { mergeTransferEnvelopes } from "@noobot/semantic-transfer-protocol";
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";
import { planScriptOutputs } from "../../src/tools/execution/script-tool/output-files.js";
import { commitWorkspaceChanges } from "../../src/tools/execution/runtime/transfer-commit.js";
import {
  snapshotWorkspace,
  validateManifest,
} from "../../src/tools/execution/runtime/transfer-workspace.js";
import { ERROR_CODE } from "../../src/shared/errors/constants.js";
import {
  test,
  assert,
  fs,
  os,
  path,
  createScriptTool,
  buildAgentContext,
  parseToolResult,
  buildAttachmentService,
} from "./helpers/file-script-length-guards-helper.js";
import { createTestAttachmentService } from "../helpers/test-runtime-context.js";
import { nodeScriptCommand } from "../helpers/node-script-command.js";

const TEST_TRANSFER_IDENTITY = Object.freeze({
  transferId: "transfer:test:execute-script:output-files",
  presentationMessageId: "message:test-output-files",
  sessionId: "test-output-files",
  turnScopeId: "turn:test-output-files",
  runId: "run:test-output-files",
  producer: { type: "tool", id: "call:test-output-files" },
});

const localCapabilities = { provider: "local", shell: true };
function buildHostTool(basePath, attachmentService, attachments) {
  const tools = createScriptTool({
    executionCapabilities: localCapabilities,
    agentContext: buildAgentContext(basePath, "primary-user", {
      identity: {
        sessionId: TEST_TRANSFER_IDENTITY.sessionId,
        turnScopeId: TEST_TRANSFER_IDENTITY.turnScopeId,
      },
      runtime: {
        sessionManager: {
          async commitAuthorityEvent() {
            return { committed: true };
          },
        },
        globalConfig: {
          security: { executionIsolation: { mode: "host" } },
          ...(attachments ? { attachments } : {}),
        },
        attachmentService,
        systemRuntime: { config: { safeConfirm: false }, isSuperUser: true },
      },
    }),
  });
  const tool = tools.find((item) => item?.name === "execute_script");
  assert.ok(tool);
  return tool;
}

for (const provider of ["ubuntu", "termux"]) {
  test(`execute_script: ${provider} validates transfer paths before running`, async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-output-"));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const agentContext = buildAgentContext(root, "primary-user", {
      runtime: { systemRuntime: { isSuperUser: true, config: { safeConfirm: false } } },
    });
    const [tool] = createScriptTool({
      agentContext,
      executionCapabilities: { provider, shell: true },
    });
    const binding = resolveDirectToolNameBinding(agentContext.bindings.runtime, tool);
    const manual = runWithToolNameBinding(binding, () => tool[TOOL_MANUAL_PROVIDER]());
    assert.equal(manual.params.outputFiles, tool.schema.shape.outputFiles.description);
    assert.match(tool.schema.shape.outputFiles.description, /report\.docx/);
    for (const file of ["/tmp/产品介绍.docx", "/workspace/report.docx", "../a", "runtime/a"]) {
      await assert.rejects(
        () => invokeScript(tool, { command: "true", riskLevel: "low", outputFiles: [file] }),
        (error) => {
          assert.equal(error.code, ERROR_CODE.RECOVERABLE_PATH_OUT_OF_SCOPE);
          assert.match(error.message, /report\.docx/u);
          assert.ok(manual.params.outputFiles.includes(error.details.hint));
          return true;
        },
      );
    }
  });
}

test("execute_script: transfer preserves workspace and authorized host paths", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-host-output-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const { captured, service } = buildCapturingAttachmentService();
  const agentContext = buildAgentContext(root, "primary-user", {
    identity: {
      sessionId: TEST_TRANSFER_IDENTITY.sessionId,
      turnScopeId: TEST_TRANSFER_IDENTITY.turnScopeId,
    },
    runtime: {
      attachmentService: service,
      sessionManager: {
        async commitAuthorityEvent() {
          return { committed: true };
        },
      },
      systemRuntime: { isSuperUser: true },
    },
  });
  const plan = (...outputFiles) =>
    planScriptOutputs({ agentContext, workspaceAccess: "transfer", outputFiles });
  const name = "产品介绍.docx";
  const filename = path.join(root, name);
  await assert.rejects(plan(name, filename), { code: ERROR_CODE.RECOVERABLE_INVALID_INPUT });
  await fs.writeFile(filename, "existing");
  const before = await snapshotWorkspace(root);
  const outputs = await plan(filename);
  const commit = (after) =>
    commitWorkspaceChanges({
      root,
      before,
      after,
      prepareOutputs: outputs.prepareOutputs,
      authorize: () => assert.fail("unexpected mutation"),
    });
  await assert.rejects(commit([]), { code: ERROR_CODE.RECOVERABLE_FILE_NOT_FOUND });
  const after = await snapshotWorkspace(root, undefined, validateManifest(before));
  assert.deepEqual(await commit(after), []);
  await fs.writeFile(filename, "subsequent version");
  await outputs.publish({
    runtime: agentContext.bindings.runtime,
    identity: TEST_TRANSFER_IDENTITY,
    runResult: { termination: "exited", exitCode: 0 },
  });
  assert.equal(Buffer.from(captured[0].contentBase64, "base64").toString(), "existing");
});

function buildCapturingAttachmentService() {
  const captured = [];
  const base = buildAttachmentService();
  return {
    captured,
    service: createTestAttachmentService({
      async ingestGeneratedArtifacts(payload = {}) {
        captured.push(...(Array.isArray(payload.artifacts) ? payload.artifacts : []));
        return base.ingestGeneratedArtifacts(payload);
      },
    }),
  };
}

function invokeScript(tool, args) {
  return tool.invoke(args, { configurable: { transferIdentity: TEST_TRANSFER_IDENTITY } });
}

for (const executionMode of ["background", "foreground"]) {
  test(`execute_script: ${executionMode} stdout/stderr 与 outputFiles 使用独立传输身份`, async (t) => {
    const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-script-transfer-parts-"));
    t.after(() => fs.rm(basePath, { recursive: true, force: true }));
    const { captured, service } = buildCapturingAttachmentService();
    const tool = buildHostTool(basePath, service);
    const output = "x".repeat(LENGTH_THRESHOLDS.semanticTransfer.toolResultInlineChars + 1);
    const result = parseToolResult(
      await invokeScript(tool, {
        command: await nodeScriptCommand(
          basePath,
          `
          import { writeFile } from 'node:fs/promises';
          await writeFile('普通 文件.txt', 'report');
          process.stdout.write('x'.repeat(${output.length}));
          process.stderr.write('diagnostic');
        `,
        ),
        executionMode,
        riskLevel: "low",
        outputFiles: [path.join(basePath, "普通 文件.txt")],
      }),
    );
    assert.equal(result.ok, true);
    const envelopes = mergeTransferEnvelopes(result.transferEnvelopes);
    assert.equal(envelopes.length, 2);
    assert.equal(new Set(envelopes.map((item) => item.transferId)).size, 2);
    for (const envelope of envelopes) {
      assert.equal(envelope.presentationMessageId, TEST_TRANSFER_IDENTITY.presentationMessageId);
      assert.equal(envelope.identity.producer.id, TEST_TRANSFER_IDENTITY.producer.id);
    }
    assert.equal(envelopes.flatMap((item) => item.payload.attachments).length, 3);
    assert.equal(result.outputResources.length, 1);
    assert.equal(
      result.outputResources[0].attachment.attachmentId,
      envelopes
        .flatMap((item) => item.payload.attachments)
        .find((item) => item.name === "普通 文件.txt").identity.attachmentId,
    );
    assert.equal(
      Buffer.from(
        captured.find((item) => item.name === "execute-script-stdout.txt").contentBase64,
        "base64",
      ).toString(),
      output,
    );
    assert.equal(
      Buffer.from(
        captured.find((item) => item.name === "execute-script-stderr.txt").contentBase64,
        "base64",
      ).toString(),
      "diagnostic",
    );
  });
}

for (const executionMode of ["foreground", "background"]) {
  test(`execute_script: ${executionMode} 执行失败不收集声明输出`, async (t) => {
    const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-failed-script-output-"));
    t.after(() => fs.rm(basePath, { recursive: true, force: true }));
    const { captured, service } = buildCapturingAttachmentService();
    const result = parseToolResult(
      await invokeScript(buildHostTool(basePath, service), {
        command: await nodeScriptCommand(
          basePath,
          "import { writeFile } from 'node:fs/promises'; await writeFile('partial.txt', 'partial'); process.exitCode = 7;",
        ),
        executionMode,
        riskLevel: "low",
        outputFiles: [path.join(basePath, "partial.txt"), path.join(basePath, "not-written.txt")],
      }),
    );
    assert.equal(result.termination, "exited");
    assert.equal(result.exitCode, 7);
    assert.ok(!Object.hasOwn(result, "outputResources"));
    assert.ok(!captured.some(({ name }) => name === "partial.txt"));
  });
}

test("execute_script: outputFiles 登记为附件并写入规范化 origin", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-script-output-files-"));
  const { captured, service } = buildCapturingAttachmentService();
  const tool = buildHostTool(basePath, service);
  const filePath = path.join(basePath, "report.xlsx");

  const result = parseToolResult(
    await invokeScript(tool, {
      command: await nodeScriptCommand(
        basePath,
        `
        import { writeFile } from 'node:fs/promises';
        await writeFile(${JSON.stringify(filePath)}, 'data');
      `,
      ),
      riskLevel: "low",
      outputFiles: [filePath],
    }),
  );

  assert.equal(result.ok, true);
  assert.equal(Array.isArray(result.transferEnvelopes), true);
  assert.ok(result.transferEnvelopes.length >= 1);
  assert.equal("outputResources" in result, true);
  assert.equal(result.outputResources.length, 1);
  assert.equal(result.outputResources[0].source, "attachment");
  assert.equal(captured.length, 1);
  assert.equal(captured[0].name, "report.xlsx");

  assert.deepEqual(captured[0].origin, { view: "workspace", path: "report.xlsx" });
  assert.deepEqual(result.outputResources[0].origin, captured[0].origin);
  assert.equal(Buffer.from(captured[0].contentBase64, "base64").toString(), "data");
});

test("execute_script: 超管工作区外的 outputFiles 以 host locator 记录 origin", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-script-output-host-"));
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-script-output-host-out-"));
  const { captured, service } = buildCapturingAttachmentService();
  const tool = buildHostTool(basePath, service);
  const filePath = path.join(outside, "report.xlsx");

  const result = parseToolResult(
    await invokeScript(tool, {
      command: await nodeScriptCommand(
        basePath,
        `
        import { writeFile } from 'node:fs/promises';
        await writeFile(${JSON.stringify(filePath)}, 'data');
      `,
      ),
      riskLevel: "low",
      outputFiles: [filePath],
    }),
  );

  assert.equal(result.ok, true);
  assert.equal(captured.length, 1);
  assert.deepEqual(captured[0].origin, createLocator({ view: "host", path: filePath }));
  assert.deepEqual(result.outputResources[0].origin, captured[0].origin);
});

test("execute_script: outputFiles 声明不存在的文件时明确失败且不登记", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-script-output-missing-"));
  const { captured, service } = buildCapturingAttachmentService();
  const tool = buildHostTool(basePath, service);
  const missingPath = path.join(basePath, "never-created.xlsx");
  const command = await nodeScriptCommand(basePath, "process.stdout.write('ok');");

  await assert.rejects(
    () =>
      invokeScript(tool, {
        command,
        riskLevel: "low",
        outputFiles: [missingPath],
      }),
    (error) => error?.code === ERROR_CODE.RECOVERABLE_FILE_NOT_FOUND,
  );
  assert.equal(captured.length, 0);
});

test("output publication authority is required before a command can write", async (context) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-output-authority-"));
  context.after(() => fs.rm(root, { recursive: true, force: true }));
  const { service } = buildCapturingAttachmentService();
  const tool = buildHostTool(root, service);
  const command = await nodeScriptCommand(
    root,
    "import { writeFile } from 'node:fs/promises'; await writeFile('output', 'data');",
  );
  const transferIdentity = { ...TEST_TRANSFER_IDENTITY, sessionId: "different-session" };
  await assert.rejects(
    tool.invoke(
      { command, riskLevel: "low", outputFiles: ["output"] },
      { configurable: { transferIdentity } },
    ),
    /Session file delivery requires/,
  );
  await assert.rejects(fs.stat(path.join(root, "output")), { code: "ENOENT" });
});

test("execute_script: outputFiles 单文件超出附件策略时明确失败且不登记", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-script-output-limit-"));
  const { captured, service } = buildCapturingAttachmentService();
  const tool = buildHostTool(basePath, service, { maxFileSizeBytes: 1 });
  const filePath = path.join(basePath, "big.xlsx");
  const command = await nodeScriptCommand(
    basePath,
    `
    import { writeFile } from 'node:fs/promises';
    await writeFile(${JSON.stringify(filePath)}, 'abcdef');
  `,
  );

  await assert.rejects(
    () =>
      invokeScript(tool, {
        command,
        riskLevel: "low",
        outputFiles: [filePath],
      }),
    (error) => error?.code === ERROR_CODE.RECOVERABLE_ATTACHMENT_FILE_SIZE_LIMIT_EXCEEDED,
  );
  assert.equal(captured.length, 0);
});

test("execute_script: 非超管 host 路径 outputFiles 被拒且不登记", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-script-output-deny-"));
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-script-output-outside-"));
  const outsideFile = path.join(outside, "secret.xlsx");
  await fs.writeFile(outsideFile, "secret");
  const { captured, service } = buildCapturingAttachmentService();
  const tools = createScriptTool({
    executionCapabilities: localCapabilities,
    agentContext: buildAgentContext(basePath, "regular-user", {
      runtime: {
        globalConfig: { security: { executionIsolation: { mode: "sandbox" } } },
        attachmentService: service,
      },
    }),
  });
  const tool = tools.find((item) => item?.name === "execute_script");
  assert.ok(tool);

  await assert.rejects(
    () => invokeScript(tool, { command: "true", riskLevel: "low", outputFiles: [outsideFile] }),
    (error) => error?.code === ERROR_CODE.RECOVERABLE_PATH_OUT_OF_SCOPE,
  );
  assert.equal(captured.length, 0);
});

test("execute_script: 越权 outputFiles 在命令执行前被拒，命令不产生副作用", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-script-output-preflight-"));
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-script-output-preflight-out-"));
  const marker = path.join(basePath, "command-ran.marker");
  const { captured, service } = buildCapturingAttachmentService();
  const tools = createScriptTool({
    executionCapabilities: localCapabilities,
    agentContext: buildAgentContext(basePath, "regular-user", {
      runtime: {
        globalConfig: { security: { executionIsolation: { mode: "sandbox" } } },
        attachmentService: service,
      },
    }),
  });
  const tool = tools.find((item) => item?.name === "execute_script");
  assert.ok(tool);

  await assert.rejects(
    () =>
      invokeScript(tool, {
        command: `touch "${marker}"`,
        riskLevel: "low",
        outputFiles: [path.join(outside, "secret.xlsx")],
      }),
    (error) => error?.code === ERROR_CODE.RECOVERABLE_PATH_OUT_OF_SCOPE,
  );
  await assert.rejects(() => fs.access(marker));
  assert.equal(captured.length, 0);
});
