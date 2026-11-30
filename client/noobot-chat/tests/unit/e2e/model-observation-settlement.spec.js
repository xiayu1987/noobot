/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, expect, it, vi } from "vitest";
import { waitForModelInvocationTraces } from "../../e2e/protocol/helpers/persistence-audit.js";
import fs from "node:fs/promises";
import os from "node:os";
import { clientFilePath as path } from "@noobot/client-shared/path-resolver";
import { MODEL_CONTEXT_TRACE } from "@noobot/model-protocol";

const { exportSession, listExecutionSessionScopes } = vi.hoisted(() => ({
  exportSession: vi.fn(),
  listExecutionSessionScopes: vi.fn(async () => []),
}));
vi.mock("../../e2e/protocol/helpers/session-audit-runtime.js", () => ({
  openSessionAuditRuntime: async () => ({
    scopedSessionRoots: [],
    repositories: {
      sessionRepository: {
        listExecutionSessionScopes,
        requireSessionScope: async (_userId, sessionId) =>
          (await listExecutionSessionScopes()).find((scope) => scope.sessionId === sessionId),
        treePersistenceContext: () => ({}),
        requireSessionReader: async () => ({
          exportSession,
          [Symbol.asyncDispose]: async () => {},
        }),
      },
    },
    [Symbol.asyncDispose]: async () => {},
  }),
}));

afterEach(() => {
  vi.useRealTimers();
  exportSession.mockReset();
  listExecutionSessionScopes.mockReset().mockResolvedValue([]);
});

it.each(["completed", "stop_completed", "action_failed", "processing_failed"])(
  "finishes observation waiting at the persisted %s state without inventing model traces",
  async (state) => {
    exportSession.mockResolvedValue({ turnLifecycle: { turns: { t1: { state } } } });
    await expect(
      waitForModelInvocationTraces("u1", "s1", (traces) => traces.length > 0, {
        untilSessionSettled: true,
      }),
    ).resolves.toEqual([]);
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
  const waiting = waitForModelInvocationTraces("u1", "s1", (traces) => traces.length > 0, {
    untilSessionSettled: true,
  }).then(settled);
  await vi.advanceTimersByTimeAsync(200);
  expect(settled).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(200);
  await waiting;
  expect(settled).toHaveBeenCalledWith([]);
  expect(exportSession).toHaveBeenCalledTimes(3);
});

it("propagates failures reading the authoritative turn state", async () => {
  const failure = new Error("damaged partition");
  exportSession.mockRejectedValue(failure);
  await expect(
    waitForModelInvocationTraces("u1", "s1", () => false, { untilSessionSettled: true }),
  ).rejects.toBe(failure);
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
    listExecutionSessionScopes.mockResolvedValue([{ sessionId: "s1", sessionDir }]);
    exportSession.mockImplementation(async () => {
      await fs.writeFile(path.join(turnDir, "segment-0001.jsonl"), `${JSON.stringify(trace)}\n`);
      return { turnLifecycle: { turns: { t1: { state: "completed" } } } };
    });
    await expect(
      waitForModelInvocationTraces("u1", "s1", (traces) => traces.length > 0, {
        untilSessionSettled: true,
      }),
    ).resolves.toEqual([trace]);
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
  const waiting = waitForModelInvocationTraces("u1", "s1", () => false, {
    untilSessionSettled: true,
  }).then(settled);
  await vi.advanceTimersByTimeAsync(0);
  expect(settled).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(200);
  await waiting;
  expect(settled).toHaveBeenCalledWith([]);
});
