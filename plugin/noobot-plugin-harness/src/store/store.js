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
import { createHarnessJsonlFlushStrategySchema } from "../core/options.js";
import { ensureIntervalCleanupTask } from "../utils/cleanup-scheduler.js";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { randomUUID } from "node:crypto";
import { isPlainObject, text } from "@noobot/shared/value";
import { rotatedPluginLogName, isRotatedPluginLogName } from "@noobot/plugin-protocol/log-artifact";
import {
  findDeletedRunSession,
  manifestSessionIds,
  withHarnessRunsMutation,
} from "./run-mutation.js";

const manifestCache = new Map();
const manifestWriteTimers = new Map();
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
  for (const [key, entry] of manifestCache) {
    if (now - entry.updatedAt <= TIME_THRESHOLDS.harness.manifestCacheMaxAgeMs) continue;
    void flushManifestDebounced(key);
  }
}

export async function updateManifestCached(
  paths,
  ctx,
  patch,
  options,
  capabilityRuntime,
  mergeFn,
  debounceMs = TIME_THRESHOLDS.harness.manifestDebounceMs,
) {
  return withRunWrite(paths, (manifest) =>
    updateManifestLocked({
      paths,
      ctx,
      patch,
      options,
      capabilityRuntime,
      mergeFn,
      debounceMs,
      manifest,
    }),
  );
}

async function updateManifestLocked({
  paths,
  ctx,
  patch,
  options,
  capabilityRuntime,
  mergeFn,
  debounceMs,
  manifest,
}) {
  const key = paths.manifest;
  ensureIntervalCleanupTask(
    "harness_manifest_cache_cleanup",
    cleanupStaleManifests,
    TIME_THRESHOLDS.harness.manifestCleanupIntervalMs,
  );
  const current = manifestCache.get(key)?.value ?? manifest;

  const next = mergeFn(current, ctx, patch, options, capabilityRuntime);
  assertRunOwnership(paths, next);
  manifestCache.set(key, { run: paths, value: next, updatedAt: Date.now() });

  const existingTimer = manifestWriteTimers.get(key);
  if (existingTimer) clearTimeout(existingTimer);

  const isTerminal = HARNESS_TERMINAL_RUN_STATUSES.has(String(patch.status || ""));

  if (isTerminal) {
    clearTimeout(manifestWriteTimers.get(key));
    manifestWriteTimers.delete(key);
    await writeJsonValidated(key, next);
    manifestCache.delete(key);
  } else if (debounceMs > 0) {
    manifestWriteTimers.set(
      key,
      setTimeout(() => flushManifestDebounced(key), debounceMs),
    );
  } else {
    await writeJsonValidated(key, next);
    manifestCache.delete(key);
  }
}

async function flushManifestDebounced(key) {
  try {
    await flushManifest(key);
  } catch (err) {
    console.warn(`[harness] Manifest debounced write failed for ${key}: ${err.message}`);
  }
}

async function flushManifest(key) {
  const run = manifestCache.get(key)?.run;
  if (!run) return;
  await withRunWrite(
    run,
    async () => {
      const entry = manifestCache.get(key);
      if (!entry) return;
      clearTimeout(manifestWriteTimers.get(key));
      manifestWriteTimers.delete(key);
      await writeJsonValidated(key, entry.value);
      manifestCache.delete(key);
    },
    { buffered: true },
  );
}

export async function flushAllManifests() {
  for (const key of [...manifestCache.keys()]) await flushManifest(key);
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
  for (const key of manifestCache.keys()) {
    if (path.dirname(key) !== runDir) continue;
    clearTimeout(manifestWriteTimers.get(key));
    manifestWriteTimers.delete(key);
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

function normalizeFlushStrategy(input) {
  if (!isPlainObject(input)) {
    throw new TypeError("harness appendJsonlBuffered requires a jsonlFlushStrategy object");
  }
  return createHarnessJsonlFlushStrategySchema().parse(input);
}

function clearJsonlFlushTimer(filePath = "") {
  const timer = jsonlFlushTimers.get(filePath);
  if (timer) clearTimeout(timer);
  jsonlFlushTimers.delete(filePath);
}

function scheduleJsonlFlush(filePath, maxTime, strategy) {
  if (!filePath || jsonlFlushTimers.has(filePath) || maxTime <= 0) return;
  jsonlFlushTimers.set(
    filePath,
    setTimeout(async () => {
      jsonlFlushTimers.delete(filePath);
      await flushJsonlBuffer(filePath, strategy).catch((error) => {
        console.error(`[harness] Background JSONL flush failed for ${filePath}:`, error);
      });
    }, maxTime),
  );
}

function computeJsonlRetryDelayMs(retries = 1) {
  const cappedRetries = Math.max(1, Number(retries) || 1);
  const backoff = Math.min(
    TIME_THRESHOLDS.harness.jsonlRetryMaxDelayMs,
    TIME_THRESHOLDS.harness.jsonlRetryBaseDelayMs * 2 ** (cappedRetries - 1),
  );
  const jitterFactor = 0.5 + Math.random();
  return Math.max(50, Math.round(backoff * jitterFactor));
}

function scheduleJsonlRetry(filePath, strategy, retries) {
  if (!filePath) return;
  const delayMs = computeJsonlRetryDelayMs(retries);
  clearJsonlFlushTimer(filePath);
  jsonlFlushTimers.set(
    filePath,
    setTimeout(async () => {
      jsonlFlushTimers.delete(filePath);
      await flushJsonlBuffer(filePath, strategy).catch((error) => {
        console.error(`[harness] Background JSONL retry failed for ${filePath}:`, error);
      });
    }, delayMs),
  );
}

function estimateUtf8Bytes(inputText = "") {
  return Buffer.byteLength(String(inputText || ""), "utf8");
}

function calculateJsonlBufferBytes(buffer = []) {
  if (!Array.isArray(buffer) || !buffer.length) return 0;
  return buffer.reduce((sum, line) => sum + estimateUtf8Bytes(line), 0);
}

export async function appendJsonlBuffered(run, filePath, record, flushStrategy, flushHint = {}) {
  requireRunArtifactPath(run, filePath);
  if (!filePath || !record) throw new TypeError("JSONL append requires a path and record");
  const strategy = normalizeFlushStrategy(flushStrategy);
  const line = JSON.stringify(record);
  if (typeof line !== "string" || estimateUtf8Bytes(line) > strategy.maxBufferBytes)
    throw new RangeError("JSONL record exceeds buffer capacity");
  return withRunWrite(run, () => appendJsonlRecord({ run, filePath, line, strategy, flushHint }));
}

async function appendJsonlRecord({ run, filePath, line, strategy, flushHint }) {
  if (jsonlFlushFailures.has(filePath)) {
    clearJsonlFlushTimer(filePath);
    await flushJsonlBufferLocked(filePath, requireJsonlFlushStrategy(filePath));
  }
  let buffer = jsonlBuffers.get(filePath);
  if (
    buffer &&
    (buffer.length >= strategy.maxBufferEntries ||
      calculateJsonlBufferBytes(buffer) + estimateUtf8Bytes(line) > strategy.maxBufferBytes)
  ) {
    clearJsonlFlushTimer(filePath);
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

  const reason = text(flushHint?.reason).toLowerCase();
  const shouldFlushByReason =
    (reason === HARNESS_FLUSH_REASONS.TERMINAL && strategy.onTerminal) ||
    (reason === HARNESS_FLUSH_REASONS.ERROR && strategy.onError);

  if (buffer.length >= strategy.maxSize || shouldFlushByReason) {
    clearJsonlFlushTimer(filePath);
    await flushJsonlBufferLocked(filePath, strategy);
  } else {
    scheduleJsonlFlush(filePath, strategy.maxTime, strategy);
  }
}

async function flushJsonlBuffer(filePath, strategy) {
  const run = pendingJsonlRuns.get(filePath);
  if (!run) return;
  return withRunWrite(run, () => flushJsonlBufferLocked(filePath, strategy), { buffered: true });
}

async function flushJsonlBufferLocked(filePath, strategy) {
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
    if (retries <= strategy.maxRetry) scheduleJsonlRetry(filePath, strategy, retries);
    else clearJsonlFlushTimer(filePath);
    throw err;
  }
}

export async function flushAllJsonlBuffers() {
  const filePaths = Array.from(jsonlBuffers.keys());
  for (const filePath of filePaths) {
    clearJsonlFlushTimer(filePath);
    await flushJsonlBuffer(filePath, requireJsonlFlushStrategy(filePath));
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
