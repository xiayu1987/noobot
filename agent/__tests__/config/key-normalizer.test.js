/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";

import { normalizeKnownConfigKeys } from "@noobot/agent-config-protocol";

test("normalizeKnownConfigKeys: 只转换协议路径下声明的 snake_case 键", () => {
  const input = {
    workspace_root: "/tmp/workspace",
    default_provider: "openai",
    runTimeoutMs: 120000,
    attachments: { max_file_count: 8 },
    nested: { max_file_count: 9, max_tool_loop_turns: 8 },
  };

  const out = normalizeKnownConfigKeys(input);
  assert.equal(out.workspaceRoot, "/tmp/workspace");
  assert.equal(out.defaultProvider, "openai");
  assert.equal(out.runTimeoutMs, 120000);
  assert.deepEqual(out.attachments, { maxFileCount: 8 });
  assert.deepEqual(out.nested, { max_file_count: 9, max_tool_loop_turns: 8 });
});

test("normalizeKnownConfigKeys: mcp_servers 子树内键名应保持原样", () => {
  const input = {
    mcp_servers: {
      my_server: {
        keep_snake_key: true,
      },
    },
  };

  const out = normalizeKnownConfigKeys(input);
  assert.ok(out.mcpServers?.my_server);
  assert.equal(out.mcpServers.my_server.keep_snake_key, true);
});

test("normalizeKnownConfigKeys: 挂载项仅在隔离沙箱路径转换，基础类型保持原值", () => {
  const input = {
    mounts: [{ source: "/a", target: "/b", read_only: true }, "plain"],
    value: 1,
  };
  const out = normalizeKnownConfigKeys(input);
  assert.deepEqual(out.mounts, [{ source: "/a", target: "/b", read_only: true }, "plain"]);
  const sandbox = normalizeKnownConfigKeys(input, ["security", "execution_isolation", "sandbox"]);
  assert.deepEqual(sandbox.mounts, [{ source: "/a", target: "/b", readOnly: true }, "plain"]);
  assert.equal(out.value, 1);
});

test("normalizeKnownConfigKeys: 旧 execute_script 沙箱键不映射到全局隔离协议", () => {
  const out = normalizeKnownConfigKeys({
    tools: {
      execute_script: {
        sandbox_mode: true,
        sandbox_provider: {
          default: "docker",
          docker: { docker_container_scope: "global" },
        },
      },
    },
  });
  assert.equal(out.security?.executionIsolation, undefined);
  assert.equal(out.tools.execute_script.sandbox_mode, true);
  assert.equal(out.tools.execute_script.sandbox_provider.default, "docker");
});

test("normalizeKnownConfigKeys: 全局隔离协议只规范化自己的配置树", () => {
  const out = normalizeKnownConfigKeys({
    security: {
      execution_isolation: {
        mode: "sandbox",
        sandbox: {
          provider: "docker",
          scope: "user",
          container_name: "noobot-test",
          mounts: [{ source: "/a", target: "/data", read_only: true }],
        },
      },
    },
  });
  assert.deepEqual(out.security.executionIsolation, {
    mode: "sandbox",
    sandbox: {
      provider: "docker",
      scope: "user",
      containerName: "noobot-test",
      mounts: [{ source: "/a", target: "/data", readOnly: true }],
    },
  });
});

test("normalizeKnownConfigKeys: 可信目录配置规范化为 camelCase", () => {
  const out = normalizeKnownConfigKeys({
    security: {
      trusted_directories: ["/srv/project"],
      path_policy: {
        roles: { super_admin: { host: { denied_roots: ["/private"] } } },
      },
    },
  });
  assert.deepEqual(out.security.trustedDirectories, ["/srv/project"]);
  assert.deepEqual(out.security.pathPolicy.roles.superAdmin.host.deniedRoots, ["/private"]);
});
