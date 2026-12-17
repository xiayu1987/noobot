import { createHash } from "node:crypto";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import path from "node:path";

export const TRANSFER_LIMITS = Object.freeze({ files: 4096, fileBytes: 16 * 1024 * 1024, totalBytes: 64 * 1024 * 1024 });
const EXCLUDED = new Set(["runtime", "node_modules", "config.json", "config-params.json", "global.config.json", "memory", "skills", "services"]);
const privateEntry = (name) => name.startsWith(".") || EXCLUDED.has(name.toLowerCase()) || /\.(pem|key|p12|pfx|jks|keystore)$/i.test(name);
export const hashBytes = (bytes) => createHash("sha256").update(bytes).digest("hex");

export function validateRelativePath(relative) {
  if (typeof relative !== "string" || !relative || relative.includes("\\") || relative.includes("\0") ||
      relative.startsWith("/") || relative.split("/").some((part) => !part || privateEntry(part)) ||
      /^[a-z]:/i.test(relative)) throw new Error("execution_transfer_path_denied");
  return relative;
}

export async function assertTransferPath(root, relative) {
  validateRelativePath(relative);
  const canonicalRoot = await realpath(root);
  let current = canonicalRoot;
  for (const part of relative.split("/")) {
    current = path.join(current, part);
    let info;
    try { info = await lstat(current); }
    catch (error) { if (error.code === "ENOENT") continue; throw error; }
    if (info.isSymbolicLink() || (!info.isFile() && !info.isDirectory()) || (info.isFile() && info.nlink !== 1)) {
      throw new Error("execution_transfer_link_denied");
    }
  }
  return path.join(canonicalRoot, ...relative.split("/"));
}

export async function snapshotWorkspace(root, authorize) {
  const files = [];
  let totalBytes = 0;
  async function visit(relativeDirectory) {
    const entries = await readdir(path.join(root, relativeDirectory), { withFileTypes: true });
    for (const entry of entries) {
      if (privateEntry(entry.name)) continue;
      const relative = relativeDirectory ? `${relativeDirectory}/${entry.name}` : entry.name;
      const filename = await assertTransferPath(root, relative);
      if (entry.isDirectory()) { await visit(relative); continue; }
      if (authorize) await authorize(filename);
      const info = await lstat(filename);
      if (!info.isFile() || info.size > TRANSFER_LIMITS.fileBytes) throw new Error("execution_transfer_file_limit");
      const bytes = await readFile(filename);
      totalBytes += bytes.length;
      if (files.length >= TRANSFER_LIMITS.files || totalBytes > TRANSFER_LIMITS.totalBytes) throw new Error("execution_transfer_quota");
      files.push({ path: relative, sha256: hashBytes(bytes), data: bytes.toString("base64") });
    }
  }
  await visit("");
  return files;
}

export function validateManifest(files) {
  if (!Array.isArray(files) || files.length > TRANSFER_LIMITS.files) throw new Error("execution_transfer_manifest_invalid");
  let total = 0;
  const seen = new Set();
  for (const file of files) {
    validateRelativePath(file.path);
    if (seen.has(file.path) || typeof file.data !== "string") throw new Error("execution_transfer_manifest_invalid");
    seen.add(file.path);
    const bytes = Buffer.from(file.data, "base64");
    total += bytes.length;
    if (bytes.length > TRANSFER_LIMITS.fileBytes || total > TRANSFER_LIMITS.totalBytes ||
        bytes.toString("base64") !== file.data || hashBytes(bytes) !== file.sha256) throw new Error("execution_transfer_digest_invalid");
  }
  return files;
}
