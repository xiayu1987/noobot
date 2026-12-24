/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { filePath as path } from "@noobot/path-resolver";
import {
  requireStorageConsolidationIntent,
  STORAGE_CONSOLIDATION_SUFFIX,
} from "@noobot/storage-protocol";
import { fsOpen, fsUnlink } from "./fs-adapter.js";
import { writeDurableJsonFile, syncStorageDirectory } from "./durable-file.js";

const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function readRegularFile(file, optional = false) {
  try {
    await using handle = await fsOpen(
      file,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink !== 1)
      throw new TypeError(`Consolidation requires a single-link regular file: ${file}`);
    return await handle.readFile();
  } catch (error) {
    if (optional && error.code === "ENOENT") return null;
    throw error;
  }
}

async function prepare(file, parts, pending) {
  const original = await readRegularFile(file);
  const chunks = [original];
  const entries = [];
  for (const part of parts) {
    if (path.dirname(part) !== path.dirname(file) || part === file || part === pending)
      throw new TypeError("Consolidation parts must be distinct siblings of the target");
    const bytes = await readRegularFile(part);
    chunks.push(bytes);
    entries.push({ name: path.basename(part), sha256: digest(bytes) });
  }
  const intent = requireStorageConsolidationIntent(
    {
      version: 1,
      beforeSha256: digest(original),
      content: Buffer.concat(chunks).toString("base64"),
      parts: entries,
    },
    path.basename(file),
  );
  await writeDurableJsonFile(pending, JSON.stringify(intent), 0o600);
  return intent;
}

async function validateParts(file, intent, published) {
  const existing = [];
  for (const entry of intent.parts) {
    const part = path.join(path.dirname(file), entry.name);
    const bytes = await readRegularFile(part, true);
    if (bytes === null && !published)
      throw new Error(`Consolidation part is missing before publication: ${part}`);
    if (bytes === null) continue;
    if (digest(bytes) !== entry.sha256) throw new Error(`Consolidation part changed: ${part}`);
    existing.push(part);
  }
  return existing;
}

export async function consolidateFileParts(file, parts) {
  const pending = `${file}${STORAGE_CONSOLIDATION_SUFFIX}`;
  const stored = await readRegularFile(pending, true);
  if (stored === null && parts.length === 0) return false;
  const intent =
    stored === null
      ? await prepare(file, parts, pending)
      : requireStorageConsolidationIntent(JSON.parse(stored.toString("utf8")), path.basename(file));
  const content = Buffer.from(intent.content, "base64");
  const current = await readRegularFile(file);
  if (digest(current) !== intent.beforeSha256 && !current.equals(content))
    throw new Error(`Consolidation target changed: ${file}`);
  const published = current.equals(content);
  const existing = await validateParts(file, intent, published);
  if (!published) await writeDurableJsonFile(file, content);
  for (const part of existing) await fsUnlink(part);
  await syncStorageDirectory(path.dirname(file));
  await fsUnlink(pending);
  await syncStorageDirectory(path.dirname(file));
  return true;
}
