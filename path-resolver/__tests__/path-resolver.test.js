/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  PATH_CAPABILITIES,
  PATH_PLATFORMS,
  TOOL_PATH_VIEWS,
  TOOL_PATH_RESOLUTION_ERROR,
  classifyToolInputPath,
  detectPathPlatform,
  normalizePathForPlatform,
  isPathWithinRoot,
  isTrustedDirectoryPath,
  PLATFORM_PROTECTED_ROOTS,
  resolveTrustedDirectories,
  TASK_PATH_KINDS,
  createTaskPath,
  isTaskPath,
  normalizeTaskPathRelative,
  parseTaskPath,
  projectTaskPathText,
  resolveTaskPath,
  assertToolPathContract,
  authorizePathRef,
  BUILTIN_PATH_POLICY,
  resolvePathPolicy,
  resolvePathRef,
  resolveToolInputPath,
  resolveSandboxMount,
  resolveConfiguredSandboxMounts,
  SANDBOX_MOUNT_KIND,
  TOOL_PATH_CONTRACTS,
} from "../src/index.js";

const mountRuntime = {
  basePath: "/srv/workspaces/u1",
  systemRuntime: { userId: "u1" },
  globalConfig: {
    security: {
      executionIsolation: {
        mode: "sandbox",
        sandbox: {
          provider: "docker",
          scope: "user",
          mounts: [
            { source: "C:\\data", target: "/data" },
            { source: "/srv/assets", target: "/data/assets" },
          ],
        },
      },
    },
  },
};

function sandboxRuntime(scope, { basePath = mountRuntime.basePath, mounts } = {}) {
  const { executionIsolation } = mountRuntime.globalConfig.security;
  return {
    ...mountRuntime,
    basePath,
    globalConfig: {
      security: {
        executionIsolation: {
          ...executionIsolation,
          sandbox: {
            ...executionIsolation.sandbox,
            scope,
            mounts: mounts ?? executionIsolation.sandbox.mounts,
          },
        },
      },
    },
  };
}

test("resolveSandboxMount maps the longest configured mount target back to its host source", () => {
  const assets = resolveSandboxMount({ sandboxPath: "/data/assets/a.png", runtime: mountRuntime });
  assert.equal(assets.hostPath, "/srv/assets/a.png");
  assert.equal(assets.kind, SANDBOX_MOUNT_KIND.CONFIGURED);
  assert.equal(
    resolveSandboxMount({ sandboxPath: "/data/x.txt", runtime: mountRuntime }).hostPath,
    "C:/data/x.txt",
  );
  assert.equal(
    resolveSandboxMount({ sandboxPath: "/data", runtime: mountRuntime }).hostPath,
    "C:/data",
  );
});

test("resolveSandboxMount projects /workspace only through the workspace mount protocol", () => {
  const userScoped = resolveSandboxMount({
    sandboxPath: "/workspace/a.txt",
    runtime: sandboxRuntime("user"),
  });
  assert.equal(userScoped.kind, SANDBOX_MOUNT_KIND.WORKSPACE);
  assert.equal(userScoped.hostPath, "/srv/workspaces/u1/a.txt");
  assert.equal(
    resolveSandboxMount({ sandboxPath: "/workspace/u1/a.txt", runtime: sandboxRuntime("global") })
      .hostPath,
    "/srv/workspaces/u1/a.txt",
  );
});

test("resolveSandboxMount has no mapping outside sandbox mode", () => {
  const hostRuntime = {
    ...mountRuntime,
    globalConfig: { security: { executionIsolation: { mode: "host" } } },
  };
  assert.equal(
    resolveSandboxMount({ sandboxPath: "/workspace/a.txt", runtime: hostRuntime }),
    null,
  );
});

test("resolveSandboxMount requires explicit runtime identity and basePath in sandbox mode", () => {
  assert.throws(
    () =>
      resolveSandboxMount({
        sandboxPath: "/workspace/a.txt",
        runtime: { ...mountRuntime, systemRuntime: {}, userId: "stale" },
      }),
    /systemRuntime\.userId/,
  );
  assert.throws(
    () =>
      resolveSandboxMount({
        sandboxPath: "/workspace/a.txt",
        runtime: { ...mountRuntime, basePath: "" },
      }),
    /basePath/,
  );
});

test("resolveToolInputPath authorizes workspace mount paths as host workspace paths", () => {
  const workspacePath = path.join(tmpdir(), "workspaces", "u1");
  const assetPath = path.join(tmpdir(), "assets");
  const runtime = sandboxRuntime("user", {
    basePath: workspacePath,
    mounts: [
      { source: path.join(tmpdir(), "data"), target: "/data" },
      { source: assetPath, target: "/data/assets" },
    ],
  });
  const result = resolveToolInputPath({
    inputPath: "/workspace/runtime/a.txt",
    runtime,
    workspacePath,
    allowSandbox: true,
  });
  assert.equal(result.ok, true);
  assert.equal(
    result.resolvedPath,
    normalizePathForPlatform(path.join(workspacePath, "runtime", "a.txt")),
  );
  assert.equal(result.mountPathRef, undefined);
  const mounted = resolveToolInputPath({
    inputPath: "/data/assets/a.png",
    runtime,
    workspacePath,
    allowHostAbsolute: true,
    allowSandbox: true,
  });
  assert.deepEqual(mounted.mountPathRef, { view: "mount", mount: "/data/assets", path: "a.png" });
  assert.equal(mounted.resolvedPath, normalizePathForPlatform(path.join(assetPath, "a.png")));
  const mountRoot = resolveToolInputPath({
    inputPath: "/data/assets",
    runtime,
    workspacePath,
    allowSandbox: true,
  });
  assert.deepEqual(mountRoot.mountPathRef, { view: "mount", mount: "/data/assets", path: "." });
  assert.deepEqual(
    resolveConfiguredSandboxMounts(runtime).map((item) => item.target),
    ["/data", "/data/assets"],
  );
  assert.deepEqual(resolveConfiguredSandboxMounts({ ...mountRuntime, globalConfig: {} }), []);
});

test("normalizes cross-platform path syntax through the protocol", () => {
  assert.equal(detectPathPlatform("C:\\work\\file.txt"), PATH_PLATFORMS.WINDOWS);
  assert.equal(normalizePathForPlatform("C:\\work\\..\\src\\file.txt"), "C:/src/file.txt");
});

test("path containment distinguishes parent traversal from dot-prefixed names", () => {
  assert.equal(isPathWithinRoot("/srv/workspace", "/srv/workspace"), true);
  assert.equal(isPathWithinRoot("/srv/workspace", "/srv/workspace/..reports/a.txt"), true);
  assert.equal(isPathWithinRoot("/srv/workspace", "/srv/outside.txt"), false);
});

test("classifies tool input views as one canonical result", () => {
  assert.equal(classifyToolInputPath("src/file.js").view, TOOL_PATH_VIEWS.WORKSPACE_RELATIVE);
  assert.equal(classifyToolInputPath("/project/file.js").view, TOOL_PATH_VIEWS.SANDBOX_ABSOLUTE);
  assert.equal(classifyToolInputPath("C:\\work\\file.js").view, TOOL_PATH_VIEWS.HOST_ABSOLUTE);
});

test("rejects workspace-relative traversal before it can be reclassified as a host path", () => {
  const workspacePath = path.join(tmpdir(), "workspaces", "alice");
  const escaped = resolveToolInputPath({
    inputPath: "../outside.txt",
    workspacePath,
  });
  assert.equal(escaped.ok, false);
  assert.equal(escaped.view, TOOL_PATH_VIEWS.WORKSPACE_RELATIVE);
  assert.equal(escaped.error, TOOL_PATH_RESOLUTION_ERROR.WORKSPACE_PATH_OUT_OF_SCOPE);
  assert.equal(escaped.resolvedPath, "");

  const normalizedInside = resolveToolInputPath({
    inputPath: "reports/drafts/../final.txt",
    workspacePath,
  });
  assert.equal(normalizedInside.ok, true);
  assert.equal(
    normalizedInside.resolvedPath,
    normalizePathForPlatform(path.join(workspacePath, "reports", "final.txt")),
  );

  const dotPrefixedInside = resolveToolInputPath({
    inputPath: "..reports/final.txt",
    workspacePath,
  });
  assert.equal(dotPrefixedInside.ok, true);
  assert.equal(
    dotPrefixedInside.resolvedPath,
    normalizePathForPlatform(path.join(workspacePath, "..reports", "final.txt")),
  );
});

test("resolveToolInputPath gives relative and absolute forms one execution path identity", () => {
  const workspacePath = path.join(tmpdir(), "workspaces", "identity");
  const relative = resolveToolInputPath({
    inputPath: "产品介绍.docx",
    workspacePath,
    allowHostAbsolute: true,
  });
  const absolute = resolveToolInputPath({
    inputPath: path.join(workspacePath, "产品介绍.docx"),
    workspacePath,
    allowHostAbsolute: true,
  });
  assert.equal(relative.ok, true);
  assert.equal(absolute.ok, true);
  assert.equal(relative.resolvedPath, absolute.resolvedPath);
});

test("sandbox mode treats unmapped absolute paths as execution paths, never host refs", () => {
  const runtime = {
    basePath: "/srv/workspaces/alice",
    systemRuntime: { userId: "alice" },
    globalConfig: {
      security: {
        executionIsolation: {
          mode: "sandbox",
          sandbox: { provider: "docker", scope: "user" },
        },
      },
    },
  };
  const result = resolveToolInputPath({
    inputPath: "/tmp/container-private.txt",
    runtime,
    workspacePath: runtime.basePath,
    allowHostAbsolute: true,
    allowSandbox: true,
  });
  assert.equal(result.ok, false);
  assert.equal(result.view, TOOL_PATH_VIEWS.SANDBOX_ABSOLUTE);
  assert.equal(result.error, TOOL_PATH_RESOLUTION_ERROR.SANDBOX_PATH_NOT_MAPPED);
  assert.equal(result.resolvedPath, "");
});

test("resolveToolInputPath resolves inputs normalizing to empty as the workspace root", () => {
  const workspacePath = path.join(tmpdir(), "ws");
  for (const inputPath of [".", "./", "./.", "a/.."]) {
    const result = resolveToolInputPath({ inputPath, workspacePath });
    assert.equal(result.ok, true, inputPath);
    assert.equal(result.view, TOOL_PATH_VIEWS.WORKSPACE_RELATIVE, inputPath);
    assert.equal(result.resolvedPath, normalizePathForPlatform(workspacePath), inputPath);
  }
  const empty = resolveToolInputPath({ inputPath: "  ", workspacePath });
  assert.equal(empty.error, TOOL_PATH_RESOLUTION_ERROR.EMPTY_PATH);
});

test("task-local paths have one token and resolution protocol", () => {
  const output = createTaskPath({ kind: TASK_PATH_KINDS.OUTPUT, relative: "media/result.mp4" });
  assert.equal(output, "output://media/result.mp4");
  assert.equal(isTaskPath(output, { kind: TASK_PATH_KINDS.OUTPUT }), true);
  assert.deepEqual(parseTaskPath(output), {
    token: output,
    kind: TASK_PATH_KINDS.OUTPUT,
    relative: "media/result.mp4",
  });
  const outputRoot = path.join(tmpdir(), "output");
  assert.equal(
    resolveTaskPath({ token: output, roots: { output: outputRoot } }).path,
    path.join(outputRoot, "media", "result.mp4"),
  );
  assert.equal(createTaskPath({ kind: TASK_PATH_KINDS.OUTPUT, allowRoot: true }), "output://");
  assert.throws(
    () => createTaskPath({ kind: TASK_PATH_KINDS.TEMP, relative: "../escape" }),
    /safe relative path without parent traversal/,
  );
  assert.throws(
    () => createTaskPath({ kind: TASK_PATH_KINDS.OUTPUT, relative: "/absolute.txt" }),
    /safe relative path without parent traversal/,
  );
  assert.throws(
    () => createTaskPath({ kind: TASK_PATH_KINDS.OUTPUT, relative: "C:\\absolute.txt" }),
    /safe relative path without parent traversal/,
  );
  assert.equal(normalizeTaskPathRelative("nested/./path//result.txt"), "nested/path/result.txt");
});

test("task-local projection replaces only declared runtime roots", () => {
  assert.equal(
    projectTaskPathText("/runtime/input/0.txt /runtime/input-old/1.txt /home/user/data.txt", [
      { hostRoot: "/runtime/input", taskRoot: "input://" },
    ]),
    "input://0.txt /runtime/input-old/1.txt /home/user/data.txt",
  );
  assert.equal(
    projectTaskPathText("[/runtime/input] /runtime/input-old /runtime/input; /runtime/input", [
      { hostRoot: "/runtime/input", taskRoot: "input://" },
    ]),
    "[input://] /runtime/input-old input://; input://",
  );
  assert.throws(
    () => projectTaskPathText("value", [{ hostRoot: "/runtime/input", taskRoot: "input://0" }]),
    /task root/,
  );
});

test("logical path contracts keep sandbox as execution view only", () => {
  for (const contract of Object.values(TOOL_PATH_CONTRACTS))
    assert.doesNotThrow(() => assertToolPathContract(contract));
  assert.throws(
    () =>
      assertToolPathContract({
        capability: "file.read",
        accepted: ["sandbox"],
        execution: ["host"],
        display: "logical",
      }),
    /sandbox/,
  );
  assert.throws(
    () =>
      assertToolPathContract({
        capability: "file.read",
        accepted: ["workspace"],
        execution: ["sandbox"],
        display: "runtime",
      }),
    /script\.input/,
  );
  assert.throws(
    () => resolvePathRef({ input: { view: "sandbox", path: "/workspace/a.txt" } }),
    /invalid logical path view/,
  );
  const taskLocal = resolvePathRef({ input: { view: "task-local", path: "output://a.txt" } });
  assert.equal(
    authorizePathRef({
      pathRef: taskLocal,
      principal: { role: "super_admin" },
      capability: "file.read",
      pathPolicy: resolvePathPolicy({}),
    }).allowed,
    false,
  );
});

test("built-in path policy is complete and aligned with every tool contract", () => {
  assert.equal(Object.isFrozen(BUILTIN_PATH_POLICY), true);
  assert.equal(Object.isFrozen(BUILTIN_PATH_POLICY.roles.superAdmin.host.deniedRoots), true);
  assert.deepEqual(resolvePathPolicy({ platform: "windows" }), BUILTIN_PATH_POLICY);
  assert.deepEqual(PLATFORM_PROTECTED_ROOTS.linux, ["/proc", "/sys", "/dev"]);
  assert.deepEqual(BUILTIN_PATH_POLICY.display, {
    fileTools: "logical",
    scriptTools: "logical",
    nativeScript: "task-local",
    attachments: "identity",
    errors: "logical",
    audit: "execution",
  });
  for (const contract of Object.values(TOOL_PATH_CONTRACTS)) {
    assert.equal(
      contract.accepted,
      BUILTIN_PATH_POLICY.capabilities[contract.capability].acceptedViews,
    );
  }
});

test("built-in protected roots follow the service execution platform", () => {
  assert.deepEqual(resolvePathPolicy({ platform: "linux" }).roles.superAdmin.host.deniedRoots, [
    "/proc",
    "/sys",
    "/dev",
  ]);
  assert.deepEqual(resolvePathPolicy({ platform: "win32" }).roles.superAdmin.host.deniedRoots, []);
  assert.deepEqual(resolvePathPolicy({ platform: "darwin" }).roles.superAdmin.host.deniedRoots, [
    "/dev",
  ]);
  assert.deepEqual(
    resolvePathPolicy({
      platform: "windows",
      policyOverride: {
        roles: { superAdmin: { host: { deniedRoots: ["C:/Windows/System32"] } } },
      },
    }).roles.superAdmin.host.deniedRoots,
    ["C:/Windows/System32"],
  );
  assert.throws(
    () => resolvePathPolicy({ platform: "unknown" }),
    /unsupported path policy platform/,
  );
});

test("trusted directories default to wildcard while protected roots remain untrusted", () => {
  const policy = resolvePathPolicy({ platform: "linux" });
  assert.deepEqual(resolveTrustedDirectories(), ["*"]);
  assert.equal(isTrustedDirectoryPath("/home/user/project/file.js", policy), true);
  assert.equal(isTrustedDirectoryPath("/proc/1/status", policy), false);
  assert.equal(isTrustedDirectoryPath("/sys/kernel", policy), false);
  assert.equal(isTrustedDirectoryPath("/dev/null", policy), false);
});

test("concrete trusted directories trust only themselves and their descendants", () => {
  const trustedDirectories = ["/srv/project", "/opt/shared"];
  const policy = resolvePathPolicy({ trustedDirectories, platform: "linux" });
  assert.deepEqual(resolveTrustedDirectories(trustedDirectories), trustedDirectories);
  assert.equal(isTrustedDirectoryPath("/srv/project", policy), true);
  assert.equal(isTrustedDirectoryPath("/srv/project/src/index.js", policy), true);
  assert.equal(isTrustedDirectoryPath("/srv/project-other/index.js", policy), false);
  assert.equal(isTrustedDirectoryPath("/home/user/project/index.js", policy), false);
});

test("custom protected roots override wildcard and concrete trust entries", () => {
  const policy = resolvePathPolicy({
    platform: "linux",
    trustedDirectories: ["*"],
    policyOverride: {
      roles: { superAdmin: { host: { deniedRoots: ["/private"] } } },
    },
  });
  assert.equal(isTrustedDirectoryPath("/private/project/file.js", policy), false);
  assert.equal(isTrustedDirectoryPath("/srv/project/file.js", policy), true);
  assert.equal(isTrustedDirectoryPath("/proc/1/status", policy), false);
  assert.deepEqual(resolveTrustedDirectories([]), []);
});

test("trusted-directory protocol rejects ambiguous or relative declarations", () => {
  assert.throws(() => resolveTrustedDirectories(["relative/project"]), /must be absolute/);
  assert.throws(() => resolveTrustedDirectories(["*", "/srv/project"]), /cannot be combined/);
  assert.throws(() => isTrustedDirectoryPath("relative/file.js"), /must be an absolute path/);
  assert.throws(
    () => isTrustedDirectoryPath("/srv/project/file.js", BUILTIN_PATH_POLICY),
    /must be created by resolvePathPolicy/,
  );
});

test("path policy recursively applies only the canonical override", () => {
  const policy = resolvePathPolicy({
    platform: "linux",
    policyOverride: {
      roles: {
        regularUser: { workspace: { others: "read_only" } },
        superAdmin: { host: { allowedRoots: ["/srv/shared"] } },
      },
      capabilities: {
        "file.read": { hostRequiresRole: "deny" },
      },
      display: { fileTools: "none" },
    },
  });

  assert.equal(policy.roles.regularUser.workspace.own, "read_write");
  assert.equal(policy.roles.regularUser.workspace.others, "read_only");
  assert.deepEqual(policy.roles.superAdmin.host.allowedRoots, ["/srv/shared"]);
  assert.deepEqual(policy.roles.superAdmin.host.deniedRoots, ["/proc", "/sys", "/dev"]);
  assert.deepEqual(policy.capabilities["file.read"].acceptedViews, ["workspace", "mount", "host"]);
  assert.equal(policy.capabilities["file.read"].hostRequiresRole, "deny");
  assert.equal(policy.capabilities["file.write"].hostRequiresRole, "super_admin");
  assert.equal(policy.display.fileTools, "none");
  assert.equal(policy.display.scriptTools, "logical");
  assert.throws(
    () => resolvePathPolicy({ policyOverride: { roles: { super_admin: {} } } }),
    /unsupported path policy.roles field: super_admin/,
  );
  assert.throws(
    () =>
      resolvePathPolicy({
        policyOverride: { capabilities: { "file.read": { hostRequiresRole: "any" } } },
      }),
    /hostRequiresRole must be one of/,
  );
  assert.throws(
    () => resolvePathPolicy({ policyOverride: { compatibilityMode: true } }),
    /unsupported path policy field: compatibilityMode/,
  );
});

test("path authorization accepts only resolved policy and enforces read-only access", () => {
  const pathRef = resolvePathRef({
    input: { view: "workspace", path: "report.txt", owner: "other" },
  });
  assert.throws(
    () =>
      authorizePathRef({
        pathRef,
        principal: { userId: "u1", role: "regular_user" },
        capability: PATH_CAPABILITIES.FILE_READ,
        pathPolicy: { roles: {} },
      }),
    /must be created by resolvePathPolicy/,
  );
  const policy = resolvePathPolicy({
    policyOverride: { roles: { regularUser: { workspace: { others: "read_only" } } } },
  });
  assert.equal(
    authorizePathRef({
      pathRef,
      principal: { userId: "u1", role: "regular_user" },
      capability: PATH_CAPABILITIES.FILE_READ,
      pathPolicy: policy,
    }).allowed,
    true,
  );
  assert.equal(
    authorizePathRef({
      pathRef,
      principal: { userId: "u1", role: "regular_user" },
      capability: PATH_CAPABILITIES.FILE_WRITE,
      pathPolicy: policy,
    }).allowed,
    false,
  );
});

test("path authorization rejects inherited capability names as unknown", () => {
  for (const capability of ["__proto__", "constructor", "toString", "unknown"]) {
    assert.throws(
      () =>
        authorizePathRef({
          pathRef: resolvePathRef({ input: "report.txt" }),
          capability,
        }),
      { message: `unknown path capability: ${capability}` },
    );
  }
});

test("path authorization keeps view and owner rejections ahead of path scope checks", () => {
  const pathPolicy = resolvePathPolicy();
  const cases = [
    {
      pathRef: { view: "host", path: "/data/report.txt" },
      capability: "script.input",
      executionPath: "relative",
      code: "path_view_not_accepted",
    },
    {
      pathRef: { view: "workspace", path: "report.txt", owner: "other" },
      capability: "file.write",
      executionPath: "/outside/report.txt",
      workspaceRoot: "/workspace/u1",
      code: "workspace_owner_not_authorized",
    },
  ];
  for (const { code, ...input } of cases) {
    const result = authorizePathRef({ ...input, pathPolicy, principal: { userId: "u1" } });
    assert.deepEqual(result, {
      allowed: false,
      code,
      pathRef: input.pathRef,
      capability: input.capability,
    });
    assert.equal(Object.isFrozen(result), true);
  }
});

test("path authorization defaults to the built-in policy when callers omit it", () => {
  const result = authorizePathRef({
    pathRef: resolvePathRef({
      input: { view: "workspace", path: "report.txt", owner: "other" },
    }),
    principal: { userId: "u1", role: "regular_user" },
    capability: "file.read",
  });
  assert.equal(result.allowed, false);
  assert.equal(result.code, "workspace_owner_not_authorized");
});

test("path policy expands host access only for super administrators", () => {
  const pathPolicy = resolvePathPolicy({ platform: "linux" });
  const hostRef = resolvePathRef({
    input: "/data/report.txt",
    workspaceRoot: "/srv/workspaces/u1",
  });
  assert.throws(
    () =>
      authorizePathRef({
        pathRef: hostRef,
        principal: { role: "super_admin" },
        capability: "file.read",
        pathPolicy,
      }),
    /requires an absolute execution path/,
  );
  assert.equal(
    authorizePathRef({
      pathRef: hostRef,
      principal: { role: "regular_user" },
      capability: "file.read",
      pathPolicy,
      executionPath: "/data/report.txt",
    }).allowed,
    false,
  );
  assert.equal(
    authorizePathRef({
      pathRef: hostRef,
      principal: { role: "super_admin" },
      capability: "file.read",
      pathPolicy,
      executionPath: "/data/report.txt",
    }).allowed,
    true,
  );
  assert.equal(
    authorizePathRef({
      pathRef: resolvePathRef({ input: { view: "workspace", path: "../outside.txt" } }),
      principal: { userId: "admin", role: "super_admin" },
      capability: "file.read",
      pathPolicy,
      workspaceRoot: "/srv/workspaces/admin",
      executionPath: "/srv/workspaces/outside.txt",
    }).code,
    "workspace_path_out_of_scope",
  );
  assert.equal(
    authorizePathRef({
      pathRef: resolvePathRef({ input: "/proc/1/status" }),
      principal: { role: "super_admin" },
      capability: "file.read",
      pathPolicy,
      executionPath: "/proc/1/status",
    }).allowed,
    false,
  );
  const customPolicy = resolvePathPolicy({
    policyOverride: {
      roles: {
        superAdmin: {
          host: {
            access: "allow",
            allowedRoots: ["<host-filesystem>"],
            deniedRoots: ["/private"],
          },
        },
      },
    },
  });
  assert.equal(
    authorizePathRef({
      pathRef: resolvePathRef({ input: "/private/report.txt" }),
      principal: { role: "super_admin" },
      capability: "file.read",
      pathPolicy: customPolicy,
      executionPath: "/private/report.txt",
    }).code,
    "host_path_denied",
  );
  const otherWorkspaceRef = resolvePathRef({
    input: { view: "workspace", path: "report.txt", owner: "other" },
  });
  assert.equal(
    authorizePathRef({
      pathRef: otherWorkspaceRef,
      principal: { userId: "u1", role: "regular_user" },
      capability: "file.read",
      pathPolicy,
    }).allowed,
    false,
  );
  assert.equal(
    authorizePathRef({
      pathRef: otherWorkspaceRef,
      principal: { userId: "admin", role: "super_admin" },
      capability: "file.read",
      pathPolicy,
    }).allowed,
    true,
  );
});

test("mount path authorization is decided only by the configured mount table", () => {
  const pathPolicy = resolvePathPolicy({});
  const principal = { userId: "u1", role: "regular_user" };
  const mounts = [
    { source: "/srv/shared", target: "/shared-write", readOnly: false },
    { source: "/srv/assets", target: "/assets", readOnly: true },
  ];
  const authorize = (input, capability, executionPath) =>
    authorizePathRef({
      pathRef: resolvePathRef({ input: { view: "mount", ...input } }),
      principal,
      capability,
      pathPolicy,
      executionPath,
      mounts,
    });

  const allowed = authorize(
    { mount: "/shared-write", path: "out/result.txt" },
    "file.write",
    "/srv/shared/out/result.txt",
  );
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.policy, "mount_access");
  assert.deepEqual(allowed.pathRef, {
    view: "mount",
    mount: "/shared-write",
    path: "out/result.txt",
  });

  assert.equal(
    authorize({ mount: "/shared-write", path: "." }, "file.read", "/srv/shared").allowed,
    true,
  );
  assert.equal(
    authorize({ mount: "/unknown", path: "a.txt" }, "file.read", "/srv/unknown/a.txt").code,
    "mount_not_configured",
  );
  assert.equal(
    authorize({ mount: "/shared-write", path: "a.txt" }, "file.read", "/srv/other/a.txt").code,
    "mount_path_out_of_scope",
  );
  assert.equal(
    authorize({ mount: "/assets", path: "a.png" }, "file.write", "/srv/assets/a.png").code,
    "mount_read_only",
  );
  assert.equal(
    authorize({ mount: "/assets", path: "a.png" }, "file.patch", "/srv/assets/a.png").code,
    "mount_read_only",
  );
  assert.equal(
    authorize({ mount: "/assets", path: "a.png" }, "script.output", "/srv/assets/a.png").code,
    "mount_read_only",
  );
  assert.equal(
    authorize({ mount: "/assets", path: "a.png" }, "file.read", "/srv/assets/a.png").allowed,
    true,
  );
  assert.throws(
    () => authorize({ mount: "/shared-write", path: "a.txt" }, "file.read", "relative/a.txt"),
    /absolute execution path/,
  );
});

test(
  "mount source containment uses Windows path semantics on a Windows host",
  { skip: process.platform !== "win32" },
  () => {
    const authorize = (executionPath) =>
      authorizePathRef({
        pathRef: resolvePathRef({ input: { view: "mount", mount: "/win-data", path: "x.txt" } }),
        principal: { userId: "u1", role: "regular_user" },
        capability: "file.read",
        pathPolicy: resolvePathPolicy({}),
        executionPath,
        mounts: [{ source: "C:\\data", target: "/win-data", readOnly: false }],
      });
    assert.equal(authorize("c:/data/x.txt").allowed, true);
    assert.equal(authorize("C:\\other\\x.txt").code, "mount_path_out_of_scope");
  },
);

test("workspace authorization no longer admits paths outside the workspace root", () => {
  const result = authorizePathRef({
    pathRef: resolvePathRef({ input: { view: "workspace", path: "a.txt" } }),
    principal: { userId: "u1", role: "regular_user" },
    capability: "file.write",
    pathPolicy: resolvePathPolicy({}),
    executionPath: "/srv/shared/a.txt",
    workspaceRoot: "/workspace/u1",
    mounts: [{ source: "/srv/shared", target: "/shared-write", readOnly: false }],
  });
  assert.equal(result.code, "workspace_path_out_of_scope");
});
