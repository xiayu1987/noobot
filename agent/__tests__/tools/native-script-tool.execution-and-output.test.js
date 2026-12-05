/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createNativeScriptTool } from "../../src/tools/execution/native-script-tool.js";

import { createTestAgentExecutionScope } from "../helpers/agent-execution-scope.js";
import { IDENTITY, createRuntime, hasFfmpegCapabilities } from "./native-script-tool.fixtures.js";
import { SCRIPT_FAILURE_CODE } from "@noobot/execution-isolation-protocol";
import { createTestAttachmentService } from "../helpers/test-runtime-context.js";

test("execute_native_script injects capabilities and persists task output", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-native-script-"));
  await fs.writeFile(path.join(basePath, "input.txt"), "source", "utf8");
  let persistedRequest = null;
  const runtime = createRuntime(basePath, {
    attachmentService: createTestAttachmentService({
      async ingestGeneratedArtifacts(request) {
        persistedRequest = request;
        return request.artifacts.map((artifact, index) => ({
          attachmentId: `native-output-${index}`,
          sessionId: request.sessionId,
          attachmentSource: request.attachmentSource,
          name: artifact.name,
          mimeType: artifact.mimeType,
          size: Buffer.from(artifact.contentBase64, "base64").length,
        }));
      },
    }),
  });
  const [tool] = createNativeScriptTool({
    agentContext: createTestAgentExecutionScope(runtime, {
      tools: [{ name: "execute_native_script" }],
    }),
  });
  assert.match(tool.description, /help.*execute_native_script/);
  assert.doesNotMatch(tool.description, /output:\/\//);
  assert.match(tool.schema.shape.script_body.description, /help.*execute_native_script/);
  assert.match(tool.schema.shape.inputs.description, /\{ source:/);
  const result = JSON.parse(
    await tool.invoke(
      {
        inputs: [{ source: "input.txt" }],
        arguments: { suffix: "done" },
        script_body: `
const inputFile = await files.input(0);
const outputFile = await output.file("report/result.txt");
const source = await files.readText(inputFile);
await files.writeText(outputFile, source + ":" + args.suffix);
log("completed");
`,
      },
      { configurable: { transferIdentity: IDENTITY } },
    ),
  );

  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.execution, {
    view: "native_host_restricted",
    provider: "host",
  });
  assert.equal("path_view" in result, false);
  assert.equal(result.output_file_count, 1);
  assert.equal("script_result" in result, false);
  assert.match(result.stdout, /completed/);
  assert.equal(persistedRequest.generationSource, "execute_native_script");
  assert.equal(persistedRequest.artifacts[0].name, "report__result.txt");
  assert.equal(
    Buffer.from(persistedRequest.artifacts[0].contentBase64, "base64").toString(),
    "source:done",
  );
  const taskRoot = path.join(basePath, "runtime", "native_tasks");
  assert.deepEqual(await fs.readdir(taskRoot), []);
});

test("execute_native_script returns the top-level JSON value as script_result", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-native-result-"));
  const runtime = createRuntime(basePath);
  const [tool] = createNativeScriptTool({
    agentContext: createTestAgentExecutionScope(runtime, {
      tools: [{ name: "execute_native_script" }],
    }),
  });
  const result = JSON.parse(
    await tool.invoke(
      {
        arguments: { expected: 3 },
        script_body: `
const checks = [1, 2, 3].map((value) => ({ value, passed: value <= args.expected }));
return { passed: checks.every((check) => check.passed), checks, empty: null };
`,
      },
      { configurable: { transferIdentity: IDENTITY } },
    ),
  );

  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.script_result, {
    passed: true,
    checks: [
      { value: 1, passed: true },
      { value: 2, passed: true },
      { value: 3, passed: true },
    ],
    empty: null,
  });
});

test("execute_native_script rejects a non-JSON return value", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-native-invalid-result-"));
  const runtime = createRuntime(basePath);
  const [tool] = createNativeScriptTool({
    agentContext: createTestAgentExecutionScope(runtime, {
      tools: [{ name: "execute_native_script" }],
    }),
  });
  const result = JSON.parse(
    await tool.invoke(
      { script_body: "return { valid: true, invalid: undefined };" },
      { configurable: { transferIdentity: IDENTITY } },
    ),
  );

  assert.equal(result.ok, false);
  assert.equal("script_result" in result, false);
  assert.match(
    result.error,
    /script return value must be JSON-serializable: unsupported undefined/,
  );
});

test("execute_native_script rejects implicit toJSON and oversized return values", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-native-result-contract-"));
  const runtime = createRuntime(basePath);
  const [tool] = createNativeScriptTool({
    agentContext: createTestAgentExecutionScope(runtime, {
      tools: [{ name: "execute_native_script" }],
    }),
  });

  for (const [scriptBody, expected] of [
    ["return { toJSON() { return { hidden: true }; } };", /unsupported function value/],
    ['return "x".repeat(300000);', /script return value exceeds 262144 bytes/],
  ]) {
    const result = JSON.parse(
      await tool.invoke(
        { script_body: scriptBody },
        { configurable: { transferIdentity: IDENTITY } },
      ),
    );
    assert.equal(result.ok, false);
    assert.equal("script_result" in result, false);
    assert.match(result.error, expected);
  }
});

test("execute_native_script projects runtime roots but preserves caller path data", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-native-redaction-"));
  await fs.writeFile(path.join(basePath, "input.txt"), "source", "utf8");
  let persistedRequest = null;
  const runtime = createRuntime(basePath, {
    attachmentService: createTestAttachmentService({
      async ingestGeneratedArtifacts(request) {
        persistedRequest = request;
        return request.artifacts.map((artifact, index) => ({
          attachmentId: `redaction-${index}`,
          sessionId: request.sessionId,
          attachmentSource: request.attachmentSource,
          name: artifact.name,
          mimeType: artifact.mimeType,
          size: Buffer.from(artifact.contentBase64, "base64").length,
        }));
      },
    }),
  });
  const [tool] = createNativeScriptTool({
    agentContext: createTestAgentExecutionScope(runtime, {
      tools: [{ name: "execute_native_script" }],
    }),
  });
  const result = JSON.parse(
    await tool.invoke(
      {
        inputs: [{ source: "input.txt" }],
        arguments: { nested: { hostPath: "/home/private/source.txt" } },
        script_body: `
const source = await files.input(0);
const target = await output.file("reports/paths.json");
log({ source, target, nested: args.nested });
await files.writeJson(target, { source, target, nested: args.nested });
return { source, target, nested: args.nested };
`,
      },
      { configurable: { transferIdentity: IDENTITY } },
    ),
  );

  assert.equal(result.ok, true, JSON.stringify(result));
  assert.match(result.stdout, /input:\/\/0/);
  assert.match(result.stdout, /output:\/\/reports\/paths\.json/);
  assert.match(result.stdout, /\/home\/private\/source\.txt/);
  assert.deepEqual(result.script_result, {
    source: "input://0",
    target: "output://reports/paths.json",
    nested: { hostPath: "/home/private/source.txt" },
  });
  const persistedJson = Buffer.from(persistedRequest.artifacts[0].contentBase64, "base64").toString(
    "utf8",
  );
  assert.deepEqual(JSON.parse(persistedJson), {
    source: "input://0",
    target: "output://reports/paths.json",
    nested: { hostPath: "/home/private/source.txt" },
  });
});

test("execute_native_script reads generated output and temporary text through task paths", async (t) => {
  if (!(await hasFfmpegCapabilities())) {
    t.skip("FFmpeg and FFprobe are not installed");
    return;
  }
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-native-readback-"));
  let persistedRequest = null;
  const runtime = createRuntime(basePath, {
    attachmentService: createTestAttachmentService({
      async ingestGeneratedArtifacts(request) {
        persistedRequest = request;
        return request.artifacts.map((artifact, index) => ({
          attachmentId: `readback-${index}`,
          sessionId: request.sessionId,
          attachmentSource: request.attachmentSource,
          name: artifact.name,
          mimeType: artifact.mimeType,
          size: Buffer.from(artifact.contentBase64, "base64").length,
        }));
      },
    }),
  });
  const [tool] = createNativeScriptTool({
    agentContext: createTestAgentExecutionScope(runtime, {
      tools: [{ name: "execute_native_script" }],
    }),
  });
  const result = JSON.parse(
    await tool.invoke(
      {
        script_body: `
const temporary = await output.tempFile("intermediate.json");
await ffmpeg.run({ args: ["-f", "lavfi", "-i", "anullsrc=duration=0.01", "-f", "ffmetadata", temporary] });
const generated = await output.file("result.json");
await files.writeJson(generated, { status: "ready" });
const parsed = await files.readJson(generated);
const temporaryText = await files.readText(temporary);
log(parsed.status, temporaryText);
`,
      },
      { configurable: { transferIdentity: IDENTITY } },
    ),
  );

  assert.equal(result.ok, true, JSON.stringify(result));
  assert.match(result.stdout, /ready/);
  assert.match(result.stdout, /FFMETADATA/);
  assert.equal(persistedRequest.artifacts.length, 1);
  assert.equal(persistedRequest.artifacts[0].name, "result.json");
});

test("execute_native_script writes and reads temporary text and JSON without collecting attachments", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-native-temp-write-"));
  const runtime = createRuntime(basePath);
  const [tool] = createNativeScriptTool({
    agentContext: createTestAgentExecutionScope(runtime, {
      tools: [{ name: "execute_native_script" }],
    }),
  });
  const result = JSON.parse(
    await tool.invoke(
      {
        script_body: `
const temporaryText = await output.tempFile("temporary.txt");
const temporaryJson = await output.tempFile("temporary.json");
await files.writeText(temporaryText, "temporary-content");
await files.writeJson(temporaryJson, { status: "ready" });
log(await files.readText(temporaryText), (await files.readJson(temporaryJson)).status);
`,
      },
      { configurable: { transferIdentity: IDENTITY } },
    ),
  );

  assert.equal(result.ok, true, JSON.stringify(result));
  assert.match(result.stdout, /temporary-content ready/);
  assert.equal(result.output_file_count, 0);
  assert.deepEqual(result.transferEnvelopes, []);
});

test("execute_native_script exposes output.directory and awaited task paths as strings", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-native-output-tokens-"));
  const runtime = createRuntime(basePath);
  const [tool] = createNativeScriptTool({
    agentContext: createTestAgentExecutionScope(runtime, {
      tools: [{ name: "execute_native_script" }],
    }),
  });
  const result = JSON.parse(
    await tool.invoke(
      {
        script_body: `
const outputFile = await output.file("result.txt");
const tempFile = await output.tempFile("scratch.bin");
const tempDirectory = await output.tempDirectory("scratch");
return {
  directory: output.directory,
  directoryType: typeof output.directory,
  outputFile,
  tempFile,
  tempDirectory,
};
`,
      },
      { configurable: { transferIdentity: IDENTITY } },
    ),
  );

  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.script_result, {
    directory: "output://",
    directoryType: "string",
    outputFile: "output://result.txt",
    tempFile: "temp://scratch.bin",
    tempDirectory: "temp://scratch",
  });
});

test("execute_native_script joins a temp directory token with a file name exactly once", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-native-temp-directory-"));
  const runtime = createRuntime(basePath);
  const [tool] = createNativeScriptTool({
    agentContext: createTestAgentExecutionScope(runtime, {
      tools: [{ name: "execute_native_script" }],
    }),
  });
  const result = JSON.parse(
    await tool.invoke(
      {
        script_body: `
const directory = await output.tempDirectory("nested");
const temporary = await output.tempFile(directory, "report.txt");
await files.writeText(temporary, "ready");
log(temporary, await files.readText(temporary));
`,
      },
      { configurable: { transferIdentity: IDENTITY } },
    ),
  );

  assert.equal(result.ok, true, JSON.stringify(result));
  assert.match(result.stdout, /temp:\/\/nested\/report\.txt ready/);
  assert.doesNotMatch(result.stdout, /temp:\/\/temp:\/\//);
});

test("execute_native_script publishes zero-byte output with the same count as its attachments", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-native-empty-output-"));
  const runtime = createRuntime(basePath, {
    attachmentService: createTestAttachmentService({
      async ingestGeneratedArtifacts(request) {
        return request.artifacts.map((artifact, index) => ({
          attachmentId: `empty-output-${index}`,
          sessionId: request.sessionId,
          attachmentSource: request.attachmentSource,
          name: artifact.name,
          mimeType: artifact.mimeType,
          size: Buffer.from(artifact.contentBase64, "base64").length,
        }));
      },
    }),
  });
  const [tool] = createNativeScriptTool({
    agentContext: createTestAgentExecutionScope(runtime, {
      tools: [{ name: "execute_native_script" }],
    }),
  });
  const result = JSON.parse(
    await tool.invoke(
      {
        script_body: `
const target = await output.file("empty.bin");
await files.writeText(target, "");
`,
      },
      { configurable: { transferIdentity: IDENTITY } },
    ),
  );

  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.output_file_count, 1);
  assert.equal(result.output_bytes, 0);
  assert.equal(result.transferEnvelopes[0].payload.attachments.length, 1);
  assert.equal(result.transferEnvelopes[0].payload.attachments[0].name, "empty.bin");
  assert.equal(result.transferEnvelopes[0].payload.attachments[0].size, 0);
});

test("execute_native_script promotes temporary binary bytes into a formal output attachment", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-native-binary-"));
  const sourceBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff]);
  await fs.writeFile(path.join(basePath, "source.bin"), sourceBytes);
  let persistedRequest = null;
  const runtime = createRuntime(basePath, {
    attachmentService: createTestAttachmentService({
      async ingestGeneratedArtifacts(request) {
        persistedRequest = request;
        return request.artifacts.map((artifact, index) => ({
          attachmentId: `binary-${index}`,
          sessionId: request.sessionId,
          attachmentSource: request.attachmentSource,
          name: artifact.name,
          mimeType: artifact.mimeType,
          size: Buffer.from(artifact.contentBase64, "base64").length,
        }));
      },
    }),
  });
  const [tool] = createNativeScriptTool({
    agentContext: createTestAgentExecutionScope(runtime, {
      tools: [{ name: "execute_native_script" }],
    }),
  });
  const result = JSON.parse(
    await tool.invoke(
      {
        inputs: [{ source: "source.bin" }],
        script_body: `
const declared = await files.input(0);
const encoded = await files.readBase64(declared);
const staged = await output.tempFile("staged.bin");
await files.writeBase64(staged, encoded);
const copied = await output.file("copied.bin");
await files.copy(staged, copied);
const promoted = await output.file("promoted.bin");
await files.writeBase64(promoted, encoded);
log("encoded:" + encoded);
`,
      },
      { configurable: { transferIdentity: IDENTITY } },
    ),
  );

  assert.equal(result.ok, true, JSON.stringify(result));
  assert.match(result.stdout, new RegExp(`encoded:${sourceBytes.toString("base64")}`));
  assert.equal(result.output_file_count, 2);
  const artifactsByName = new Map(
    persistedRequest.artifacts.map((artifact) => [artifact.name, artifact]),
  );
  assert.deepEqual([...artifactsByName.keys()].sort(), ["copied.bin", "promoted.bin"]);
  for (const name of ["copied.bin", "promoted.bin"]) {
    assert.deepEqual(
      Buffer.from(artifactsByName.get(name).contentBase64, "base64"),
      sourceBytes,
      `${name} must preserve the exact source bytes`,
    );
  }
});

test("execute_native_script does not publish files from a failed script", async (t) => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-native-failed-output-"));
  t.after(() => fs.rm(basePath, { recursive: true, force: true }));
  const runtime = createRuntime(basePath, {
    attachmentService: createTestAttachmentService({
      async ingestGeneratedArtifacts() {
        assert.fail("failed script must not ingest generated attachments");
      },
    }),
  });
  const [tool] = createNativeScriptTool({
    agentContext: createTestAgentExecutionScope(runtime, {
      tools: [{ name: "execute_native_script" }],
    }),
  });
  const result = JSON.parse(
    await tool.invoke(
      {
        script_body: `
const target = await output.file("incomplete.txt");
await files.writeText(target, "partial output");
throw new Error("report generation failed");
`,
      },
      { configurable: { transferIdentity: IDENTITY } },
    ),
  );
  assert.equal(result.code, SCRIPT_FAILURE_CODE.script_failed);
  assert.equal(result.output_file_count, 0);
  assert.deepEqual(result.transferEnvelopes, []);
});

test("execute_native_script rejects non-base64 content before writing binary bytes", async () => {
  const basePath = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-native-binary-invalid-"));
  const runtime = createRuntime(basePath);
  const [tool] = createNativeScriptTool({
    agentContext: createTestAgentExecutionScope(runtime, {
      tools: [{ name: "execute_native_script" }],
    }),
  });
  const result = JSON.parse(
    await tool.invoke(
      {
        script_body: `
const target = await output.file("broken.bin");
await files.writeBase64(target, "not base64 !!");
`,
      },
      { configurable: { transferIdentity: IDENTITY } },
    ),
  );

  assert.equal(result.ok, false, JSON.stringify(result));
  assert.equal(result.code, SCRIPT_FAILURE_CODE.script_failed);
  assert.equal(result.exitCode, 0);
  assert.match(result.error, /files\.writeBase64 requires base64 content/);
  assert.equal(result.output_file_count, 0);
});
