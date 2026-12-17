/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import { TRANSFER_VERSION } from "@noobot/semantic-transfer-protocol";
import assert from "node:assert/strict";
import path from "node:path";

import {
  createTestRuntimeContext,
  createTestAttachmentService,
} from "../helpers/test-runtime-context.js";
import { createRuntimeContext } from "../../src/runtime/runtime-context-factory.js";
import { initializeRuntimeEnvironment } from "../../src/runtime/capabilities/runtime-capability-initializer.js";
import {
  buildStaticInfo,
  resolveContextIdentityInfo,
} from "../../src/context/providers/environment-provider.js";

function buildStaticInfoFor({ runtimeBasePath, userId, globalConfig }) {
  return buildStaticInfo({
    runtimeBasePath,
    identity: resolveContextIdentityInfo({ userId, globalConfig }),
    globalConfig,
  });
}
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";

test("createRuntimeContext passes inputs through and creates turn stores", () => {
  const hookManager = { on() {}, emit() {} };
  const runtime = createTestRuntimeContext({
    basePath: "/workspace/u1",
    sharedTools: {
      customFetch: true,
    },
    runConfig: {
      streaming: false,
      hookManager,
      hooks: {
        manager: hookManager,
      },
    },
    userMessageAttachments: [{ attachmentId: "att_1" }],
  });

  assert.equal(runtime.basePath, "/workspace/u1");
  assert.equal(runtime.sharedTools.customFetch, true);
  assert.equal(runtime.hookManager, hookManager);
  assert.equal(runtime.hooks, undefined);
  assert.equal(runtime.runConfig.streaming, false);
  assert.equal(typeof runtime.currentTurnMessages.push, "function");
  assert.equal(Object.hasOwn(runtime, "currentTurnTasks"), false);
  assert.deepEqual(runtime.userMessageAttachments, [{ attachmentId: "att_1" }]);
  assert.deepEqual(runtime.attachments, []);
});

test("createRuntimeContext rejects missing or mistyped inputs", () => {
  assert.throws(() => createRuntimeContext({}), /createRuntimeContext requires: basePath,/);
  assert.throws(
    () => createTestRuntimeContext({ runConfig: null }),
    /runConfig must be a plain object/,
  );
  assert.throws(
    () => createTestRuntimeContext({ userMessageAttachments: null }),
    /userMessageAttachments must be an array/,
  );
  assert.throws(() => createTestRuntimeContext({ basePath: null }), /basePath must be a string/);
  for (const field of ["rootSessionId", "runId", "presentationMessageId"]) {
    assert.throws(
      () => createTestRuntimeContext({ systemRuntime: { [field]: "x" } }),
      new RegExp(`systemRuntime must not carry envelope identity: ${field}`),
    );
  }
});

test("buildStaticInfo exposes host default directories", () => {
  const staticInfo = buildStaticInfoFor({
    runtimeBasePath: "/host/workspaces/u1",
    userId: "u1",
    globalConfig: { workspaceRoot: "/host/workspaces" },
  });

  assert.equal(staticInfo.directories?.view, "host");
  assert.equal(staticInfo.directories?.rootDirectory, "/host/workspaces/u1");
  assert.equal(
    staticInfo.directories?.opsWorkdir,
    path.join("/host/workspaces/u1", "runtime/ops_workdir"),
  );
  assert.equal(staticInfo.directories?.currentDirectory, "/host/workspaces/u1");
  assert.deepEqual(staticInfo.directories?.allowedRoots, ["/host/workspaces/u1"]);
});

test("buildStaticInfo reports the runtime platform selected by the Android host", () => {
  const originalPlatform = process.env.NOOBOT_PLATFORM;
  process.env.NOOBOT_PLATFORM = "android";
  try {
    const staticInfo = buildStaticInfoFor({
      runtimeBasePath: "/data/user/0/dev.noobot.mobile/files/workspace/admin",
      userId: "admin",
      globalConfig: {
        workspaceRoot: "/data/user/0/dev.noobot.mobile/files/workspace",
      },
    });
    assert.equal(staticInfo.platform, "android");
  } finally {
    if (originalPlatform === undefined) delete process.env.NOOBOT_PLATFORM;
    else process.env.NOOBOT_PLATFORM = originalPlatform;
  }
});

test("buildStaticInfo exposes only the sandbox workspace view when isolation is enabled", () => {
  const staticInfo = buildStaticInfoFor({
    runtimeBasePath: "/host/workspaces/admin",
    userId: "admin",
    globalConfig: {
      workspaceRoot: "/host/workspaces",
      security: {
        executionIsolation: {
          mode: "sandbox",
          sandbox: {
            provider: "docker",
            scope: "user",
            mounts: [{ source: "/host/project", target: "/project" }],
          },
        },
      },
    },
  });

  assert.equal(staticInfo.cwd, "/workspace");
  assert.equal(staticInfo.basePath, "/workspace");
  assert.equal(staticInfo.globalDefaults.workspaceRoot, "/workspace");
  assert.equal(staticInfo.directories?.view, "sandbox");
  assert.deepEqual(staticInfo.directories?.allowedRoots, ["/workspace", "/project"]);
  assert.equal(JSON.stringify(staticInfo).includes("/host/"), false);
});

test("initializeRuntimeEnvironment wires shared tools without connector implementation state", async () => {
  const runtime = createTestRuntimeContext({
    basePath: "/host/users/u1",
    globalConfig: {
      security: {
        executionIsolation: {
          mode: "sandbox",
          sandbox: { provider: "docker", scope: "user" },
        },
      },
    },
    runConfig: { hookManager: null },
    identity: { sessionId: "s1", dialogProcessId: "dp1" },
    systemRuntime: {
      config: { allowUserInteraction: true },
    },
  });

  await initializeRuntimeEnvironment(runtime);

  assert.equal(typeof runtime.sharedTools.fetch, "function");
  assert.equal(typeof runtime.sharedTools.textCleaner?.cleanText, "function");
  assert.equal(typeof runtime.sharedTools.textCleaner?.cleanHtml, "function");
  assert.equal(runtime.sharedTools.resolveSandboxPath, undefined);
  assert.equal(runtime.sharedTools.toHostPath, undefined);
  assert.equal(runtime.sharedTools.pathMapper, undefined);
  assert.equal(typeof runtime.sharedTools.semanticTransfer?.transferSemanticContent, "function");
  assert.equal(runtime.sharedTools.semanticTransfer?.transferSemanticContentSync, undefined);
  assert.equal(typeof runtime.sharedTools.sessionCrypto?.encryptBySessionId, "function");
  assert.equal(typeof runtime.sharedTools.sessionCrypto?.decryptBySessionId, "function");
  assert.equal(
    runtime.sharedTools.semanticTransfer?.compactToolResultTextForModel,
    undefined,
    "model-facing tool-result compaction must not be exposed as plugin/shared semantic-transfer API",
  );
  const encrypted = runtime.sharedTools.sessionCrypto.encryptBySessionId({ ok: true }, "s1");
  assert.deepEqual(runtime.sharedTools.sessionCrypto.decryptBySessionId(encrypted, "s1"), {
    ok: true,
  });

  assert.equal(runtime.sharedTools.connectorEventListener, undefined);
  assert.equal(runtime.sharedTools.connectorHistoryStore, undefined);
  assert.equal(runtime.connectorChannels, undefined);

  assert.equal(
    runtime.sharedTools.browser,
    undefined,
    "runtime environment initialization must not eagerly launch a browser",
  );
  assert.equal(runtime.sharedTools.browserInitError, undefined);
});

test("initializeRuntimeEnvironment provides fetch independently of the Node global", async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = undefined;
    const runtime = createTestRuntimeContext({
      basePath: "/host/users/u1",
      runConfig: { hookManager: null },
      identity: { sessionId: "s1" },
      systemRuntime: {},
    });

    await initializeRuntimeEnvironment(runtime);

    assert.equal(typeof runtime.sharedTools.fetch, "function");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("initializeRuntimeEnvironment shared semantic-transfer ignores caller runtime identity", async () => {
  const overflowContent = "x".repeat(LENGTH_THRESHOLDS.semanticTransfer.toolInputOverflowChars + 1);
  const runtime = createTestRuntimeContext({
    basePath: "/home/xiayu/projects/noobot/workspace/primary-user",
    globalConfig: {
      security: {
        executionIsolation: {
          mode: "sandbox",
          sandbox: {
            provider: "docker",
            scope: "global",
            mounts: [{ source: "/home/xiayu/projects/noobot", target: "/project" }],
          },
        },
      },
    },
    attachmentService: createTestAttachmentService({
      async ingestGeneratedArtifacts(payload) {
        return payload.artifacts.map((artifact) => ({
          attachmentId: "att-runtime-context-basepath",
          sessionId: payload.sessionId,
          attachmentSource: payload.attachmentSource,
          name: artifact.name,
          mimeType: artifact.mimeType,
          size: overflowContent.length,
          path: `/home/xiayu/projects/noobot/workspace/primary-user/runtime/ops_workdir/${artifact.name}`,
          relativePath: `runtime/ops_workdir/${artifact.name}`,
          generatedByModel: true,
          generationSource: payload.generationSource,
        }));
      },
    }),
    runConfig: {
      hookManager: null,
      presentationMessageId: "message-runtime-context-basepath",
      turnScopeId: "turn-runtime-context-basepath",
      executionId: "run-runtime-context-basepath",
    },
    identity: { userId: "primary-user", sessionId: "s1" },
    systemRuntime: {
      config: { allowUserInteraction: true },
    },
  });
  await initializeRuntimeEnvironment(runtime);

  const transferred = await runtime.sharedTools.semanticTransfer.transferSemanticContent({
    scenario: "tool",
    strategy: "tool_input",
    runtime: {
      basePath: "/tmp/spoofed-workspace",
      systemRuntime: { userId: "spoofed-user", sessionId: "spoofed-session" },
    },
    producer: { type: "tool", id: "tool-call-runtime-context-basepath" },
    call: {
      name: "write_file",
      args: {
        filePath: "large_file_test.txt",
        content: overflowContent,
      },
    },
  });
  const envelope = transferred?.transferEnvelopes?.[0] || {};
  const attachmentRef = envelope?.payload?.attachments?.[0] || {};

  assert.equal(envelope.protocol, "noobot.semantic-transfer");
  assert.equal(envelope.version, TRANSFER_VERSION);
  assert.equal(envelope.payload?.mode, "attachment");
  assert.deepEqual(attachmentRef.identity, {
    attachmentId: "att-runtime-context-basepath",
    sessionId: "s1",
    attachmentSource: "model",
  });
  assert.equal(JSON.stringify(envelope).includes("/home/xiayu"), false);
  assert.equal(JSON.stringify(envelope).includes("/workspace/primary-user"), false);
  assert.equal(JSON.stringify(envelope).includes("/project/workspace"), false);
});

test("initializeRuntimeEnvironment exposes only transfer entry points on semantic-transfer tools", async () => {
  const runtime = createTestRuntimeContext({
    identity: { sessionId: "s1" },
    systemRuntime: {
      config: { allowUserInteraction: false },
    },
  });
  await initializeRuntimeEnvironment(runtime);
  const semanticTransfer = runtime.sharedTools.semanticTransfer || {};
  assert.equal(typeof semanticTransfer.transferSemanticContent, "function");
  assert.equal(semanticTransfer.resolveStrictEnvelopeValidation, undefined);
  assert.equal(semanticTransfer.validateTransferEnvelope, undefined);
  assert.equal(semanticTransfer.normalizeTransferEnvelopesWithPolicy, undefined);
});

test("initializeRuntimeEnvironment wraps userInteractionBridge and decrypts encrypted response", async () => {
  const runtime = createTestRuntimeContext({
    userInteractionBridge: {
      async requestUserInteraction() {
        return {
          encrypted: true,
          payload: "CBMcWlELB0MGVA4=",
        };
      },
    },
    identity: { sessionId: "s1" },
    systemRuntime: {
      config: { allowUserInteraction: true },
    },
  });

  await initializeRuntimeEnvironment(runtime);

  const response = await runtime.userInteractionBridge.requestUserInteraction({
    requireEncryption: true,
    authority: { session: { sessionId: "s1" } },
  });
  assert.deepEqual(response, { ok: true });
});

test("initializeRuntimeEnvironment encrypted response invalid should throw", async () => {
  const runtime = createTestRuntimeContext({
    userInteractionBridge: {
      async requestUserInteraction() {
        return {
          encrypted: false,
          payload: "",
        };
      },
    },
    identity: { sessionId: "s1" },
    systemRuntime: {
      config: { allowUserInteraction: true },
    },
  });

  await initializeRuntimeEnvironment(runtime);

  await assert.rejects(
    () =>
      runtime.userInteractionBridge.requestUserInteraction({
        requireEncryption: true,
        authority: { session: { sessionId: "s1" } },
      }),
    (error) =>
      error &&
      typeof error.message === "string" &&
      error.message.includes("encrypted interaction response required"),
  );
});
