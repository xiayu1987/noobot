/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  iterateModelInvocationTraces,
  waitForModelInvocationTraces,
  waitForModelObservation,
} from "../../e2e/protocol/helpers/persistence-audit.js";
import fs from "node:fs/promises";
import os from "node:os";
import { clientFilePath as path } from "@noobot/client-shared/path-resolver";
import { MODEL_CONTEXT_TRACE } from "@noobot/model-protocol";
import { auditModelObservation } from "../../e2e/protocol/fixtures/noobot.fixture.js";

const { exportSession, getTree, requireSessionScope } = vi.hoisted(() => ({
  exportSession: vi.fn(),
  getTree: vi.fn(),
  requireSessionScope: vi.fn(),
}));
const openReader = async () => ({ exportSession, [Symbol.asyncDispose]: async () => {} });
vi.mock("@noobot/workspace-protocol/session-store", async (importOriginal) => {
  const protocol = await importOriginal();
  return {
    ...protocol,
    readWorkspaceSessionDeletionState: async ({ file }) =>
      protocol.parseWorkspaceSessionDeletionState({ file, raw: null }),
  };
});
vi.mock("../../e2e/protocol/helpers/session-audit-runtime.js", () => ({
  openSessionAuditRuntime: async () => ({
    scopedSessionRoots: [],
    repositories: {
      sessionTreeRepository: { getTree },
      sessionRepository: {
        listDeclaredSessionScopes: async () => new Map(),
        resolveSessionPersistenceContext: () => ({}),
        requireSessionScope,
        treePersistenceContext: () => ({}),
        requireSessionReader: openReader,
      },
    },
    [Symbol.asyncDispose]: async () => {},
  }),
}));

beforeEach(() => {
  vi.stubEnv("NOOBOT_WORKSPACE_ROOT", os.tmpdir());
  getTree.mockResolvedValue({ nodes: {} });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  exportSession.mockReset();
  getTree.mockReset();
  requireSessionScope.mockReset();
});

function registerSessionReader(sessionDir) {
  getTree.mockResolvedValue({ nodes: { s1: { parentSessionId: "" } } });
  requireSessionScope.mockResolvedValue({ sessionDir });
}

async function withExecutionSegment(contents, run) {
  const sessionDir = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-observation-stream-"));
  try {
    const turnDir = path.join(sessionDir, "execution-events", "turns", "d1");
    await fs.mkdir(turnDir, { recursive: true });
    await fs.writeFile(
      path.join(sessionDir, "execution-events", "index.json"),
      JSON.stringify({ turns: [{ dialogProcessId: "d1" }] }),
    );
    await fs.writeFile(path.join(turnDir, "segment-0001.jsonl"), contents);
    registerSessionReader(sessionDir);
    await run(sessionDir);
  } finally {
    await fs.rm(sessionDir, { recursive: true, force: true });
  }
}

function invocationTrace() {
  return {
    event: MODEL_CONTEXT_TRACE.EVENT,
    data: {
      stage: MODEL_CONTEXT_TRACE.INVOKE_STAGE,
      authority: MODEL_CONTEXT_TRACE.INVOKE_AUTHORITY,
    },
  };
}

it("stops waiting at the first invocation while the full audit still rejects a damaged tail", async () => {
  const trace = invocationTrace();
  await withExecutionSegment(`${JSON.stringify(trace)}\nnot-json\n`, async () => {
    await expect(waitForModelObservation("u1", "s1")).resolves.toEqual(trace);
    expect(exportSession).not.toHaveBeenCalled();
    await expect(async () => {
      for await (const record of iterateModelInvocationTraces("u1", "s1")) {
        expect(record).toEqual(trace);
      }
    }).rejects.toBeInstanceOf(SyntaxError);
  });
});

it("filters unrelated events before collecting model invocation evidence", async () => {
  const trace = invocationTrace();
  const records = [
    { event: "unrelated", data: { content: "x".repeat(65536) } },
    { ...trace, data: { ...trace.data, authority: "not-the-provider" } },
    trace,
  ];
  await withExecutionSegment(
    records.map((record) => JSON.stringify(record)).join("\n") + "\n",
    async () => {
      await expect(
        waitForModelInvocationTraces("u1", "s1", (traces) => traces.length > 0),
      ).resolves.toEqual([trace]);
    },
  );
});

it("propagates corrupt event evidence instead of falling back to the terminal state", async () => {
  exportSession.mockResolvedValue({ turnLifecycle: { turns: { t1: { state: "completed" } } } });
  await withExecutionSegment("not-json\n", async () => {
    await expect(waitForModelObservation("u1", "s1")).rejects.toBeInstanceOf(SyntaxError);
    expect(exportSession).not.toHaveBeenCalled();
  });
});

it("reports required but missing model calls as an audit failure with persisted evidence", async () => {
  exportSession.mockResolvedValue({ turnLifecycle: { turns: { t1: { state: "completed" } } } });
  await withExecutionSegment("", async (sessionDir) => {
    const testInfo = {
      outputPath: (...parts) => path.join(sessionDir, ...parts),
      attach: vi.fn(),
    };
    await expect(
      auditModelObservation({
        userId: "u1",
        sessionId: "s1",
        policy: { caseId: "PBE-058", expectation: "required" },
        testInfo,
      }),
    ).rejects.toThrow("requires an observed provider model invocation");
    const audit = JSON.parse(
      await fs.readFile(
        testInfo.outputPath("protocol-evidence", "model-observation-audit.json"),
        "utf8",
      ),
    );
    expect(audit.status).toBe("failed");
    expect(audit.attemptCount).toBe(0);
    expect(testInfo.attach.mock.calls.map(([name]) => name)).toEqual([
      "model-invocations.jsonl",
      "model-observation-audit.json",
    ]);
  });
});

it("times out when neither model evidence nor a terminal state exists", async () => {
  vi.useFakeTimers();
  exportSession.mockResolvedValue({ turnLifecycle: { turns: { t1: { state: "processing" } } } });
  const waiting = expect(waitForModelObservation("u1", "s1", { timeoutMs: 200 })).rejects.toThrow(
    "model observation did not converge for session s1",
  );
  await vi.advanceTimersByTimeAsync(200);
  await waiting;
});

it.each(["completed", "stop_completed", "action_failed", "processing_failed"])(
  "finishes observation waiting at the persisted %s state without inventing model traces",
  async (state) => {
    exportSession.mockResolvedValue({ turnLifecycle: { turns: { t1: { state } } } });
    await expect(waitForModelObservation("u1", "s1")).resolves.toBeNull();
    expect(exportSession).toHaveBeenCalledOnce();
  },
);

it("waits for every active turn and ignores retryable finalization failures", async () => {
  vi.useFakeTimers();
  exportSession
    .mockResolvedValueOnce({
      turnLifecycle: {
        turns: {
          old: { state: "completed" },
          active: { state: "completion_failed", finalizeIntent: { retryable: true } },
        },
      },
    })
    .mockResolvedValueOnce({ turnLifecycle: { turns: { active: { state: "processing" } } } })
    .mockResolvedValue({ turnLifecycle: { turns: { active: { state: "processing_failed" } } } });
  const settled = vi.fn();
  const waiting = waitForModelObservation("u1", "s1").then(settled);
  await vi.advanceTimersByTimeAsync(200);
  expect(settled).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(200);
  await waiting;
  expect(settled).toHaveBeenCalledWith(null);
  expect(exportSession).toHaveBeenCalledTimes(3);
});

it("propagates failures reading the authoritative turn state", async () => {
  const failure = new Error("damaged partition");
  exportSession.mockRejectedValue(failure);
  await expect(waitForModelObservation("u1", "s1")).rejects.toBe(failure);
});

it("reads traces committed between the initial event scan and the persisted terminal state", async () => {
  const sessionDir = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-observation-settlement-"));
  try {
    const turnDir = path.join(sessionDir, "execution-events", "turns", "d1");
    await fs.mkdir(turnDir, { recursive: true });
    await fs.writeFile(
      path.join(sessionDir, "execution-events", "index.json"),
      JSON.stringify({ turns: [{ dialogProcessId: "d1" }] }),
    );
    const trace = {
      event: MODEL_CONTEXT_TRACE.EVENT,
      data: {
        stage: MODEL_CONTEXT_TRACE.INVOKE_STAGE,
        authority: MODEL_CONTEXT_TRACE.INVOKE_AUTHORITY,
      },
    };
    registerSessionReader(sessionDir);
    exportSession.mockImplementation(async () => {
      await fs.writeFile(path.join(turnDir, "segment-0001.jsonl"), `${JSON.stringify(trace)}\n`);
      return { turnLifecycle: { turns: { t1: { state: "completed" } } } };
    });
    await expect(waitForModelObservation("u1", "s1")).resolves.toBeNull();
    const observed = [];
    for await (const record of iterateModelInvocationTraces("u1", "s1")) observed.push(record);
    expect(observed).toEqual([trace]);
  } finally {
    await fs.rm(sessionDir, { recursive: true, force: true });
  }
});

it("does not treat a session without turns as settled", async () => {
  vi.useFakeTimers();
  exportSession
    .mockResolvedValueOnce({ turnLifecycle: { turns: {} } })
    .mockResolvedValue({ turnLifecycle: { turns: { t1: { state: "processing_failed" } } } });
  const settled = vi.fn();
  const waiting = waitForModelObservation("u1", "s1").then(settled);
  await vi.advanceTimersByTimeAsync(0);
  expect(settled).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(200);
  await waiting;
  expect(settled).toHaveBeenCalledWith(null);
});
