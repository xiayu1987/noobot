/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  filePath,
  isAbsolutePathAnyPlatform,
  normalizePathForPlatform,
  normalizeSlashPath,
} from "./platform.js";
import { PLATFORM, normalizePlatform } from "@noobot/platform-compatibility/platform";
import { isPlainObject, text, isObjectLike } from "@noobot/shared/value";
import { normalizeMountPath, normalizeWorkspacePath } from "@noobot/shared/locator";
import {
  BUILTIN_PATH_POLICY,
  HOST_FILESYSTEM_ROOT,
  PATH_POLICY_CONTRACT,
  PATH_REF_VIEWS,
  TRUST_ALL_DIRECTORIES,
} from "./path-policy-defaults.js";
export {
  BUILTIN_PATH_POLICY,
  HOST_FILESYSTEM_ROOT,
  PATH_REF_VIEWS,
} from "./path-policy-defaults.js";

export const PATH_CAPABILITIES = Object.freeze({
  FILE_READ: "file.read",
  FILE_WRITE: "file.write",
  FILE_PATCH: "file.patch",
  FILE_SEARCH: "file.search",
  DOCUMENT_INPUT: "document.input",
  MULTIMODAL_INPUT: "multimodal.input",
  SCRIPT_INPUT: "script.input",
  SCRIPT_OUTPUT: "script.output",
  NATIVE_INPUT: "native.input",
});

export const PATH_ENTRY_KIND = Object.freeze({
  MISSING: "missing",
  FILE: "file",
  DIRECTORY: "directory",
  OTHER: "other",
});

export const PLATFORM_PROTECTED_ROOTS = deepFreeze({
  [PLATFORM.LINUX]: ["/proc", "/sys", "/dev"],
  [PLATFORM.ANDROID]: ["/proc", "/sys", "/dev", "/system", "/vendor", "/apex"],
  [PLATFORM.MACOS]: ["/dev"],
  [PLATFORM.WINDOWS]: [],
});

const RESOLVED_PATH_POLICIES = new WeakSet();

function deepFreeze(value) {
  if (!isObjectLike(value) || Object.isFrozen(value)) return value;
  for (const item of Object.values(value)) deepFreeze(item);
  return Object.freeze(value);
}

function mergePolicy(base, override) {
  if (override === undefined) {
    if (Array.isArray(base)) return [...base];
    if (!isPlainObject(base)) return base;
    return Object.fromEntries(
      Object.entries(base).map(([key, value]) => [key, mergePolicy(value, undefined)]),
    );
  }
  if (!isPlainObject(base) || !isPlainObject(override)) {
    return Array.isArray(override) ? [...override] : override;
  }
  const output = mergePolicy(base, undefined);
  for (const [key, value] of Object.entries(override)) {
    output[key] = mergePolicy(base[key], value);
  }
  return output;
}

function toolPathContract(capability, execution, display) {
  return Object.freeze({
    capability,
    accepted: BUILTIN_PATH_POLICY.capabilities[capability].acceptedViews,
    execution,
    display,
  });
}

export const TOOL_PATH_CONTRACTS = Object.freeze({
  fileRead: toolPathContract("file.read", ["host"], "runtime"),
  fileWrite: toolPathContract("file.write", ["host"], "runtime"),
  filePatch: toolPathContract("file.patch", ["host"], "runtime"),
  fileSearch: toolPathContract("file.search", ["host"], "runtime"),
  documentInput: toolPathContract("document.input", ["host"], "attachment"),
  multimodalInput: toolPathContract("multimodal.input", ["host", "service-local"], "attachment"),
  scriptInput: toolPathContract("script.input", ["host", "sandbox"], "runtime"),
  scriptOutput: toolPathContract("script.output", ["host", "sandbox"], "runtime"),
  nativeInput: toolPathContract("native.input", ["task-local"], "attachment"),
});

function resolveMountPathRef(input) {
  const mountPath = text(input.path);
  return Object.freeze({
    view: PATH_REF_VIEWS.MOUNT,
    mount: normalizeMountPath(text(input.mount)),
    path: mountPath === "." ? "." : normalizeWorkspacePath(mountPath),
  });
}

export function resolvePathRef({ input = "", workspaceRoot = "", owner = "" } = {}) {
  if (isPlainObject(input)) {
    const view = text(input.view);
    if (!Object.values(PATH_REF_VIEWS).includes(view))
      throw new Error(`invalid logical path view: ${view || "missing"}`);
    if (view === PATH_REF_VIEWS.ATTACHMENT) {
      if (!isPlainObject(input.identity)) throw new Error("attachment path identity required");
      return Object.freeze({ view, identity: Object.freeze({ ...input.identity }) });
    }
    if (view === PATH_REF_VIEWS.MOUNT) return resolveMountPathRef(input);
    const logicalPath = text(input.path);
    if (!logicalPath) throw new Error(`${view} path required`);
    return Object.freeze({
      view,
      path: normalizePathForPlatform(logicalPath),
      ...(input.owner ? { owner: String(input.owner) } : {}),
    });
  }
  const value = normalizePathForPlatform(input);
  const normalizedRoot = workspaceRoot ? filePath.resolve(workspaceRoot) : "";
  if (isAbsolutePathAnyPlatform(value)) {
    if (normalizedRoot) {
      const relative = filePath.relative(normalizedRoot, filePath.resolve(value));
      if (
        relative !== ".." &&
        !relative.startsWith(`..${filePath.sep}`) &&
        !filePath.isAbsolute(relative)
      ) {
        return Object.freeze({
          view: "workspace",
          path: normalizeSlashPath(relative) || ".",
          ...(owner ? { owner: String(owner) } : {}),
        });
      }
    }
    return Object.freeze({ view: "host", path: value });
  }
  return Object.freeze({
    view: "workspace",
    path: value || ".",
    ...(owner ? { owner: String(owner) } : {}),
  });
}

export function isPathWithinRoot(root, candidate) {
  const relative = filePath.relative(root, candidate);
  return (
    relative === "" ||
    (relative !== ".." &&
      !relative.startsWith(`..${filePath.sep}`) &&
      !filePath.isAbsolute(relative))
  );
}

function assertPolicyOverrideShape(value, contract, path = "path policy") {
  if (contract.kind === "array") {
    if (!Array.isArray(value)) throw new TypeError(`${path} must be an array`);
    value.forEach((item, index) =>
      assertPolicyOverrideShape(item, contract.item, `${path}.${index}`),
    );
    return;
  }
  if (contract.kind !== "object") {
    if (typeof value !== contract.kind) throw new TypeError(`${path} must be a ${contract.kind}`);
    if (contract.nonEmpty && !value.trim()) throw new TypeError(`${path} must be non-empty`);
    if (contract.values) assertEnum(value, contract.values, path);
    return;
  }
  if (!isPlainObject(value)) throw new TypeError(`${path} must be an object`);
  for (const [key, item] of Object.entries(value)) {
    if (!Object.hasOwn(contract.fields, key))
      throw new TypeError(`unsupported ${path} field: ${key}`);
    assertPolicyOverrideShape(item, contract.fields[key], `${path}.${key}`);
  }
}

function assertEnum(value, accepted, path) {
  if (!accepted.includes(value)) {
    throw new TypeError(`${path} must be one of: ${accepted.join(", ")}`);
  }
}

function assertStringArray(value, path, validateItem = null) {
  if (!Array.isArray(value)) throw new TypeError(`${path} must be an array`);
  for (const item of value) {
    if (typeof item !== "string" || !item.trim()) {
      throw new TypeError(`${path} entries must be non-empty strings`);
    }
    if (typeof validateItem === "function") validateItem(item.trim());
  }
}

function assertAbsoluteRoot(root, path) {
  if (!isAbsolutePathAnyPlatform(root)) throw new TypeError(`${path} must be absolute: ${root}`);
}

function assertResolvedPathPolicy(policy) {
  for (const [key, contract] of Object.entries(PATH_POLICY_CONTRACT.fields)) {
    assertPolicyOverrideShape(policy[key], contract, `path policy.${key}`);
  }
  assertStringArray(
    policy.roles.superAdmin.host.allowedRoots,
    "path policy.roles.superAdmin.host.allowedRoots",
    (root) => {
      if (root !== HOST_FILESYSTEM_ROOT) assertAbsoluteRoot(root, "allowed host root");
    },
  );
  assertStringArray(
    policy.roles.superAdmin.host.deniedRoots,
    "path policy.roles.superAdmin.host.deniedRoots",
    (root) => assertAbsoluteRoot(root, "denied host root"),
  );
}

function requireResolvedPathPolicy(pathPolicy) {
  const policy = pathPolicy === undefined ? resolvePathPolicy() : pathPolicy;
  if (!RESOLVED_PATH_POLICIES.has(policy)) {
    throw new TypeError("path policy must be created by resolvePathPolicy");
  }
  return policy;
}

export function resolveSuperAdminHostRoots(pathPolicy) {
  if (!RESOLVED_PATH_POLICIES.has(pathPolicy)) {
    throw new TypeError("path policy must be created by resolvePathPolicy");
  }
  const hostRule = pathPolicy.roles.superAdmin.host;
  return hostRule.access === "allow" ? hostRule.allowedRoots : [];
}

export function resolvePathPolicy({
  policyOverride = {},
  trustedDirectories = undefined,
  platform = process.platform,
} = {}) {
  if (!isPlainObject(policyOverride)) throw new TypeError("path policy override must be an object");
  if (Object.hasOwn(policyOverride, "trustedDirectories")) {
    throw new TypeError("trusted directories must use the trustedDirectories contract field");
  }
  assertPolicyOverrideShape(policyOverride, PATH_POLICY_CONTRACT);
  const executionPlatform = normalizePlatform(platform);
  if (!Object.hasOwn(PLATFORM_PROTECTED_ROOTS, executionPlatform)) {
    throw new TypeError(`unsupported path policy platform: ${String(platform || "<empty>")}`);
  }
  const platformProtectedRoots = PLATFORM_PROTECTED_ROOTS[executionPlatform];
  const platformDefaults = mergePolicy(BUILTIN_PATH_POLICY, {
    roles: {
      superAdmin: {
        host: {
          deniedRoots: platformProtectedRoots,
        },
      },
    },
  });
  const merged = mergePolicy(platformDefaults, policyOverride);
  merged.trustedDirectories = [...resolveTrustedDirectories(trustedDirectories)];
  merged.roles.superAdmin.host.deniedRoots = Array.from(
    new Set([...platformProtectedRoots, ...merged.roles.superAdmin.host.deniedRoots]),
  );
  assertResolvedPathPolicy(merged);
  const resolved = deepFreeze(merged);
  RESOLVED_PATH_POLICIES.add(resolved);
  return resolved;
}

export function resolveTrustedDirectories(configured = undefined) {
  if (configured === undefined) return BUILTIN_PATH_POLICY.trustedDirectories;
  if (!Array.isArray(configured)) throw new TypeError("trusted directories must be an array");
  const normalized = configured.map((item) => {
    if (typeof item !== "string" || !item.trim()) {
      throw new TypeError("trusted directory entries must be non-empty strings");
    }
    const directory = item.trim();
    if (directory !== TRUST_ALL_DIRECTORIES && !isAbsolutePathAnyPlatform(directory)) {
      throw new TypeError(`trusted directory must be absolute: ${directory}`);
    }
    return directory;
  });
  const unique = Array.from(new Set(normalized));
  if (unique.includes(TRUST_ALL_DIRECTORIES) && unique.length !== 1) {
    throw new TypeError('trusted directory wildcard "*" cannot be combined with concrete paths');
  }
  return Object.freeze(unique);
}

export function isTrustedDirectoryPath(candidatePath = "", pathPolicy = undefined) {
  if (typeof candidatePath !== "string") {
    throw new TypeError("trusted-directory candidate must be a string");
  }
  const candidate = candidatePath.trim();
  if (!candidate || !isAbsolutePathAnyPlatform(candidate)) {
    throw new TypeError("trusted-directory candidate must be an absolute path");
  }
  const policy = requireResolvedPathPolicy(pathPolicy);
  const resolvedCandidate = filePath.resolve(candidate);
  if (
    policy.roles.superAdmin.host.deniedRoots.some((root) =>
      isPathWithinRoot(root, resolvedCandidate),
    )
  ) {
    return false;
  }
  const trustedDirectories = policy.trustedDirectories;
  if (trustedDirectories.includes(TRUST_ALL_DIRECTORIES)) return true;
  return trustedDirectories.some((root) => isPathWithinRoot(root, resolvedCandidate));
}

function authorizeMountPath({ pathRef, executionPath, mounts, writeCapability }) {
  if (!executionPath || !isAbsolutePathAnyPlatform(executionPath)) {
    throw new TypeError("mount path authorization requires an absolute execution path");
  }
  const mount = mounts.find((item) => item.target === pathRef.mount);
  if (!mount) return "mount_not_configured";
  if (!isPathWithinRoot(mount.source, executionPath)) return "mount_path_out_of_scope";
  if (mount.readOnly === true && writeCapability) return "mount_read_only";
  return "allowed";
}

function authorizeWorkspacePath({
  pathRef,
  principal,
  roles,
  writeCapability,
  executionPath,
  workspaceRoot,
}) {
  const owner = text(pathRef.owner || principal?.userId);
  const principalId = text(principal?.userId);
  const workspaceRule =
    principal?.role === "super_admin" ? roles.superAdmin.workspace : roles.regularUser.workspace;
  const access =
    owner && principalId && owner !== principalId ? workspaceRule.others : workspaceRule.own;
  if (access === "deny" || (access === "read_only" && writeCapability))
    return "workspace_owner_not_authorized";
  if (executionPath && !(workspaceRoot && isPathWithinRoot(workspaceRoot, executionPath)))
    return "workspace_path_out_of_scope";
  return "allowed";
}

function authorizeHostPath({ executionPath, principal, rule, hostRule }) {
  if (!executionPath || !isAbsolutePathAnyPlatform(executionPath)) {
    throw new TypeError("host path authorization requires an absolute execution path");
  }
  if (
    rule.hostRequiresRole === "deny" ||
    (rule.hostRequiresRole === "super_admin" && principal?.role !== "super_admin") ||
    hostRule.access !== "allow"
  )
    return "host_path_not_authorized";
  if (hostRule.deniedRoots.some((root) => isPathWithinRoot(root, executionPath)))
    return "host_path_denied";
  if (
    !hostRule.allowedRoots.some(
      (root) => root === HOST_FILESYSTEM_ROOT || isPathWithinRoot(root, executionPath),
    )
  )
    return "host_path_out_of_scope";
  return "allowed";
}

export function authorizePathRef({
  pathRef,
  principal = {},
  capability = "",
  pathPolicy = undefined,
  executionPath = "",
  workspaceRoot = "",
  mounts = [],
} = {}) {
  const effectivePolicy = requireResolvedPathPolicy(pathPolicy);
  if (!Object.hasOwn(effectivePolicy.capabilities, capability))
    throw new Error(`unknown path capability: ${capability}`);
  const rule = effectivePolicy.capabilities[capability];
  if (!rule.acceptedViews.includes(pathRef?.view))
    return Object.freeze({ allowed: false, code: "path_view_not_accepted", pathRef, capability });
  const writeCapability = [
    PATH_CAPABILITIES.FILE_WRITE,
    PATH_CAPABILITIES.FILE_PATCH,
    PATH_CAPABILITIES.SCRIPT_OUTPUT,
  ].includes(capability);
  let code = "allowed";
  let policy = "workspace_access";
  if (pathRef.view === PATH_REF_VIEWS.MOUNT) {
    code = authorizeMountPath({ pathRef, executionPath, mounts, writeCapability });
    policy = "mount_access";
  } else if (pathRef.view === PATH_REF_VIEWS.WORKSPACE) {
    code = authorizeWorkspacePath({
      pathRef,
      principal,
      roles: effectivePolicy.roles,
      writeCapability,
      executionPath,
      workspaceRoot,
    });
  } else if (pathRef.view === PATH_REF_VIEWS.HOST) {
    code = authorizeHostPath({
      executionPath,
      principal,
      rule,
      hostRule: effectivePolicy.roles.superAdmin.host,
    });
    policy = "super_admin_host_access";
  }
  if (code !== "allowed") return Object.freeze({ allowed: false, code, pathRef, capability });
  return Object.freeze({ allowed: true, code, pathRef, capability, policy });
}

export function assertToolPathContract(contract = {}) {
  if (
    !contract.capability ||
    !Array.isArray(contract.accepted) ||
    !Array.isArray(contract.execution) ||
    !contract.display
  )
    throw new Error("invalid tool path contract");
  if (contract.accepted.includes("sandbox"))
    throw new Error("sandbox cannot be a logical path view");
  if (
    contract.execution.includes("sandbox") &&
    ![PATH_CAPABILITIES.SCRIPT_INPUT, PATH_CAPABILITIES.SCRIPT_OUTPUT].includes(contract.capability)
  )
    throw new Error("sandbox execution is restricted to script.input and script.output");
  return Object.freeze({
    ...contract,
    accepted: Object.freeze([...contract.accepted]),
    execution: Object.freeze([...contract.execution]),
  });
}
