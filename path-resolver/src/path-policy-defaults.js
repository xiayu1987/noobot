/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isObjectLike } from "@noobot/shared/value";

export const TRUST_ALL_DIRECTORIES = "*";
export const HOST_FILESYSTEM_ROOT = "<host-filesystem>";

export const PATH_REF_VIEWS = Object.freeze({
  WORKSPACE: "workspace",
  HOST: "host",
  MOUNT: "mount",
  ATTACHMENT: "attachment",
  TASK_LOCAL: "task-local",
});

function deepFreeze(value) {
  if (!isObjectLike(value) || Object.isFrozen(value)) return value;
  for (const item of Object.values(value)) deepFreeze(item);
  return Object.freeze(value);
}

const DEFAULT_CAPABILITIES = {
  "file.read": { acceptedViews: ["workspace", "mount", "host"], hostRequiresRole: "super_admin" },
  "file.write": { acceptedViews: ["workspace", "mount", "host"], hostRequiresRole: "super_admin" },
  "file.patch": { acceptedViews: ["workspace", "mount", "host"], hostRequiresRole: "super_admin" },
  "file.search": { acceptedViews: ["workspace", "mount", "host"], hostRequiresRole: "super_admin" },
  "document.input": {
    acceptedViews: ["workspace", "mount", "attachment", "host"],
    hostRequiresRole: "super_admin",
  },
  "multimodal.input": {
    acceptedViews: ["workspace", "mount", "attachment", "host"],
    hostRequiresRole: "super_admin",
  },
  "script.input": { acceptedViews: ["workspace", "mount", "attachment"], hostRequiresRole: "deny" },
  "script.output": {
    acceptedViews: ["workspace", "mount", "host"],
    hostRequiresRole: "super_admin",
  },
  "native.input": {
    acceptedViews: ["workspace", "mount", "attachment", "host"],
    hostRequiresRole: "super_admin",
  },
};

const policyObject = (fields) => ({ kind: "object", fields });
const policyString = (values) => ({ kind: "string", ...(values ? { values } : {}) });
const policyStrings = (values) => ({
  kind: "array",
  item: { ...policyString(values), nonEmpty: true },
});
const workspaceAccess = policyString(["deny", "read_only", "read_write"]);
const workspacePolicy = policyObject({ own: workspaceAccess, others: workspaceAccess });
const capabilityPolicy = policyObject({
  acceptedViews: policyStrings(Object.values(PATH_REF_VIEWS)),
  hostRequiresRole: policyString(["deny", "super_admin"]),
});
const displayPolicy = policyString([
  "logical",
  "runtime",
  "attachment",
  "task-local",
  "none",
  "identity",
  "execution",
]);

export const PATH_POLICY_CONTRACT = deepFreeze(
  policyObject({
    roles: policyObject({
      regularUser: policyObject({ workspace: workspacePolicy }),
      superAdmin: policyObject({
        workspace: workspacePolicy,
        host: policyObject({
          access: policyString(["deny", "allow"]),
          allowedRoots: policyStrings(),
          deniedRoots: policyStrings(),
        }),
      }),
    }),
    capabilities: policyObject(
      Object.fromEntries(Object.keys(DEFAULT_CAPABILITIES).map((key) => [key, capabilityPolicy])),
    ),
    resolution: policyObject({ followSymbolicLinks: { kind: "boolean" } }),
    display: policyObject({
      fileTools: displayPolicy,
      scriptTools: displayPolicy,
      nativeScript: displayPolicy,
      attachments: displayPolicy,
      errors: displayPolicy,
      audit: displayPolicy,
    }),
  }),
);

export const BUILTIN_PATH_POLICY = deepFreeze({
  trustedDirectories: [TRUST_ALL_DIRECTORIES],
  roles: {
    regularUser: { workspace: { own: "read_write", others: "deny" } },
    superAdmin: {
      workspace: { own: "read_write", others: "read_write" },
      host: { access: "allow", allowedRoots: [HOST_FILESYSTEM_ROOT], deniedRoots: [] },
    },
  },
  capabilities: DEFAULT_CAPABILITIES,
  resolution: { followSymbolicLinks: false },
  display: {
    fileTools: "logical",
    scriptTools: "logical",
    nativeScript: "task-local",
    attachments: "identity",
    errors: "logical",
    audit: "execution",
  },
});
