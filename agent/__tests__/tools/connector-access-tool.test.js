/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createConfigSnapshot } from "@noobot/agent-config-protocol";
import { createConnectorAccessTool } from "../../src/tools/connectors/connector-access-tool.js";
import { CONNECTOR_ARTIFACT_KIND } from "@noobot/connector-protocol";

const accesses = [];
const connectorAccess = {
  access: async ({ request }) => {
    accesses.push(request);
    if (request.input.command === "fail") {
      return {
        ok: false,
        code: "connector_execution_failed",
        error: "ssh command exited with code 2",
        output: { stdout: "", stderr: "boom", exitCode: 2 },
      };
    }
    return { ok: true, output: { echoed: request.input.command } };
  },
  listUserConnectors: async () => [],
};

function createScope(selectedConnectorIds = ["con_selected"]) {
  return {
    bindings: {
      tools: [{ name: "access_connector" }],
      runtime: {
        globalConfig: {},
        userConfig: {},
        configSnapshot: createConfigSnapshot(),
        sharedTools: { connectorAccess },
        systemRuntime: { userId: "u1", sessionId: "s1", config: { selectedConnectorIds } },
      },
    },
  };
}

test("connector files require the current tool identity and a committed session publication", async () => {
  const agentContext = createScope();
  const runtime = agentContext.bindings.runtime;
  runtime.systemRuntime.turnScopeId = "turn-1";
  const transferIdentity = {
    transferId: "transfer-1",
    presentationMessageId: "message-1",
    runId: "run-1",
    sessionId: "s1",
    turnScopeId: "turn-1",
    producer: { type: "tool", id: "call-1" },
  };
  const ingested = [];
  runtime.attachmentService = {
    async ingestGeneratedArtifacts(request) {
      ingested.push(request);
      return request.artifacts.map(({ name, mimeType }) => ({
        name,
        mimeType,
        size: 1,
        attachmentId: "file-1",
        sessionId: request.sessionId,
        attachmentSource: request.attachmentSource,
      }));
    },
  };
  const commits = [];
  runtime.sessionManager = {
    async commitAuthorityEvent(event) {
      commits.push(event);
      return { committed: true, deduplicated: true };
    },
  };
  runtime.sharedTools.connectorAccess = {
    ...connectorAccess,
    async access({ context }) {
      const { attachments } = await context.artifactSink(
        [{ name: "frame.png", mimeType: "image/png", contentBase64: "AQ==" }],
        { kind: CONNECTOR_ARTIFACT_KIND.SESSION_FILE, generationSource: "fixture_capture" },
      );
      return { ok: true, output: { attachments } };
    },
  };
  const [tool] = createConnectorAccessTool({ agentContext });
  const invoke = (identity) =>
    tool.invoke(
      { connector_id: "con_selected", operation: "capture", input: {} },
      { configurable: { transferIdentity: identity } },
    );
  await assert.rejects(invoke(undefined), /producing tool call/);
  await assert.rejects(invoke({ ...transferIdentity, sessionId: "other" }), /producing tool call/);
  assert.equal(ingested.length, 0);
  const result = JSON.parse(await invoke(transferIdentity));
  assert.equal(ingested[0].attachmentSource, "session-artifact");
  assert.deepEqual(ingested[0].delivery, {
    executionKey: JSON.stringify(["run-1", "transfer-1"]),
    outputKeys: ["frame.png"],
    toolId: "access_connector",
  });
  assert.equal(commits.length, 1);
  assert.equal(result.artifactPublication.status, "published");
  assert.equal(result.outputResources.length, 1);
  assert.equal(result.transferEnvelopes.length, 1);
  runtime.sessionManager.commitAuthorityEvent = async () => ({ committed: false });
  await assert.rejects(invoke(transferIdentity), /registration_unconfirmed/);
});

test("Agent exposes only the direct generic connector access tool", () => {
  assert.deepEqual(
    createConnectorAccessTool({ agentContext: createScope() }).map((tool) => tool.name),
    ["access_connector"],
  );
});

test("access_connector requires an explicitly selected connector id", async () => {
  const tool = createConnectorAccessTool({ agentContext: createScope() })[0];
  await assert.rejects(
    () => tool.invoke({ connector_id: "con_other", operation: "execute", input: {} }),
    /not selected/,
  );
});

test("access_connector delegates the generic operation through the protocol port", async () => {
  const tool = createConnectorAccessTool({ agentContext: createScope() })[0];
  const result = JSON.parse(
    await tool.invoke({
      connector_id: "con_selected",
      operation: "execute",
      input: { command: "SELECT 1" },
    }),
  );
  assert.equal(result.ok, true);
  assert.equal(result.output.echoed, "SELECT 1");
  assert.equal(accesses.length, 1);
});

test("access_connector carries the connector failure contract into the tool result", async () => {
  const tool = createConnectorAccessTool({ agentContext: createScope() })[0];
  const result = JSON.parse(
    await tool.invoke({
      connector_id: "con_selected",
      operation: "execute",
      input: { command: "fail" },
    }),
  );
  assert.equal(result.ok, false);
  assert.equal(Object.hasOwn(result, "status"), false);
  assert.equal(result.code, "connector_execution_failed");
  assert.equal(result.error, "ssh command exited with code 2");
  assert.equal(result.output.exitCode, 2);
});

test("access_connector preserves the original port exception and reports a defined error code", async () => {
  const cause = new Error("connector backend unavailable");
  const agentContext = createScope();
  agentContext.bindings.runtime.sharedTools.connectorAccess = {
    ...connectorAccess,
    access: async () => {
      throw cause;
    },
  };
  const tool = createConnectorAccessTool({ agentContext })[0];
  await assert.rejects(
    tool.invoke({ connector_id: "con_selected", operation: "execute", input: {} }),
    (error) => {
      assert.equal(error.code, "RECOVERABLE_CONNECTOR_ACCESS_FAILED");
      assert.equal(error.level, "recoverable");
      assert.equal(error.message, cause.message);
      assert.equal(error.cause, cause);
      return true;
    },
  );
});
