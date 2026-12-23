/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import fs from "node:fs/promises";
import os from "node:os";
import { clientFilePath as path } from "@noobot/client-shared/path-resolver";
import { withServerNow } from "@noobot/session-protocol/server-clock";
import {
  createUnavailableSessionSummary,
  SESSIONS_SUMMARY_SCHEMA_VERSION,
} from "@noobot/session-protocol/sessions-summary";
import { afterEach, expect, it, vi } from "vitest";
import Reporter, { registerSuiteSession } from "../../e2e/protocol/suite-session-cleanup.js";

const { newContext, validateRequestLogOrder, waitForModelRequestLogs, withNativeDesktop } =
  vi.hoisted(() => ({
    newContext: vi.fn(),
    validateRequestLogOrder: vi.fn(),
    waitForModelRequestLogs: vi.fn(),
    withNativeDesktop: vi.fn(),
  }));
vi.mock("../../../../../model-proxy/src/log-barrier.js", () => ({ waitForModelRequestLogs }));
vi.mock("../../e2e/protocol/helpers/native-desktop.js", () => ({ withNativeDesktop }));
vi.mock("../../../../../scripts/quality/model-context-convergence/request-log-audit.mjs", () => ({
  validateRequestLogOrder,
}));
vi.mock("@playwright/test", () => ({ request: { newContext }, expect: vi.fn() }));
let directory;
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  if (directory) {
    await fs.rm(directory, { recursive: true, force: true });
    directory = undefined;
  }
});

function sessionInventory(persisted) {
  const instant = "2026-01-01T00:00:00.000Z";
  const sessions = [...persisted].map((sessionId) =>
    createUnavailableSessionSummary({
      sessionId,
      parentSessionId: "",
      caller: "user",
      error: { code: "TEST", message: "unavailable" },
    }),
  );
  return withServerNow(
    { ok: true, schemaVersion: SESSIONS_SUMMARY_SCHEMA_VERSION, updatedAt: instant, sessions },
    instant,
  );
}

async function setupSuite() {
  directory = await fs.mkdtemp(path.join(os.tmpdir(), "noobot-cleanup-"));
  const runRegistry = (runId) =>
    path.join(directory, "owner", "runtime", "ops_workdir", `e2e-${runId}`, "suite-sessions.json");
  const evidenceRoot = path.join(directory, "evidence");
  const outputDir = path.join(directory, "raw");
  const testDir = path.join(directory, "specs");
  const requestLogsRoot = path.join(directory, "model-logs");
  await fs.mkdir(requestLogsRoot);
  await fs.writeFile(path.join(requestLogsRoot, "requests.log"), "test");
  validateRequestLogOrder.mockImplementation((_file, { pass }) => pass("validated"));
  const specFile = path.join(testDir, "001-a.spec.js");
  await fs.mkdir(testDir, { recursive: true });
  await fs.writeFile(specFile, "");
  await fs.writeFile(path.join(testDir, "README.md"), "");
  vi.stubEnv("NOOBOT_WORKSPACE_ROOT", directory);
  vi.stubEnv("NOOBOT_E2E_RUN_ID", "current-run");
  vi.stubEnv("NOOBOT_E2E_USER_ID", "owner");
  vi.stubEnv("NOOBOT_E2E_CONNECT_CODE", "test-code");
  vi.stubEnv("NOOBOT_E2E_FULL_SUITE", "1");
  vi.stubEnv("NOOBOT_MODEL_PROXY_LOG_DIR", requestLogsRoot);
  const response = (payload) => ({ status: () => 200, ok: () => true, json: async () => payload });
  const persisted = new Set(["session-1", "session-2"]);
  const deleteSessions = vi.fn(({ sessionIds }) => {
    sessionIds.forEach((id) => persisted.delete(id));
    return response({ ok: true, deletedSessionIds: sessionIds });
  });
  const context = {
    post: vi.fn(async (endpoint, { data }) =>
      endpoint === "/api/internal/sessions/owner/delete"
        ? deleteSessions(data)
        : response({ ok: true, apiKey: "fresh-key" }),
    ),
    get: vi.fn(async () => response(sessionInventory(persisted))),
    dispose: vi.fn(),
  };
  newContext.mockResolvedValue(context);
  const project = { outputDir, testDir, testMatch: /\.spec\.js$/, grep: /.*/, grepInvert: null };
  const createReporter = (overrides = {}) => {
    const reporter = new Reporter({ failureEvidenceRoot: evidenceRoot });
    const config = { grep: /.*/, grepInvert: null, shard: null, projects: [project], ...overrides };
    const suite = { allTests: () => (overrides.selectedFiles ?? [specFile]).map(fileTest) };
    reporter.onBegin(config, suite);
    return reporter;
  };
  await fs.mkdir(path.join(directory, "owner", "runtime", "session", "session-1"), {
    recursive: true,
  });
  await fs.writeFile(
    path.join(directory, "owner", "runtime", "session", "session-1", "s.json"),
    "{}",
  );
  await fs.mkdir(outputDir, { recursive: true });
  await fs.writeFile(path.join(outputDir, "trace.zip"), "trace");
  return {
    runRegistry,
    evidenceRoot,
    context,
    createReporter,
    registerSuiteSession,
    deleteSessions,
    persisted,
  };
}

const fileTest = (file) => ({ location: { file } });

it("requires an absolute failure evidence root", () => {
  expect(() => new Reporter()).toThrow(/failureEvidenceRoot/);
  expect(() => new Reporter({ failureEvidenceRoot: "relative" })).toThrow(/failureEvidenceRoot/);
});

it.each([undefined, "relative"])(
  "rejects a full suite without an absolute log root (%s)",
  (root) => {
    vi.stubEnv("NOOBOT_E2E_FULL_SUITE", "1");
    vi.stubEnv("NOOBOT_MODEL_PROXY_LOG_DIR", root);
    const reporter = new Reporter({ failureEvidenceRoot: os.tmpdir() });
    expect(() => reporter.onBegin({ projects: [] }, {})).toThrow(/NOOBOT_MODEL_PROXY_LOG_DIR/);
  },
);

it("rejects filtered full suite runs before touching evidence or sessions", async () => {
  const { evidenceRoot, context, createReporter, registerSuiteSession } = await setupSuite();
  await registerSuiteSession({ userId: "owner", sessionId: "session-1" });
  await expect(createReporter({ grep: /@smoke/ }).onEnd({ status: "failed" })).rejects.toThrow(
    /must not filter/,
  );
  await expect(createReporter({ selectedFiles: [] }).onEnd({ status: "passed" })).rejects.toThrow(
    /every spec file/,
  );
  await expect(fs.access(evidenceRoot)).rejects.toMatchObject({ code: "ENOENT" });
  expect(context.post).not.toHaveBeenCalled();
});

it("uses the project's declared scope while still requiring every included spec", async () => {
  const { deleteSessions, createReporter, registerSuiteSession } = await setupSuite();
  await registerSuiteSession({ userId: "owner", sessionId: "session-1" });
  const testDir = path.join(directory, "specs");
  const specFile = path.join(testDir, "001-a.spec.js");
  await fs.writeFile(path.join(testDir, "056-performance-session.spec.js"), "");
  const project = {
    outputDir: path.join(directory, "raw"),
    testDir,
    testMatch: /\.spec\.js$/,
    testIgnore: /056-performance-session\.spec\.js$/,
    grep: /.*/,
    grepInvert: null,
  };
  await fs.writeFile(path.join(testDir, "002-b.spec.js"), "");
  await expect(
    createReporter({ projects: [project], selectedFiles: [specFile] }).onEnd({ status: "passed" }),
  ).rejects.toThrow(/every spec file/);
  expect(deleteSessions).not.toHaveBeenCalled();
  await createReporter({
    projects: [project],
    selectedFiles: [specFile, path.join(testDir, "002-b.spec.js")],
  }).onEnd({ status: "passed" });
  expect(deleteSessions).toHaveBeenCalledOnce();
});

it("preserves failure evidence and deletes it once the full suite passes", async () => {
  const { runRegistry, evidenceRoot, context, createReporter, registerSuiteSession } =
    await setupSuite();
  await registerSuiteSession({ userId: "owner", sessionId: "session-1", apiKey: "expired-key" });
  await registerSuiteSession({ userId: "owner", sessionId: "local-only" });
  const records = JSON.parse(await fs.readFile(runRegistry("current-run"), "utf8"));
  expect(records).toEqual([
    { userId: "owner", sessionId: "session-1" },
    { userId: "owner", sessionId: "local-only" },
  ]);
  await createReporter().onEnd({ status: "failed" });
  expect(context.post).not.toHaveBeenCalled();
  const evidenceDir = path.join(evidenceRoot, "current-run");
  await expect(
    fs.readFile(path.join(evidenceDir, "runtime", "session", "session-1", "s.json"), "utf8"),
  ).resolves.toBe("{}");
  await expect(fs.readFile(path.join(evidenceDir, "raw", "trace.zip"), "utf8")).resolves.toBe(
    "trace",
  );
  await expect(
    fs.readFile(
      path.join(evidenceDir, "runtime", "ops_workdir", "e2e-current-run", "suite-sessions.json"),
      "utf8",
    ),
  ).resolves.toContain("session-1");
  await createReporter().onEnd({ status: "passed" });
  expect(context.post).toHaveBeenCalledWith("/api/internal/connect", {
    data: { userId: "owner", connectCode: "test-code" },
  });
  expect(context.post).toHaveBeenCalledWith("/api/internal/sessions/owner/delete", {
    headers: { "x-api-key": "fresh-key" },
    data: { sessionIds: ["session-1"] },
  });
  expect(context.get).toHaveBeenCalledTimes(2);
  expect(context.dispose).toHaveBeenCalledOnce();
  await expect(fs.access(runRegistry("current-run"))).rejects.toMatchObject({ code: "ENOENT" });
  await expect(fs.access(evidenceDir)).rejects.toMatchObject({ code: "ENOENT" });
});

it("preserves sessions and evidence when the proxy cannot confirm that request logs are complete", async () => {
  const { runRegistry, evidenceRoot, context, createReporter, registerSuiteSession } =
    await setupSuite();
  await registerSuiteSession({ userId: "owner", sessionId: "session-1" });
  waitForModelRequestLogs.mockRejectedValueOnce(new Error("barrier unavailable"));
  await expect(createReporter().onEnd({ status: "passed" })).rejects.toThrow(
    /Pre-cleanup model request log flush failed/,
  );
  expect(validateRequestLogOrder).not.toHaveBeenCalled();
  expect(context.post).not.toHaveBeenCalled();
  await expect(fs.readFile(runRegistry("current-run"), "utf8")).resolves.toContain("session-1");
  await expect(fs.access(evidenceRoot)).resolves.toBeUndefined();
});

it("preserves sessions and evidence when the pre-cleanup request audit fails", async () => {
  const { runRegistry, evidenceRoot, context, createReporter, registerSuiteSession } =
    await setupSuite();
  await registerSuiteSession({ userId: "owner", sessionId: "session-1" });
  validateRequestLogOrder.mockImplementation((_file, { fail }) => fail("invalid request order"));
  await expect(createReporter().onEnd({ status: "passed" })).rejects.toThrow(
    /Pre-cleanup model request audit failed/,
  );
  expect(context.post).not.toHaveBeenCalled();
  await expect(fs.readFile(runRegistry("current-run"), "utf8")).resolves.toContain("session-1");
  await expect(fs.access(evidenceRoot)).resolves.toBeUndefined();
});

it("audits before starting the native cleanup lifecycle and deletes within it", async () => {
  const { deleteSessions, createReporter, registerSuiteSession } = await setupSuite();
  await registerSuiteSession({ userId: "owner", sessionId: "session-1" });
  const profile = path.join(directory, "profile");
  vi.stubEnv("NOOBOT_E2E_DESKTOP_EXECUTABLE", path.join(directory, "Noobot.exe"));
  vi.stubEnv("NOOBOT_E2E_DESKTOP_USER_DATA_DIR", profile);
  withNativeDesktop.mockImplementation(async (actualProfile, use) => {
    expect(actualProfile).toBe(profile);
    expect(validateRequestLogOrder).toHaveBeenCalledOnce();
    expect(deleteSessions).not.toHaveBeenCalled();
    await use();
    expect(deleteSessions).toHaveBeenCalledOnce();
  });
  await createReporter().onEnd({ status: "passed" });
  expect(withNativeDesktop).toHaveBeenCalledOnce();
});

it("scopes registry and evidence cleanup to the current run", async () => {
  const {
    runRegistry,
    evidenceRoot,
    deleteSessions,
    createReporter,
    registerSuiteSession,
    persisted,
  } = await setupSuite();
  await registerSuiteSession({ userId: "owner", sessionId: "session-1" });
  await createReporter().onEnd({ status: "failed" });
  vi.stubEnv("NOOBOT_E2E_RUN_ID", "next-run");
  await registerSuiteSession({ userId: "owner", sessionId: "session-2" });
  await createReporter().onEnd({ status: "passed" });
  expect(deleteSessions).toHaveBeenCalledExactlyOnceWith({ sessionIds: ["session-2"] });
  expect(persisted).toEqual(new Set(["session-1"]));
  await expect(fs.access(runRegistry("next-run"))).rejects.toMatchObject({ code: "ENOENT" });
  await expect(fs.readFile(runRegistry("current-run"), "utf8")).resolves.toContain("session-1");
  await expect(
    fs.readFile(path.join(evidenceRoot, "current-run", "raw", "trace.zip"), "utf8"),
  ).resolves.toBe("trace");
});

it("reports the deletion error and retains the registry when cleanup fails", async () => {
  const { runRegistry, deleteSessions, context, createReporter } = await setupSuite();
  await registerSuiteSession({ userId: "owner", sessionId: "session-1" });
  deleteSessions.mockReturnValueOnce({
    status: () => 500,
    ok: () => false,
    json: async () => ({ ok: false, errorCode: "TEST_FAILURE", error: "deletion failed" }),
  });
  await expect(createReporter().onEnd({ status: "passed" })).rejects.toThrow(
    "Suite Session cleanup failed (500 TEST_FAILURE): deletion failed",
  );
  expect(deleteSessions).toHaveBeenCalledOnce();
  expect(context.dispose).toHaveBeenCalledOnce();
  await expect(fs.readFile(runRegistry("current-run"), "utf8")).resolves.toContain("session-1");
});

it("preserves registration and evidence when the listed Session survives a deletion receipt", async () => {
  const { runRegistry, evidenceRoot, deleteSessions, createReporter, registerSuiteSession } =
    await setupSuite();
  await registerSuiteSession({ userId: "owner", sessionId: "session-1" });
  deleteSessions.mockReturnValueOnce({
    status: () => 200,
    ok: () => true,
    json: async () => ({ ok: true, deletedSessionIds: ["session-1"] }),
  });
  await expect(createReporter().onEnd({ status: "passed" })).rejects.toThrow(/still exists/);
  await expect(fs.readFile(runRegistry("current-run"), "utf8")).resolves.toContain("session-1");
  await expect(fs.access(evidenceRoot)).resolves.toBeUndefined();
});
