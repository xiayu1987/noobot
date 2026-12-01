/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { access, readdir, readFile } from "@noobot/shared/file-system";
import { mkdir, rm } from "node:fs/promises";
import { filePath as path } from "@noobot/path-resolver";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { createTextFileStore } from "@noobot/storage-engine/text-file";
import { writeDurableJsonFile } from "@noobot/storage-engine/durable-file";
import {
  isMissingPersistencePathError,
  readOptionalPersistedJsonFile,
} from "@noobot/storage-engine/json-file-reader";

export async function fileExists(filePath = "") {
  try {
    await access(filePath);
    return true;
  } catch (error) {
    if (isMissingPersistencePathError(error)) return false;
    throw error;
  }
}

export async function readOptionalJson(filePath) {
  return readOptionalPersistedJsonFile({ filePath, readFile });
}

export async function writeJson(filePath, payload = {}) {
  await writeDurableJsonFile(filePath, JSON.stringify(payload, null, 2));
}

function memoryTextStore() {
  const error = (code) => (cause) => Object.assign(new Error(code, { cause }), { code });
  return createTextFileStore({
    timeoutMs: TIME_THRESHOLDS.fileMutation.lockTimeoutMs,
    pollMs: TIME_THRESHOLDS.fileMutation.lockPollIntervalMs,
    busyError: error("MEMORY_TEXT_BUSY"),
    missingError: error("MEMORY_TEXT_PATH_MISSING"),
    identityError: error("MEMORY_TEXT_IDENTITY_CHANGED"),
  });
}

export function readText(filePath, fallback = "") {
  return memoryTextStore().read(filePath, fallback);
}

export function appendText(filePath, content = "") {
  return memoryTextStore().append(filePath, content);
}

export async function listTextFilesRecursive(dirPath = "", extension = ".md") {
  const out = [];
  for (const entry of await safeReadDirEntries(dirPath)) {
    const entryPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) out.push(...(await listTextFilesRecursive(entryPath, extension)));
    else if (entry.isFile() && entry.name.endsWith(extension)) out.push(entryPath);
  }
  return out.sort();
}

export function writeText(filePath, content = "") {
  return memoryTextStore().write(filePath, content);
}

export function updateText(filePath, transform) {
  return memoryTextStore().update(filePath, transform);
}

export async function ensureDir(dirPath = "") {
  await mkdir(dirPath, { recursive: true });
}

export async function safeReadDirEntries(dirPath = "") {
  try {
    return await readdir(dirPath, { withFileTypes: true });
  } catch (error) {
    if (isMissingPersistencePathError(error)) return [];
    throw error;
  }
}

export async function removeDir(dirPath = "") {
  await rm(dirPath, { recursive: true, force: true });
}
