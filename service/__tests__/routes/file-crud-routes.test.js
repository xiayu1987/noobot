/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { listenHttpTestServer } from "@noobot/shared/testing/http-test-server";
import os from "node:os";
import path from "node:path";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { registerFileCrudRoutes } from "../../routes/file-crud-routes.js";
import { buildWorkspaceTree } from "../../services/workspace-tree-service.js";

async function withTestServer(app, run) {
  const server = await listenHttpTestServer(createServer(app));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await run(baseUrl);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

test("workspace downloads preserve file bytes for absolute and relative paths within the user root", async () => {
  const app = express();
  const root = await mkdtemp(path.join(os.tmpdir(), "noobot-message-download-"));
  const workspace = path.join(root, "alice");
  const relativePath = "runtime/tool-test/中文 fixture.txt";
  const absolutePath = path.join(workspace, relativePath);
  const content = Buffer.from("中文工具测试 ✓\n".repeat(12000));
  await mkdir(path.dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, content);
  await writeFile(path.join(root, "outside.txt"), "outside");
  registerFileCrudRoutes(app, {
    routePrefix: "/internal/workspace/:userId",
    resolveRootPath: () => workspace,
    buildDirectoryArchiveFile: async () => {
      throw new Error("not a directory download");
    },
    translateText: (key) => key,
  });
  try {
    await withTestServer(app, async (baseUrl) => {
      for (const requestedPath of [absolutePath, relativePath]) {
        const response = await fetch(
          `${baseUrl}/internal/workspace/alice/download?path=${encodeURIComponent(requestedPath)}`,
        );
        assert.equal(response.status, 200);
        assert.match(response.headers.get("content-disposition"), /^attachment;/);
        assert.deepEqual(Buffer.from(await response.arrayBuffer()), content);
      }
      for (const requestedPath of [
        path.join(root, "outside.txt"),
        "../outside.txt",
        "missing.txt",
      ]) {
        const response = await fetch(
          `${baseUrl}/internal/workspace/alice/download?path=${encodeURIComponent(requestedPath)}`,
        );
        assert.equal(response.ok, false);
        assert.equal((await response.json()).ok, false);
        assert.equal(response.headers.has("content-disposition"), false);
      }
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("file-crud-routes: 缺少 path 时返回 400 + 标准错误体", async () => {
  const app = express();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "noobot-file-crud-test-"));
  registerFileCrudRoutes(app, {
    routePrefix: "/internal/admin/workspace-all",
    resolveRootPath: () => tempRoot,
    buildWorkspaceTree: async () => ({ name: "root", children: [] }),
    translateText: (key) => (key === "common.pathRequired" ? "path-required" : key),
  });

  try {
    await withTestServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/internal/admin/workspace-all/file`);
      const payload = await response.json();
      assert.equal(response.status, 400);
      assert.equal(payload.ok, false);
      assert.equal(payload.error, "path-required");
    });
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("file-crud-routes: 支持基于 req 的根目录解析与自定义 tree 响应", async () => {
  const app = express();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "noobot-file-crud-user-test-"));
  registerFileCrudRoutes(app, {
    routePrefix: "/internal/workspace/:userId",
    resolveRootPath: async (req) => path.join(tempRoot, String(req?.params?.userId || "").trim()),
    buildWorkspaceTree: async () => ({ name: "user-root", children: [] }),
    translateText: (key) => key,
    responseBuilders: {
      tree: ({ req, root, tree }) => ({
        ok: true,
        userId: String(req?.params?.userId || "").trim(),
        root,
        tree,
      }),
    },
  });

  try {
    await withTestServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/internal/workspace/alice/tree`);
      const payload = await response.json();
      assert.equal(response.status, 200);
      assert.equal(payload.ok, true);
      assert.equal(payload.userId, "alice");
      assert.equal(typeof payload.root, "string");
      assert.equal(payload.tree?.name, "user-root");
      assert.equal(payload.root.endsWith(path.join("alice")), true);
    });
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("file writes pass the resolved target and content to authorization before persisting", async (t) => {
  const app = express();
  app.use(express.json());
  const root = await mkdtemp(path.join(os.tmpdir(), "noobot-file-crud-authorize-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const filePath = path.join(root, "document.txt");
  await writeFile(filePath, "original");
  const decisions = [];
  registerFileCrudRoutes(app, {
    routePrefix: "/workspace",
    resolveRootPath: () => root,
    translateText: (key) => key,
    async authorizeWrite(input) {
      decisions.push(input);
      if (input.content === "denied") {
        throw Object.assign(new Error("write denied"), { statusCode: 403 });
      }
    },
  });

  await withTestServer(app, async (baseUrl) => {
    const save = (content) =>
      fetch(`${baseUrl}/workspace/file`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: "document.txt", content }),
      });
    const denied = await save("denied");
    assert.equal(denied.status, 403);
    assert.deepEqual(decisions, [{ filePath, content: "denied" }]);
    assert.equal(await readFile(filePath, "utf8"), "original");
    const allowed = await save("allowed");
    assert.equal(allowed.status, 200);
    assert.deepEqual(decisions[1], { filePath, content: "allowed" });
    assert.equal(await readFile(filePath, "utf8"), "allowed");
  });
});

test("file-crud-routes: 默认拒绝读取 root 外绝对路径", async () => {
  const app = express();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "noobot-file-crud-root-"));
  const outsideRoot = await mkdtemp(path.join(os.tmpdir(), "noobot-file-crud-outside-"));
  const outsideFile = path.join(outsideRoot, "outside.txt");
  await writeFile(outsideFile, "outside", "utf8");
  registerFileCrudRoutes(app, {
    routePrefix: "/internal/admin/workspace-all",
    resolveRootPath: () => tempRoot,
    buildWorkspaceTree: async () => ({ name: "root", children: [] }),
    translateText: (key) => key,
  });

  try {
    await withTestServer(app, async (baseUrl) => {
      const response = await fetch(
        `${baseUrl}/internal/admin/workspace-all/file?path=${encodeURIComponent(outsideFile)}`,
      );
      const payload = await response.json();
      assert.equal(response.status, 400);
      assert.equal(payload.ok, false);
    });
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
    await rm(outsideRoot, { recursive: true, force: true });
  }
});

test("file-crud-routes: allowAbsolutePath=true 时允许读取和写入 root 外绝对路径", async () => {
  const app = express();
  app.use(express.json());
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "noobot-file-crud-root-"));
  const outsideRoot = await mkdtemp(path.join(os.tmpdir(), "noobot-file-crud-outside-"));
  const outsideFile = path.join(outsideRoot, "nested", "outside.txt");
  await mkdir(path.dirname(outsideFile), { recursive: true });
  await writeFile(outsideFile, "outside", "utf8");
  registerFileCrudRoutes(app, {
    routePrefix: "/internal/admin/workspace-all",
    resolveRootPath: () => tempRoot,
    buildWorkspaceTree: async () => ({ name: "root", children: [] }),
    translateText: (key) => key,
    allowAbsolutePath: true,
  });

  try {
    await withTestServer(app, async (baseUrl) => {
      const readResponse = await fetch(
        `${baseUrl}/internal/admin/workspace-all/file?path=${encodeURIComponent(outsideFile)}`,
      );
      const readPayload = await readResponse.json();
      assert.equal(readResponse.status, 200);
      assert.equal(readPayload.ok, true);
      assert.equal(readPayload.content, "outside");

      const writeResponse = await fetch(`${baseUrl}/internal/admin/workspace-all/file`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: outsideFile, content: "updated" }),
      });
      const writePayload = await writeResponse.json();
      assert.equal(writeResponse.status, 200);
      assert.equal(writePayload.ok, true);

      const rereadResponse = await fetch(
        `${baseUrl}/internal/admin/workspace-all/file?path=${encodeURIComponent(outsideFile)}`,
      );
      const rereadPayload = await rereadResponse.json();
      assert.equal(rereadPayload.content, "updated");
    });
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
    await rm(outsideRoot, { recursive: true, force: true });
  }
});

test("file-crud-routes: 拒绝写入非法 JSON 配置且保留原文件", async () => {
  const app = express();
  app.use(express.json());
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "noobot-file-crud-json-guard-"));
  const configPath = path.join(tempRoot, "admin", "config.json");
  await mkdir(path.dirname(configPath), { recursive: true });
  await writeFile(configPath, '{"valid":true}\n', "utf8");
  registerFileCrudRoutes(app, {
    routePrefix: "/internal/workspace/:userId",
    resolveRootPath: (req) => path.join(tempRoot, String(req?.params?.userId || "").trim()),
    buildWorkspaceTree: async () => ({ name: "root", children: [] }),
    translateText: (key) => key,
  });

  try {
    await withTestServer(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/internal/workspace/admin/file`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          path: "config.json",
          content: '{"first":1}{"second":2}',
        }),
      });
      const payload = await response.json();
      assert.equal(response.status, 400);
      assert.equal(payload.ok, false);
      assert.equal(payload.errorCode, "INVALID_JSON_DOCUMENT");
      assert.equal(await readFile(configPath, "utf8"), '{"valid":true}\n');
    });
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("file-crud-routes: preserves Unicode control characters through save and preview", async () => {
  const app = express();
  app.use(express.json());
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "noobot-file-crud-text-guard-"));
  const targetPath = path.join(tempRoot, "guarded.txt");
  await writeFile(targetPath, "before\n", "utf8");
  registerFileCrudRoutes(app, {
    routePrefix: "/internal/workspace/:userId",
    resolveRootPath: () => tempRoot,
    buildWorkspaceTree: async () => ({ name: "root", children: [] }),
    translateText: (key) => key,
  });

  try {
    await withTestServer(app, async (baseUrl) => {
      for (const content of ["after\u0000binary", "after\u0007control"]) {
        const response = await fetch(`${baseUrl}/internal/workspace/admin/file`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ path: "guarded.txt", content }),
        });
        const payload = await response.json();
        assert.equal(response.status, 200);
        assert.equal(payload.ok, true);
        assert.equal(await readFile(targetPath, "utf8"), content);
        const preview = await fetch(`${baseUrl}/internal/workspace/admin/file?path=guarded.txt`);
        const decoded = await preview.json();
        assert.equal(decoded.isText, true);
        assert.equal(decoded.content, content);
      }
    });
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("file-crud-routes: mutation file endpoint returns the persisted after snapshot", async () => {
  const app = express();
  app.use(express.json());
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "noobot-file-crud-mutation-file-"));
  registerFileCrudRoutes(app, {
    routePrefix: "/internal/workspace/:userId",
    resolveRootPath: () => tempRoot,
    buildWorkspaceTree: async () => ({ name: "root", children: [] }),
    translateText: (key) => key,
    trackMutations: true,
    readMutations: true,
    resolveMutationRoot: (req) => path.join(tempRoot, "runtime", "session", req.query.sessionId),
  });
  try {
    await withTestServer(app, async (baseUrl) => {
      const writeResponse = await fetch(`${baseUrl}/internal/workspace/admin/file?sessionId=s1`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: "history.txt", content: "historical-after\n" }),
      });
      const writePayload = await writeResponse.json();
      assert.equal(writeResponse.status, 200);
      const mutationId = writePayload.mutations[0].id;
      await writeFile(path.join(tempRoot, "history.txt"), "later-version\n", "utf8");

      const fileResponse = await fetch(
        `${baseUrl}/internal/workspace/admin/file-mutations/${encodeURIComponent(mutationId)}/file?sessionId=s1`,
      );
      const filePayload = await fileResponse.json();
      assert.equal(fileResponse.status, 200);
      assert.equal(filePayload.content, "historical-after\n");
      assert.equal(filePayload.mutationId, mutationId);
    });
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("file-crud-routes: mutation download endpoint serves the bound snapshot bytes", async () => {
  const app = express();
  app.use(express.json());
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "noobot-file-crud-mutation-download-"));
  registerFileCrudRoutes(app, {
    routePrefix: "/internal/workspace/:userId",
    resolveRootPath: () => tempRoot,
    buildWorkspaceTree: async () => ({ name: "root", children: [] }),
    translateText: (key) => key,
    trackMutations: true,
    readMutations: true,
    resolveMutationRoot: (req) => path.join(tempRoot, "runtime", "session", req.query.sessionId),
  });
  try {
    await withTestServer(app, async (baseUrl) => {
      const content = "中文 snapshot\n";
      const writeResponse = await fetch(`${baseUrl}/internal/workspace/admin/file?sessionId=s1`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ path: "docs/报告.md", content }),
      });
      const writePayload = await writeResponse.json();
      assert.equal(writeResponse.status, 200);
      const [mutation] = writePayload.mutations;
      await writeFile(path.join(tempRoot, "docs", "报告.md"), "later-version\n", "utf8");
      const downloadUrl = (id, query) =>
        `${baseUrl}/internal/workspace/admin/file-mutations/${encodeURIComponent(id)}/download?sessionId=s1&${query}`;
      const validQuery = `revision=1&afterSha256=${mutation.after.sha256}`;

      const response = await fetch(downloadUrl(mutation.id, validQuery));
      assert.equal(response.status, 200);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), Buffer.from(content, "utf8"));
      assert.match(response.headers.get("content-type"), /^text\/markdown/);
      assert.equal(
        response.headers.get("content-disposition"),
        `attachment; filename="__.md"; filename*=UTF-8''${encodeURIComponent("报告.md")}`,
      );

      const expectError = async (url, status, errorCode) => {
        const errorResponse = await fetch(url);
        const payload = await errorResponse.json();
        assert.equal(errorResponse.status, status, url);
        assert.equal(payload.errorCode, errorCode, url);
      };
      await expectError(
        downloadUrl("22222222-2222-4222-8222-222222222222", validQuery),
        404,
        "file_mutation_not_found",
      );
      await expectError(
        downloadUrl("not-a-mutation-id", validQuery),
        400,
        "file_mutation_invalid_id",
      );
      await expectError(
        downloadUrl(mutation.id, `revision=1.0&afterSha256=${mutation.after.sha256}`),
        400,
        "file_mutation_invalid_download_request",
      );
      await expectError(
        downloadUrl(mutation.id, "revision=1"),
        400,
        "file_mutation_invalid_download_request",
      );
      await expectError(
        downloadUrl(mutation.id, `revision=2&afterSha256=${mutation.after.sha256}`),
        409,
        "snapshot_overwritten",
      );
      await expectError(
        downloadUrl(mutation.id, `revision=1&afterSha256=${"0".repeat(64)}`),
        409,
        "snapshot_overwritten",
      );
    });
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("file-crud-routes: mutation read routes are absent when not enabled", async () => {
  const app = express();
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "noobot-file-crud-no-mutation-read-"));
  registerFileCrudRoutes(app, {
    routePrefix: "/internal/admin/workspace-all",
    resolveRootPath: () => tempRoot,
    buildWorkspaceTree: async () => ({ name: "root", children: [] }),
    translateText: (key) => key,
  });
  try {
    await withTestServer(app, async (baseUrl) => {
      const response = await fetch(
        `${baseUrl}/internal/admin/workspace-all/file-mutations/11111111-1111-4111-8111-111111111111/file`,
      );
      assert.equal(response.status, 404);
      const downloadResponse = await fetch(
        `${baseUrl}/internal/admin/workspace-all/file-mutations/11111111-1111-4111-8111-111111111111/download?revision=1&afterSha256=${"0".repeat(64)}`,
      );
      assert.equal(downloadResponse.status, 404);
    });
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test("workspace tree excludes workspace mutation control directories", async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), "noobot-workspace-tree-control-"));
  try {
    await mkdir(path.join(tempRoot, "admin.mutation-lock", "nested"), { recursive: true });
    await mkdir(path.join(tempRoot, "admin"), { recursive: true });
    assert.deepEqual(await buildWorkspaceTree(tempRoot), [
      {
        label: "admin",
        path: "admin",
        type: "dir",
      },
    ]);
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});
