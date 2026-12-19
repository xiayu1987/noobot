/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import fs from "node:fs";
import { isMigrationCommitError } from "./migration.js";
import { isDeepStrictEqual } from "node:util";
import { publishExclusive } from "./exclusive-publication.js";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { isPlainObject } from "./value.js";
import { TIME_THRESHOLDS } from "./time-thresholds.js";
import {
  activateRuntimeParams,
  activeRuntimeParams,
  createDefaultRuntimeParamsDocument,
  validateRuntimeParamsDocument,
  validateRuntimeOverrides,
  runtimeParamsError,
  RUNTIME_PARAM_CATALOG,
  runtimeParamValue,
  coreRuntimeParamOverrides,
} from "./runtime-params.js";

function parseRuntimeParamsDocument(filePath) {
  let text;
  try {
    text = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return createDefaultRuntimeParamsDocument();
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw Object.assign(
      runtimeParamsError("INVALID_RUNTIME_PARAMS_DOCUMENT", `invalid JSON in ${filePath}`),
      { cause },
    );
  }
}

export function readRuntimeParamsDocument(filePath, catalog) {
  return validateRuntimeParamsDocument(parseRuntimeParamsDocument(filePath), catalog);
}

export function readRuntimeParamsSchemaVersion(filePath) {
  return parseRuntimeParamsDocument(filePath)?.schemaVersion;
}

const lockStaleDefinition = RUNTIME_PARAM_CATALOG.find(
  ({ key }) => key === "time.fileMutation.lockStaleMs",
);

export function migrateRuntimeParamsFile(
  filePath,
  { catalog, transform, write, onDeferred, commitBlockers = [] },
) {
  function prepare() {
    const stored = parseRuntimeParamsDocument(filePath);
    const { document, report } = transform(stored);
    const next = validateRuntimeParamsDocument(document, catalog);
    return { stored, next, changed: document !== stored, report };
  }
  if (!write) return prepare().report;
  if (commitBlockers.length) {
    const snapshot = prepare();
    onDeferred(snapshot.next, "RUNTIME_PARAMS_PREFLIGHT_BLOCKED", commitBlockers);
    return snapshot.report;
  }
  let plan;
  try {
    return withStoreLock(
      `${filePath}.lock`,
      () => runtimeParamValue(prepare().next, lockStaleDefinition),
      () => {
        plan = prepare();
        if (plan.changed) publishRuntimeParamsDocument(filePath, plan.next);
        return plan.report;
      },
    );
  } catch (error) {
    if (!onDeferred || !isMigrationCommitError(error)) throw error;
    plan ??= prepare();
    if (!plan.changed || !isDeepStrictEqual(plan.stored, parseRuntimeParamsDocument(filePath)))
      throw error;
    onDeferred(plan.next, error.code);
    return plan.report;
  }
}

export const RUNTIME_PARAMS_COMMIT_DEFERRED = "RUNTIME_PARAMS_COMMIT_DEFERRED";
let managedCatalog = RUNTIME_PARAM_CATALOG;
let deferredMigration;

export function initializeRuntimeParams(filePath, { catalog, pendingCommit } = {}) {
  if (!path.isAbsolute(filePath)) throw new TypeError("runtime params path must be absolute");
  const stored = pendingCommit ?? parseRuntimeParamsDocument(filePath);
  const document = validateRuntimeParamsDocument(
    catalog ? stored : { ...stored, overrides: coreRuntimeParamOverrides(stored?.overrides) },
    catalog,
  );
  activateRuntimeParams(document, catalog);
  deferredMigration = pendingCommit ? { filePath, document } : undefined;
  if (catalog) managedCatalog = catalog;
  return document;
}

function lockCorrupted(lockFile, reason) {
  return runtimeParamsError(
    "RUNTIME_PARAMS_LOCK_CORRUPTED",
    `runtime parameter lock ${reason}: ${lockFile}`,
    500,
  );
}

function readLockOwner(lockFile) {
  const text = fs.readFileSync(lockFile, "utf8");
  if (!text) throw lockCorrupted(lockFile, "has no owner");
  return { text, modifiedAt: fs.statSync(lockFile).mtimeMs };
}

function isLockFresh(owner, staleMs) {
  return Date.now() - owner.modifiedAt < staleMs;
}

function busyError(lockFile) {
  return runtimeParamsError(
    "RUNTIME_PARAMS_BUSY",
    `runtime parameter store is locked: ${lockFile}`,
    409,
  );
}

function publishLockByLink(source, target) {
  fs.linkSync(source, target);
  fs.unlinkSync(source);
}

function publishLock(candidate, lockPath) {
  try {
    publishExclusive(candidate, lockPath, publishLockByLink);
    return true;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    return false;
  }
}

function restoreReplacedLock(claimed, lockPath) {
  try {
    publishExclusive(claimed, lockPath, publishLockByLink);
  } catch (error) {
    if (error.code === "EEXIST") throw lockCorrupted(lockPath, "was replaced concurrently");
    throw error;
  }
}

function reclaimStaleLock(lockPath, owner) {
  const claimed = `${lockPath}.${randomUUID()}.stale`;
  try {
    fs.renameSync(lockPath, claimed);
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
  const claimedOwner = readLockOwner(claimed);
  if (claimedOwner.text !== owner.text) {
    restoreReplacedLock(claimed, lockPath);
    throw busyError(lockPath);
  }
  fs.unlinkSync(claimed);
  return true;
}

function acquireStoreLock(lockPath, readStaleMs) {
  const record = randomUUID();
  const candidate = `${lockPath}.${randomUUID()}.owner`;
  fs.writeFileSync(candidate, record, { mode: 0o600, flag: "wx" });
  try {
    while (!publishLock(candidate, lockPath)) {
      const owner = readLockOwner(lockPath);
      if (isLockFresh(owner, readStaleMs())) throw busyError(lockPath);
      reclaimStaleLock(lockPath, owner);
    }
    return record;
  } catch (error) {
    fs.rmSync(candidate, { force: true });
    throw error;
  }
}

function releaseStoreLock(lockPath, record) {
  if (fs.readFileSync(lockPath, "utf8") !== record)
    throw lockCorrupted(lockPath, "is no longer owned by this writer");
  fs.unlinkSync(lockPath);
}

function withStoreLock(lockPath, readStaleMs, work) {
  const record = acquireStoreLock(lockPath, readStaleMs);
  let result;
  try {
    result = work();
  } catch (error) {
    try {
      releaseStoreLock(lockPath, record);
    } catch (releaseError) {
      releaseError.cause = error;
      throw releaseError;
    }
    throw error;
  }
  releaseStoreLock(lockPath, record);
  return result;
}

function publishRuntimeParamsDocument(filePath, document) {
  const temporary = `${filePath}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, `${JSON.stringify(document, null, 2)}\n`, {
      mode: 0o600,
      flag: "wx",
      flush: true,
    });
    fs.renameSync(temporary, filePath);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

export function createRuntimeParamsStore(
  filePath,
  { active = activeRuntimeParams, catalog = managedCatalog } = {},
) {
  const catalogRevision = createHash("sha256").update(JSON.stringify(catalog)).digest("hex");
  function project(saved) {
    const running = active();
    return {
      ok: true,
      schemaVersion: saved.schemaVersion,
      revision: saved.revision,
      catalogRevision,
      activeRevision: running.revision,
      restartRequired: saved.revision !== running.revision,
      overrides: saved.overrides,
      catalog: catalog.map((definition) => ({
        ...definition,
        ...(!definition.consumers && { activeValue: runtimeParamValue(running, definition) }),
        savedValue: runtimeParamValue(saved, definition),
      })),
      lastChange: saved.history.at(-1) ?? null,
    };
  }

  function read() {
    if (deferredMigration?.filePath === filePath) {
      return {
        ...project(deferredMigration.document),
        readOnlyReason: RUNTIME_PARAMS_COMMIT_DEFERRED,
        restartRequired: true,
      };
    }
    return project(readRuntimeParamsDocument(filePath, catalog));
  }

  function save(request, actor) {
    if (deferredMigration?.filePath === filePath) {
      throw runtimeParamsError(
        RUNTIME_PARAMS_COMMIT_DEFERRED,
        "Runtime parameter migration is read-only until restart",
        409,
      );
    }
    if (
      !isPlainObject(request) ||
      Object.keys(request).some(
        (key) => !["revision", "catalogRevision", "overrides"].includes(key),
      )
    ) {
      throw runtimeParamsError(
        "INVALID_RUNTIME_PARAMS",
        "expected revision, catalogRevision and overrides",
      );
    }
    const { revision, catalogRevision: requestedCatalog, overrides } = request;
    if (!actor) throw runtimeParamsError("RUNTIME_PARAMS_ACTOR_REQUIRED", "actor is required");
    if (!Number.isSafeInteger(revision) || revision < 0)
      throw runtimeParamsError("INVALID_RUNTIME_PARAMS_REVISION", "revision is required");
    if (requestedCatalog !== catalogRevision)
      throw runtimeParamsError(
        "RUNTIME_PARAMS_CONFLICT",
        "runtime parameter catalog changed; reload before saving",
        409,
      );
    const validated = validateRuntimeOverrides(overrides, catalog);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    return withStoreLock(
      `${filePath}.lock`,
      () => TIME_THRESHOLDS.fileMutation.lockStaleMs,
      () => {
        const previous = readRuntimeParamsDocument(filePath, catalog);
        if (previous.revision !== revision)
          throw runtimeParamsError(
            "RUNTIME_PARAMS_CONFLICT",
            "runtime parameters changed; reload before saving",
            409,
          );
        const changes = catalog.flatMap((definition) => {
          const before = runtimeParamValue(previous, definition);
          const after = runtimeParamValue({ overrides: validated }, definition);
          return before === after ? [] : [{ key: definition.key, before, after }];
        });
        if (!changes.length) return project(previous);
        const next = validateRuntimeParamsDocument(
          {
            schemaVersion: previous.schemaVersion,
            revision: revision + 1,
            overrides: validated,
            history: [
              ...previous.history,
              { revision: revision + 1, actor, at: new Date().toISOString(), changes },
            ],
          },
          catalog,
        );
        const response = project(next);
        publishRuntimeParamsDocument(filePath, next);
        return response;
      },
    );
  }
  return { read, save, catalogRevision };
}

function canonicalWritePath(filePath) {
  try {
    return fs.realpathSync(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return path.join(canonicalWritePath(path.dirname(filePath)), path.basename(filePath));
  }
}

export function assertRuntimeParamsFileWriteAllowed(filePath, protectedFile) {
  const target = canonicalWritePath(path.resolve(filePath));
  const protectedPath = canonicalWritePath(path.resolve(protectedFile));
  if (target === protectedPath || target.startsWith(`${protectedPath}.`)) {
    throw runtimeParamsError(
      "RUNTIME_PARAMS_MANAGED_FILE",
      "use the runtime parameters API to change this file",
      403,
    );
  }
}
