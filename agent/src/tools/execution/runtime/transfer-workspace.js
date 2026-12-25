/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createHash } from "node:crypto";
import { lstat, open, readdir, realpath } from "node:fs/promises";
import { readSingleLinkFile } from "@noobot/platform-compatibility/file-system";
import { filePath as path } from "@noobot/path-resolver";

import { WORKSPACE_LAYOUT } from "@noobot/workspace-protocol";
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";
export const TRANSFER_LIMITS = LENGTH_THRESHOLDS.androidExecution;
const EXCLUDED = new Set([
  WORKSPACE_LAYOUT.RUNTIME_DIR,
  "node_modules",
  "config.json",
  "config-params.json",
  "global.config.json",
  "memory",
  "skills",
  "services",
]);
const privateEntry = (name) =>
  name.startsWith(".") ||
  EXCLUDED.has(name.toLowerCase()) ||
  /\.(pem|key|p12|pfx|jks|keystore)$/i.test(name);
export const hashBytes = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function isTransferPath(relative) {
  return (
    typeof relative === "string" &&
    relative.length > 0 &&
    !relative.includes("\\") &&
    !relative.includes("\0") &&
    !/^[a-z]:/i.test(relative) &&
    relative.split("/").every((part) => part.length > 0 && !privateEntry(part))
  );
}

export function validateRelativePath(relative) {
  if (!isTransferPath(relative)) throw new Error("execution_transfer_path_denied");
  return relative;
}

export async function assertTransferPath(root, relative) {
  return resolveTransferPath(await realpath(root), relative);
}

async function resolveTransferPath(canonicalRoot, relative) {
  validateRelativePath(relative);
  let current = canonicalRoot;
  for (const part of relative.split("/")) {
    current = path.join(current, part);
    const info = await existingInfo(current);
    if (!info) continue;
    if (
      info.isSymbolicLink() ||
      (!info.isFile() && !info.isDirectory()) ||
      (info.isFile() && info.nlink !== 1)
    ) {
      throw new Error("execution_transfer_link_denied");
    }
  }
  return current;
}

const snapshotReader = {
  lstat,
  open,
  denied: () => new Error("execution_transfer_link_denied"),
};

async function readSnapshotBytes(handle, info) {
  const size = Number(info.size);
  const buffer = Buffer.alloc(size + 1);
  let length = 0;
  while (length < buffer.length) {
    const { bytesRead } = await handle.read(buffer, length, buffer.length - length);
    if (bytesRead === 0) break;
    length += bytesRead;
  }
  const after = await handle.stat({ bigint: true });
  if (length !== size || after.mtimeNs !== info.mtimeNs || after.ctimeNs !== info.ctimeNs)
    throw new Error("execution_transfer_size_changed");
  return buffer.subarray(0, length);
}

export async function snapshotWorkspace(root, authorize, originals) {
  const canonicalRoot = await realpath(root);
  const files = [];
  let totalBytes = 0;
  async function visit(relativeDirectory) {
    const directory = path.join(canonicalRoot, relativeDirectory);
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (privateEntry(entry.name)) continue;
      const relative = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
      const filename = await resolveTransferPath(canonicalRoot, relative);
      if (entry.isDirectory()) {
        await visit(relative);
        continue;
      }
      if (authorize) await authorize(filename);
      const bytes = await readSingleLinkFile(filename, snapshotReader, (handle, info) => {
        if (info.size > TRANSFER_LIMITS.fileBytes) throw new Error("execution_transfer_file_limit");
        if (
          files.length >= QUANTITY_THRESHOLDS.androidExecution.maxFiles ||
          info.size > TRANSFER_LIMITS.totalBytes - totalBytes
        )
          throw new Error("execution_transfer_quota");
        return readSnapshotBytes(handle, info);
      });
      totalBytes += bytes.length;
      const sha256 = hashBytes(bytes);
      const data = originals?.get(relative)?.sha256 === sha256 ? null : bytes.toString("base64");
      files.push({ path: relative, sha256, data });
    }
  }
  await visit("");
  return files;
}

function referenceTotalBytes(file, original, total) {
  if (!original || original.sha256 !== file.sha256)
    throw new Error("execution_transfer_reference_invalid");
  const next = total + Buffer.byteLength(original.data, "base64");
  if (next > TRANSFER_LIMITS.totalBytes) throw new Error("execution_transfer_quota");
  return next;
}

export function validateManifest(files, originals) {
  if (!Array.isArray(files) || files.length > QUANTITY_THRESHOLDS.androidExecution.maxFiles)
    throw new Error("execution_transfer_manifest_invalid");
  let total = 0;
  const manifest = new Map();
  for (const file of files) {
    validateRelativePath(file.path);
    if (manifest.has(file.path)) throw new Error("execution_transfer_manifest_invalid");
    const original = originals?.get(file.path);
    if (file.data === null) {
      total = referenceTotalBytes(file, original, total);
      manifest.set(file.path, original);
      continue;
    }
    if (typeof file.data !== "string" || (original && original.sha256 === file.sha256))
      throw new Error("execution_transfer_manifest_invalid");
    const bytes = Buffer.from(file.data, "base64");
    total += bytes.length;
    if (
      bytes.length > TRANSFER_LIMITS.fileBytes ||
      total > TRANSFER_LIMITS.totalBytes ||
      bytes.toString("base64") !== file.data ||
      hashBytes(bytes) !== file.sha256
    )
      throw new Error("execution_transfer_digest_invalid");
    manifest.set(file.path, file);
  }
  return manifest;
}

async function existingInfo(file) {
  try {
    return await lstat(file);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}
