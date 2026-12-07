/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import * as fs from "@noobot/shared/file-system";
import nativeFs from "node:fs/promises";
import { syncDirectory } from "@noobot/platform-compatibility/file-system";
import {
  writeDurableJsonFile,
  recoverDurableJsonPublication,
} from "@noobot/storage-engine/durable-file";
import {
  readStorageFileState,
  rotateStorageFile,
  listStorageArchives,
  removeStorageArchives,
} from "@noobot/storage-engine/rotating-file";
import { createTextFileStore } from "@noobot/storage-engine/text-file";
import path from "node:path";
import { HARNESS_FLUSH_REASONS, HARNESS_TERMINAL_RUN_STATUSES } from "../core/constants.js";
import { ensureIntervalCleanupTask } from "../utils/cleanup-scheduler.js";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { randomUUID } from "node:crypto";
import { rotatedPluginLogName, isRotatedPluginLogName } from "@noobot/plugin-protocol/log-artifact";
import {
  findDeletedRunSession,
  manifestSessionIds,
  withHarnessRunsMutation,
} from "./run-mutation.js";

const manifestCache = new Map();
const pendingJsonlRuns = new Map();
const runWriteQueues = new Map();
const pendingJsonlAppends = new Map();
function createJsonlStore() {
  return createTextFileStore({
    timeoutMs: TIME_THRESHOLDS.fileMutation.lockTimeoutMs,
    pollMs: TIME_THRESHOLDS.fileMutation.lockPollIntervalMs,
    missingError: (cause) => cause,
    busyError: () => new Error("Harness JSONL target is busy"),
    identityError: () => new Error("Harness JSONL target identity changed"),
  });
}
const MISSING_MANIFEST = Symbol("missing harness manifest");

function cleanupStaleManifests() {
  const now = Date.now();
  for (const entry of manifestCache.values()) {
    if (now <= entry.expiresAt) continue;
    void flushScheduledManifest(entry);
  }
}

export async function updateManifestCached(paths, runtimeParams, mergeFn) {
  const debounceMs = runtimeParams.manifestDebounceMs;
  if (!Number.isSafeInteger(debounceMs) || debounceMs < 0)
    throw new TypeError("harness manifest write requires runtimeParams.manifestDebounceMs");
  return withRunWrite(paths, (manifest) =>
    updateManifestLocked({ paths, runtimeParams, mergeFn, debounceMs, manifest }),
  );
}

async function updateManifestLocked({ paths, runtimeParams, mergeFn, debounceMs, manifest }) {
  const key = paths.manifest;
  ensureIntervalCleanupTask(
    "harness_manifest_cache_cleanup",
    cleanupStaleManifests,
    runtimeParams.manifestCleanupIntervalMs,
  );
  const previous = manifestCache.get(key);
  const next = mergeFn(previous?.value ?? manifest);
  assertRunOwnership(paths, next);
  clearTimeout(previous?.timer);
  const entry = {
    run: paths,
    value: next,
    expiresAt: Date.now() + runtimeParams.manifestCacheMaxAgeMs,
  };
  manifestCache.set(key, entry);

  if (HARNESS_TERMINAL_RUN_STATUSES.has(next.status) || debounceMs === 0) {
    await publishBufferedManifest(entry);
  } else {
    entry.timer = setTimeout(() => flushScheduledManifest(entry), debounceMs);
  }
}

async function publishBufferedManifest(entry) {
  const key = entry.run.manifest;
  clearTimeout(entry.timer);
  await writeJsonValidated(key, entry.value);
  manifestCache.delete(key);
}

async function flushScheduledManifest(entry) {
  if (entry.flushQueued) return;
  entry.flushQueued = true;
  try {
    await flushManifest(entry.run, (current) => current === entry);
  } catch (err) {
    console.warn(
      `[harness] Manifest scheduled write failed for ${entry.run.manifest}: ${err.message}`,
    );
  } finally {
    entry.flushQueued = false;
  }
}

async function flushManifest(run, shouldFlush) {
  await withRunWrite(
    run,
    async () => {
      const entry = manifestCache.get(run.manifest);
      if (entry && shouldFlush(entry)) await publishBufferedManifest(entry);
    },
    { buffered: true },
  );
}

export async function flushAllManifests() {
  for (const { run } of [...manifestCache.values()]) await flushManifest(run, () => true);
}

const jsonlBuffers = new Map();
const jsonlFlushTimers = new Map();

const jsonlFlushFailures = new Map();
const jsonlFlushStrategies = new Map();

function isMissingPathError(error) {
  return error?.code === "ENOENT";
}

async function withRunWrite(run, operation, { buffered = false } = {}) {
  const previous = runWriteQueues.get(run.runDir);
  const current = (async () => {
    if (previous) await previous;
    return withHarnessRunsMutation(run.basePath, () => executeRunWrite(run, operation, buffered));
  })();
  const settled = current.then(
    () => undefined,
    () => undefined,
  );
  runWriteQueues.set(run.runDir, settled);
  try {
    return await current;
  } finally {
    if (runWriteQueues.get(run.runDir) === settled) runWriteQueues.delete(run.runDir);
  }
}

async function assertRunSessionActive(run) {
  const deletedSessionId = await findDeletedRunSession(run);
  if (deletedSessionId) {
    throw Object.assign(new Error(`Harness run belongs to deleted session ${deletedSessionId}`), {
      code: "SESSION_DELETED",
    });
  }
}

function assertRunOwnership(run, manifest) {
  const [sessionId, parentSessionId = null] = manifestSessionIds(manifest);
  if (sessionId !== run.sessionId || parentSessionId !== run.parentSessionId) {
    throw new Error(`Harness run ownership mismatch: ${run.runDir}`);
  }
}

export function initializeRun(run) {
  return withHarnessRunsMutation(run.basePath, async () => {
    await assertRunSessionActive(run);
    const manifest = await readJson(run.manifest, MISSING_MANIFEST);
    if (manifest !== MISSING_MANIFEST) {
      assertRunOwnership(run, manifest);
      return;
    }
    await publishRun(run);
  });
}

async function publishRun(run) {
  const runsDir = path.dirname(run.runDir);
  const stagingDir = path.join(path.dirname(runsDir), ".run-publication");
  const sync = (directory) => syncDirectory({ directory, open: fs.open });
  await nativeFs.mkdir(runsDir, { recursive: true });
  await nativeFs.rm(stagingDir, { recursive: true, force: true });
  await nativeFs.mkdir(stagingDir);
  await nativeFs.writeFile(
    path.join(stagingDir, path.basename(run.manifest)),
    JSON.stringify({ sessionId: run.sessionId, parentSessionId: run.parentSessionId }),
    { flag: "wx", flush: true },
  );
  await sync(stagingDir);
  await nativeFs.rename(stagingDir, run.runDir);
  await sync(runsDir);
  await sync(path.dirname(runsDir));
}

async function executeRunWrite(run, operation, buffered) {
  let manifest;
  try {
    await assertRunSessionActive(run);
    manifest = await readJson(run.manifest, MISSING_MANIFEST);
    if (manifest === MISSING_MANIFEST)
      throw Object.assign(new Error(`Harness run is not present: ${run.runDir}`), {
        code: "HARNESS_RUN_NOT_FOUND",
      });
    assertRunOwnership(run, manifest);
  } catch (error) {
    if (error.code !== "SESSION_DELETED" && error.code !== "HARNESS_RUN_NOT_FOUND") throw error;
    discardRunBuffers(run.runDir);
    if (buffered) return;
    throw error;
  }
  return operation(manifest);
}

export function discardRunBuffers(runDir) {
  for (const [key, entry] of manifestCache) {
    if (path.dirname(key) !== runDir) continue;
    clearTimeout(entry.timer);
    manifestCache.delete(key);
  }
  for (const key of pendingJsonlRuns.keys()) {
    if (path.dirname(key) !== runDir) continue;
    clearJsonlFlushTimer(key);
    jsonlBuffers.delete(key);
    jsonlFlushFailures.delete(key);
    jsonlFlushStrategies.delete(key);
    pendingJsonlRuns.delete(key);
    pendingJsonlAppends.delete(key);
  }
}

function clearJsonlFlushTimer(filePath = "") {
  const timer = jsonlFlushTimers.get(filePath);
  if (timer) clearTimeout(timer);
  jsonlFlushTimers.delete(filePath);
}

function scheduleJsonlFlush(filePath, delayMs) {
  if (jsonlFlushTimers.has(filePath) || delayMs <= 0) return;
  const timer = setTimeout(() => {
    flushJsonlBuffer(filePath, timer).catch((error) => {
      console.error(`[harness] Background JSONL flush failed for ${filePath}:`, error);
    });
  }, delayMs);
  jsonlFlushTimers.set(filePath, timer);
}

function computeJsonlRetryDelayMs(retries, { retryBaseDelayMs, retryMaxDelayMs }) {
  const jitteredBackoff = retryBaseDelayMs * 2 ** (retries - 1) * (0.5 + Math.random());
  return Math.min(retryMaxDelayMs, Math.max(1, Math.round(jitteredBackoff)));
}

function estimateUtf8Bytes(inputText = "") {
  return Buffer.byteLength(String(inputText || ""), "utf8");
}

function calculateJsonlBufferBytes(buffer = []) {
  if (!Array.isArray(buffer) || !buffer.length) return 0;
  return buffer.reduce((sum, line) => sum + estimateUtf8Bytes(line), 0);
}

export async function appendJsonlBuffered(run, filePath, record, strategy, flushHint = {}) {
  requireRunArtifactPath(run, filePath);
  if (!filePath || !record) throw new TypeError("JSONL append requires a path and record");
  const line = JSON.stringify(record);
  if (typeof line !== "string" || estimateUtf8Bytes(line) > strategy.maxBufferBytes)
    throw new RangeError("JSONL record exceeds buffer capacity");
  return withRunWrite(run, () => appendJsonlRecord({ run, filePath, line, strategy, flushHint }));
}

async function appendJsonlRecord({ run, filePath, line, strategy, flushHint }) {
  if (jsonlFlushFailures.has(filePath)) {
    await flushJsonlBufferLocked(filePath, requireJsonlFlushStrategy(filePath));
  }
  let buffer = jsonlBuffers.get(filePath);
  if (
    buffer &&
    (buffer.length >= strategy.maxBufferEntries ||
      calculateJsonlBufferBytes(buffer) + estimateUtf8Bytes(line) > strategy.maxBufferBytes)
  ) {
    await flushJsonlBufferLocked(filePath, strategy);
    buffer = jsonlBuffers.get(filePath);
  }
  if (!buffer) {
    buffer = [];
    jsonlBuffers.set(filePath, buffer);
  }

  buffer.push(line);
  jsonlFlushStrategies.set(filePath, strategy);
  pendingJsonlRuns.set(filePath, run);

  if (buffer.length >= strategy.maxSize || shouldFlushJsonl(flushHint.reason, strategy)) {
    await flushJsonlBufferLocked(filePath, strategy);
  } else {
    scheduleJsonlFlush(filePath, strategy.maxTime);
  }
}

function shouldFlushJsonl(reason, strategy) {
  return (
    (reason === HARNESS_FLUSH_REASONS.TERMINAL && strategy.onTerminal) ||
    (reason === HARNESS_FLUSH_REASONS.ERROR && strategy.onError)
  );
}

export async function flushRunArtifacts(run, reason) {
  const files = [run.events, run.prompts, run.capabilityTraces];
  if (
    !runWriteQueues.has(run.runDir) &&
    !manifestCache.has(run.manifest) &&
    !files.some((file) => jsonlBuffers.has(file))
  )
    return;
  await withRunWrite(
    run,
    async () => {
      const entry = manifestCache.get(run.manifest);
      if (entry) await publishBufferedManifest(entry);
      for (const file of files) {
        const strategy = jsonlFlushStrategies.get(file);
        if (!strategy || !shouldFlushJsonl(reason, strategy)) continue;
        await flushJsonlBufferLocked(file, strategy);
      }
    },
    { buffered: true },
  );
}

async function flushJsonlBuffer(filePath, timer) {
  const run = pendingJsonlRuns.get(filePath);
  if (!run) return;
  return withRunWrite(
    run,
    () => {
      if (timer && jsonlFlushTimers.get(filePath) !== timer) return;
      if (!jsonlBuffers.has(filePath)) return;
      return flushJsonlBufferLocked(filePath, requireJsonlFlushStrategy(filePath));
    },
    { buffered: true },
  );
}

async function flushJsonlBufferLocked(filePath, strategy) {
  clearJsonlFlushTimer(filePath);
  const buffer = jsonlBuffers.get(filePath);
  if (!buffer || buffer.length === 0) return;

  const lines = buffer.join("\n") + "\n";
  try {
    await appendFileValidated(filePath, lines, strategy);
    jsonlFlushFailures.delete(filePath);
    jsonlBuffers.delete(filePath);
    jsonlFlushStrategies.delete(filePath);
    pendingJsonlRuns.delete(filePath);
  } catch (err) {
    console.error(`[harness] JSONL flush failed for ${filePath}:`, err.message);
    const retries = Number(jsonlFlushFailures.get(filePath) || 0) + 1;
    jsonlFlushFailures.set(filePath, retries);
    if (retries <= strategy.maxRetry)
      scheduleJsonlFlush(filePath, computeJsonlRetryDelayMs(retries, strategy));
    throw err;
  }
}

export async function flushAllJsonlBuffers() {
  const filePaths = Array.from(jsonlBuffers.keys());
  for (const filePath of filePaths) {
    await flushJsonlBuffer(filePath);
  }
}

function requireJsonlFlushStrategy(filePath) {
  const strategy = jsonlFlushStrategies.get(filePath);
  if (!strategy) throw new Error(`harness JSONL buffer has no flush strategy: ${filePath}`);
  return strategy;
}

export async function readJson(filePath, fallback = null) {
  try {
    const content = await fs.readFile(filePath, "utf-8");
    return JSON.parse(content);
  } catch (error) {
    if (isMissingPathError(error)) return fallback;
    throw error;
  }
}

export async function writeJson(run, filePath, data) {
  requireRunArtifactPath(run, filePath);
  await withRunWrite(run, () => writeJsonValidated(filePath, data));
}

function requireRunArtifactPath(run, filePath) {
  if (path.dirname(filePath) !== run.runDir || filePath === run.manifest) {
    throw new TypeError("harness write requires a run artifact path other than the manifest");
  }
}

async function writeJsonValidated(filePath, data) {
  const content = JSON.stringify(data, null, 2);
  await recoverDurableJsonPublication(filePath);
  await writeDurableJsonFile(filePath, content);
}

function buildRotatedJsonlPath(filePath = "") {
  const parsed = path.parse(filePath);
  return path.join(
    parsed.dir,
    rotatedPluginLogName({
      name: parsed.name,
      extension: parsed.ext || ".jsonl",
      timestamp: new Date(),
      suffix: randomUUID(),
    }),
  );
}

function isRotatedJsonlForFile(entryName = "", filePath = "") {
  const parsed = path.parse(filePath);
  const ext = parsed.ext || ".jsonl";
  return isRotatedPluginLogName(String(entryName || ""), { name: parsed.name, extension: ext });
}

async function pruneRotatedJsonlFiles(filePath = "", maxFiles = 0) {
  const keep = Number(maxFiles);
  if (!Number.isFinite(keep) || keep <= 0) return;
  const rotated = await listStorageArchives(filePath, (candidate) =>
    isRotatedJsonlForFile(path.basename(candidate), filePath),
  );
  await removeStorageArchives(
    rotated.slice(0, Math.max(0, rotated.length - keep)).map(({ file }) => file),
  );
}

async function rotateJsonlIfNeeded(filePath, content, strategy) {
  const { maxFileBytes } = strategy;
  if (maxFileBytes <= 0) return;
  await rotateStorageFile({
    file: filePath,
    state: await readStorageFileState(filePath),
    appendBytes: estimateUtf8Bytes(content),
    maxBytes: maxFileBytes,
    archive: buildRotatedJsonlPath,
  });
}

async function appendFileValidated(filePath, content, strategy) {
  let commit = pendingJsonlAppends.get(filePath);
  if (!commit) {
    const jsonlStore = createJsonlStore();
    await jsonlStore.recover(filePath);
    await rotateJsonlIfNeeded(filePath, content, strategy);
    commit = jsonlStore.prepareAppend(filePath, content);
    pendingJsonlAppends.set(filePath, commit);
  }
  if (strategy.maxFileBytes > 0) await pruneRotatedJsonlFiles(filePath, strategy.maxFiles);
  await commit();
  pendingJsonlAppends.delete(filePath);
}
