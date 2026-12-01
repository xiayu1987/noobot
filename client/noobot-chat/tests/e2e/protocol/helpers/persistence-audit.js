/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import { clientFilePath as path } from "@noobot/client-shared/path-resolver";
import { requireWorkspaceRootEnv } from "@noobot/runtime-topology-protocol/workspace-root";
import { WORKSPACE_LAYOUT } from "@noobot/workspace-protocol/layout";
import {
  normalizeSessionTree,
  resolveSessionDirSegments,
} from "@noobot/workspace-protocol/session-tree";
import { PROTOCOL_TIMEOUTS } from "./protocol-timeouts.js";
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";
import { buildThinkingDetailPayload } from "@noobot/event-protocol/thinking-detail-projection";

import { text } from "@noobot/shared/value";
import { MODEL_CONTEXT_TRACE } from "@noobot/model-protocol";
import { isSettledTurn } from "@noobot/session-protocol/turn-state";
import { isRotatedPluginLogName } from "@noobot/plugin-protocol/log-artifact";
import { openSessionAuditRuntime } from "./session-audit-runtime.js";
export function workspaceRoot() {
  return requireWorkspaceRootEnv();
}

export async function sessionRoot(userId, sessionId) {
  const userRoot = path.join(workspaceRoot(), userId);
  const tree = normalizeSessionTree(
    await readJson(path.join(userRoot, WORKSPACE_LAYOUT.SESSION_TREE_FILE)),
  );
  return path.join(userRoot, ...resolveSessionDirSegments(tree, sessionId));
}

async function auditSessionScopes(runtime, userId, rootSessionId) {
  const repository = runtime.repositories.sessionRepository;
  const scopes = await repository.listExecutionSessionScopes(userId, runtime.scopedSessionRoots);
  const located = await Promise.all(
    scopes.map(async (scope) => ({
      ...scope,
      ...(await repository.requireSessionScope(userId, scope.sessionId, scope.persistenceContext)),
    })),
  );
  const parentById = new Map(
    located.map(({ sessionId, resolvedParentSessionId }) => [sessionId, resolvedParentSessionId]),
  );
  const belongsToRoot = (sessionId) => {
    const visited = new Set();
    let current = parentById.get(sessionId);
    while (current && !visited.has(current)) {
      if (current === rootSessionId) return true;
      visited.add(current);
      current = parentById.get(current);
    }
    return false;
  };
  return located.filter(({ sessionId }) => sessionId === rootSessionId || belongsToRoot(sessionId));
}

async function sessionTreeRoots(userId, rootSessionId) {
  await using runtime = await openSessionAuditRuntime();
  return (await auditSessionScopes(runtime, userId, rootSessionId)).map(
    ({ sessionDir }) => sessionDir,
  );
}

export async function readJson(filePath) {
  return JSON.parse(await fs.readFile(filePath, "utf8"));
}

export async function readSessionFact(userId, sessionId) {
  await using runtime = await openSessionAuditRuntime();
  const repository = runtime.repositories.sessionRepository;
  await using reader = await repository.requireSessionReader(userId, sessionId, {
    persistenceContext: repository.treePersistenceContext(userId, sessionId),
  });
  return await reader.exportSession();
}

export function sessionSummaryAuditIdentity(sessionId) {
  return {
    protocolVersion: 3,
    authority: "partition_session_projection",
    rootSessionId: sessionId,
  };
}

function failSummaryAudit(message, report) {
  report.status = "failed";
  const error = new Error(message);
  error.code = "E2E_SESSION_SUMMARY_ARTIFACT_INVALID";
  error.audit = report;
  throw error;
}

export async function auditSessionSummaryArtifacts(
  userId,
  sessionId,
  { expectation = "required", requiredTitlePrefix = "" } = {},
) {
  await using runtime = await openSessionAuditRuntime();
  const repository = runtime.repositories.sessionRepository;
  const list = await repository.readSessionsSummary(userId);
  const indexedSession = list.sessions.find((item) => item.sessionId === sessionId) || null;
  const scopes =
    expectation === "required" || expectation === "forbidden"
      ? await auditSessionScopes(runtime, userId, sessionId)
      : [];
  const report = {
    ...sessionSummaryAuditIdentity(sessionId),
    expectation,
    status: "passed",
    projectionCount: 0,
    thinkingDetailCount: 0,
    projectionBytes: 0,
    detailBytes: 0,
    listAvailability: String(indexedSession?.availability || ""),
    listTitle: String(indexedSession?.title || ""),
    sessions: [],
  };
  if (expectation === "forbidden") {
    if (scopes.length)
      failSummaryAudit(
        `unprovisioned session registered a persistence scope: ${sessionId}`,
        report,
      );
    if (indexedSession)
      failSummaryAudit(
        `unprovisioned session created a sessions index entry: ${sessionId}`,
        report,
      );
    return report;
  }
  if (expectation === "unavailable") {
    if (indexedSession?.availability !== "unavailable")
      failSummaryAudit(`expected an unavailable list projection: ${sessionId}`, report);
    return report;
  }
  if (expectation !== "required")
    failSummaryAudit(`invalid summary audit expectation: ${expectation}`, report);
  if (indexedSession?.availability !== "available") {
    failSummaryAudit(
      `available session is missing its canonical list projection: ${sessionId}`,
      report,
    );
  }
  if (requiredTitlePrefix && !String(indexedSession.title || "").startsWith(requiredTitlePrefix)) {
    failSummaryAudit(
      `session title is missing required identity prefix ${requiredTitlePrefix}: ${sessionId}`,
      report,
    );
  }
  if (!scopes.some((scope) => scope.sessionId === sessionId))
    failSummaryAudit(`committed session scope is missing: ${sessionId}`, report);

  for (const {
    sessionId: scopedSessionId,
    resolvedParentSessionId,
    persistenceContext,
  } of scopes) {
    await using reader = await repository.requireSessionReader(userId, scopedSessionId, {
      persistenceContext,
    });
    const [summary, metadata, listProjection] = await Promise.all([
      reader.readDisplayProjection(),
      reader.readMetadata(),
      reader.readListProjection(),
    ]);
    if (
      metadata.sessionId !== scopedSessionId ||
      summary.sessionId !== scopedSessionId ||
      metadata.parentSessionId !== resolvedParentSessionId ||
      summary.parentSessionId !== resolvedParentSessionId ||
      summary.stats.messageCount !== listProjection.messageCount ||
      summary.stats.displayMessageCount !== summary.messages.length
    )
      failSummaryAudit(`session projection identity or count mismatch: ${scopedSessionId}`, report);
    if (
      metadata.sessionId === sessionId &&
      (summary.title !== indexedSession.title ||
        listProjection.messageCount !== indexedSession.messageCount)
    ) {
      report.projectionMismatch = {
        detailGeneration: reader.generation,
        indexedTitle: indexedSession.title,
        detailTitle: summary.title,
        indexedMessageCount: indexedSession.messageCount,
        detailMessageCount: listProjection.messageCount,
        lifecycle: await reader.readLifecycleHead(),
      };
      failSummaryAudit(`session list and detail projections disagree: ${sessionId}`, report);
    }
    const presentations = new Set();
    let detailBytes = 0;
    let thinkingDetailCount = 0;
    for (const message of summary.messages) {
      if (Object.hasOwn(message, "thinkingDetailRef"))
        failSummaryAudit(
          `session projection contains a legacy file reference: ${scopedSessionId}`,
          report,
        );
      if (message.role !== "assistant") continue;
      if (!message.presentationMessageId || presentations.has(message.presentationMessageId))
        failSummaryAudit(`invalid or duplicate presentation identity: ${scopedSessionId}`, report);
      presentations.add(message.presentationMessageId);
      if (!message.hasThinkingDetails) continue;
      let cursor = null;
      let hasThinkingDetails = false;
      do {
        const page = await reader.readThinkingDetailPage({
          lookupKey: { turnScopeId: message.turnScopeId, dialogProcessId: message.dialogProcessId },
          cursor,
          limit: QUANTITY_THRESHOLDS.sessionStorage.messageReadPageSize,
        });
        if (page === null)
          failSummaryAudit(`thinking detail is missing: ${scopedSessionId}`, report);
        const detail = buildThinkingDetailPayload(
          {
            sessionId: summary.sessionId,
            turnScopeId: message.turnScopeId,
            dialogProcessId: message.dialogProcessId,
            contentRevision: JSON.stringify([page.generation, cursor]),
            messages: page.records.map(({ message: record }) => record),
            lifecycle: page.lifecycle,
            activityTimeline: page.activityTimeline,
            toolEvents: page.toolEvents,
          },
          { after: cursor === null ? 0 : cursor.after },
        );
        if (detail.messageItem.presentationMessageId !== message.presentationMessageId)
          failSummaryAudit(`thinking detail identity mismatch: ${scopedSessionId}`, report);
        hasThinkingDetails ||= detail.messageItem.hasThinkingDetails;
        detailBytes += Buffer.byteLength(JSON.stringify(detail));
        cursor = page.nextCursor;
      } while (cursor !== null);
      if (!hasThinkingDetails)
        failSummaryAudit(`thinking detail content mismatch: ${scopedSessionId}`, report);
      thinkingDetailCount += 1;
    }
    const projectionBytes = Buffer.byteLength(JSON.stringify(summary));
    report.projectionCount += 1;
    report.projectionBytes += projectionBytes;
    report.detailBytes += detailBytes;
    report.thinkingDetailCount += thinkingDetailCount;
    report.sessions.push({
      sessionId: summary.sessionId,
      generation: reader.generation,
      projectionBytes,
      detailBytes,
      messageCount: summary.messages.length,
      thinkingDetailCount,
    });
  }
  return report;
}

export async function readSessionTurnMessages(userId, sessionId) {
  const session = await readSessionFact(userId, sessionId);
  return session.messages;
}

export async function readSnapshots(userId, sessionId) {
  const directory = path.join(await sessionRoot(userId, sessionId), "model-message-snapshots");
  const names = (await fs.readdir(directory)).filter((name) => name.endsWith(".json")).sort();
  return Promise.all(names.map((name) => readJson(path.join(directory, name))));
}

export function parseJsonLines(raw, { committedFramesOnly = false } = {}) {
  const source = String(raw || "");
  const lines = source.split(/\r?\n/);
  if (committedFramesOnly && source && !source.endsWith("\n")) lines.pop();
  return lines.filter(Boolean).map((line) => JSON.parse(line));
}

export async function readJsonLines(filePath, options = {}) {
  const raw = await fs.readFile(filePath, "utf8");
  return parseJsonLines(raw, options);
}

async function readJsonLinesIfPresent(filePath, options = {}) {
  try {
    return await readJsonLines(filePath, options);
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
}

export async function readSessionRuntimeEvents(userId, sessionId) {
  const eventsDir = path.join(await sessionRoot(userId, sessionId), "events");
  let names = [];
  try {
    names = (await fs.readdir(eventsDir)).filter((name) => name.endsWith(".jsonl")).sort();
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
  return (
    await Promise.all(
      names.map((name) =>
        readJsonLinesIfPresent(path.join(eventsDir, name), { committedFramesOnly: true }),
      ),
    )
  ).flat();
}

async function listExecutionEventSegmentFiles(executionDir, { dialogProcessId = "" } = {}) {
  let index = null;
  try {
    index = JSON.parse(await fs.readFile(path.join(executionDir, "index.json"), "utf8"));
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
  const files = [];
  for (const turn of Array.isArray(index?.turns) ? index.turns : []) {
    if (dialogProcessId && turn.dialogProcessId !== dialogProcessId) continue;
    const turnDir = path.join(executionDir, "turns", String(turn?.dialogProcessId || ""));
    const names = (await fs.readdir(turnDir))
      .filter((name) => /^segment-\d+\.jsonl$/.test(name))
      .sort();
    files.push(...names.map((name) => path.join(turnDir, name)));
  }
  return files;
}

export async function* iterateCommittedJsonLines(file) {
  let pending = "";
  for await (const chunk of createReadStream(file, { encoding: "utf8" })) {
    const lines = (pending + chunk).split("\n");
    pending = lines.pop();
    for (const line of lines) if (line.trim()) yield JSON.parse(line);
  }
}

async function* iterateExecutionEventSegmentFiles(files) {
  for (const file of files) yield* iterateCommittedJsonLines(file);
}

export async function* iterateSessionExecutionEvents(userId, sessionId, options = {}) {
  const executionDir = path.join(await sessionRoot(userId, sessionId), "execution-events");
  yield* iterateExecutionEventSegmentFiles(
    await listExecutionEventSegmentFiles(executionDir, options),
  );
}

export async function readSessionExecutionEvents(userId, sessionId, options = {}) {
  const records = [];
  for await (const record of iterateSessionExecutionEvents(userId, sessionId, options))
    records.push(record);
  return records;
}

async function findExecutionEventSegments(directory) {
  let entries = [];
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
  const segments = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const child = path.join(directory, entry.name);
    if (entry.name === "execution-events") {
      segments.push(...(await listExecutionEventSegmentFiles(child)));
      continue;
    }
    segments.push(...(await findExecutionEventSegments(child)));
  }
  return segments;
}

export async function readSessionExecutionEventTree(
  userId,
  sessionId,
  { rootSessionId = "" } = {},
) {
  const records = [];
  for await (const record of iterateSessionExecutionEventTree(userId, sessionId, { rootSessionId }))
    records.push(record);
  return records;
}

export async function* iterateSessionExecutionEventTree(
  userId,
  sessionId,
  { rootSessionId = "" } = {},
) {
  const normalizedSessionId = text(sessionId);
  const hasExplicitRoot = Boolean(text(rootSessionId));
  const normalizedRootSessionId = String(rootSessionId || normalizedSessionId).trim();
  if (!normalizedSessionId || !normalizedRootSessionId) return;

  const segments = (
    await Promise.all(
      (await sessionTreeRoots(userId, normalizedRootSessionId)).map((root) =>
        findExecutionEventSegments(root),
      ),
    )
  ).flat();
  for await (const record of iterateExecutionEventSegmentFiles(segments)) {
    if (!hasExplicitRoot || text(record?.sessionId) === normalizedSessionId) yield record;
  }
}

function isModelInvocationTrace(record) {
  return (
    record.event === MODEL_CONTEXT_TRACE.EVENT &&
    record.data?.stage === MODEL_CONTEXT_TRACE.INVOKE_STAGE &&
    record.data?.authority === MODEL_CONTEXT_TRACE.INVOKE_AUTHORITY
  );
}

export function modelInvocationTraces(records) {
  return records.filter(isModelInvocationTrace);
}

export async function* iterateModelInvocationTraces(userId, sessionId) {
  for await (const record of iterateSessionExecutionEventTree(userId, sessionId)) {
    if (isModelInvocationTrace(record)) yield record;
  }
}

async function waitForExecutionRecords(
  readRecords,
  userId,
  sessionId,
  predicate,
  { timeoutMs = PROTOCOL_TIMEOUTS.audit } = {},
) {
  const deadline = Date.now() + timeoutMs;
  let records = [];
  while (Date.now() < deadline) {
    records = await readRecords(userId, sessionId);
    if (await predicate(records)) return records;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(
    `execution events did not converge for session ${sessionId}: ${JSON.stringify(records)}`,
  );
}

export function waitForSessionExecutionEvents(userId, sessionId, predicate, options) {
  return waitForExecutionRecords(readSessionExecutionEvents, userId, sessionId, predicate, options);
}

export function waitForSessionExecutionEventTree(userId, sessionId, predicate, options) {
  return waitForExecutionRecords(
    readSessionExecutionEventTree,
    userId,
    sessionId,
    predicate,
    options,
  );
}

export async function waitForModelInvocationTraces(
  userId,
  sessionId,
  predicate,
  { timeoutMs = PROTOCOL_TIMEOUTS.model } = {},
) {
  const deadline = Date.now() + timeoutMs;
  let traceCount = 0;
  while (Date.now() < deadline) {
    const traces = [];
    for await (const record of iterateModelInvocationTraces(userId, sessionId)) traces.push(record);
    if (await predicate(traces)) return traces;
    traceCount = traces.length;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(
    `model invocation traces did not converge for session ${sessionId}: ${traceCount} traces`,
  );
}

export async function waitForModelObservation(
  userId,
  sessionId,
  { timeoutMs = PROTOCOL_TIMEOUTS.model } = {},
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    for await (const record of iterateModelInvocationTraces(userId, sessionId)) return record;
    const session = await readSessionFact(userId, sessionId);
    const turns = Object.values(session.turnLifecycle.turns);
    if (turns.length && turns.every(isSettledTurn)) return null;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`model observation did not converge for session ${sessionId}`);
}

export async function readAttachmentRecords(userId, sessionId, attachmentSource) {
  await using runtime = await openSessionAuditRuntime();
  return runtime.attachmentService.readAttachmentMetas({ userId, sessionId, attachmentSource });
}

async function findFileMutationRecords(directory) {
  let entries = [];
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if (error?.code === "ENOENT") return [];
    throw error;
  }
  const records = [];
  for (const entry of entries) {
    const child = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "file-mutations") {
        const names = (await fs.readdir(child, { withFileTypes: true }))
          .filter((item) => item.isFile() && item.name.endsWith(".json"))
          .map((item) => item.name)
          .sort();
        records.push(...(await Promise.all(names.map((name) => readJson(path.join(child, name))))));
      } else {
        records.push(...(await findFileMutationRecords(child)));
      }
    }
  }
  return records;
}

export async function readFileMutationRecords(userId, sessionId, { rootSessionId = "" } = {}) {
  const scopeId = String(rootSessionId || sessionId || "").trim();
  if (!scopeId) return [];
  return (
    await Promise.all(
      (await sessionTreeRoots(userId, scopeId)).map((root) => findFileMutationRecords(root)),
    )
  ).flat();
}

export async function waitForPluginRuntimeEvents(
  userId,
  sessionId,
  predicate,
  { timeoutMs = 15000 } = {},
) {
  const deadline = Date.now() + timeoutMs;
  let events = [];
  while (Date.now() < deadline) {
    events = (await readSessionRuntimeEvents(userId, sessionId)).filter((record) =>
      String(record?.event || "").startsWith("plugin."),
    );
    if (predicate(events)) return events;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(
    `plugin runtime events did not converge for session ${sessionId}: ${JSON.stringify(events)}`,
  );
}

export async function waitForPluginExecutionEvents(
  userId,
  sessionId,
  predicate,
  { timeoutMs = 15000 } = {},
) {
  const deadline = Date.now() + timeoutMs;
  let events = [];
  while (Date.now() < deadline) {
    events = (await readSessionExecutionEvents(userId, sessionId)).filter((record) =>
      String(record?.event || "").startsWith("plugin."),
    );
    if (predicate(events)) return events;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(
    `plugin execution events did not converge for session ${sessionId}: ${JSON.stringify(events)}`,
  );
}

export async function readPluginLogArtifacts(root, filename) {
  const parsed = path.parse(filename);
  const archives = (await fs.readdir(root, { withFileTypes: true }))
    .filter(
      (entry) =>
        entry.isFile() &&
        isRotatedPluginLogName(entry.name, {
          name: parsed.name,
          extension: parsed.ext,
        }),
    )
    .map((entry) => entry.name)
    .sort();
  const records = [];
  for (const name of [...archives, filename]) {
    for await (const record of iterateCommittedJsonLines(path.join(root, name)))
      records.push(record);
  }
  return records;
}

function harnessRunRoot(userId, dialogProcessId) {
  return path.join(workspaceRoot(), userId, "runtime/plugin-data/harness/runs", dialogProcessId);
}

export async function readHarnessContext(userId, dialogProcessId) {
  return readJson(path.join(harnessRunRoot(userId, dialogProcessId), "context-snapshot.json"));
}

export async function readHarnessRun(userId, dialogProcessId) {
  const root = harnessRunRoot(userId, dialogProcessId);
  return {
    run: await readJson(path.join(root, "harness-run.json")),
    events: await readPluginLogArtifacts(root, "events.jsonl"),
    capabilityTraces: await readJsonLinesIfPresent(path.join(root, "capability-traces.jsonl")),
  };
}

export async function waitForHarnessRun(
  userId,
  dialogProcessId,
  predicate,
  { timeoutMs = PROTOCOL_TIMEOUTS.harness } = {},
) {
  const deadline = Date.now() + timeoutMs;
  let run = null;
  while (Date.now() < deadline) {
    try {
      run = await readHarnessRun(userId, dialogProcessId);
      if (predicate(run)) return run;
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(
    `Harness run did not converge for dialog ${dialogProcessId}: ${JSON.stringify(run)}`,
  );
}
