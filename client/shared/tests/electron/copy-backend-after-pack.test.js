/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import { clientFilePath as path } from "../../path-resolver.js";
import test from "node:test";
import { loadPluginManifest } from "@noobot/plugin-protocol/manifest-node";
import { DESKTOP_BACKEND_PLUGIN_WORKSPACES } from "../../scripts/backend-runtime-workspaces.js";
import copyBackendAfterPack from "../../scripts/copy-backend-after-pack.js";

const runtimeWorkspacePackages = Object.freeze([
  ["agent", "noobot-agent"],
  ["agent-config-protocol", "@noobot/agent-config-protocol"],
  ["platform-compatibility", "@noobot/platform-compatibility"],
  ["execution-isolation-protocol", "@noobot/execution-isolation-protocol"],
  ["security-assessment-protocol", "@noobot/security-assessment-protocol"],
  ["plugin-runtime", "@noobot/plugin-runtime"],
  ["event-protocol", "@noobot/event-protocol"],
  ["authoritative-state", "@noobot/authoritative-state"],
  ["sanitize", "@noobot/sanitize"],
]);

async function writeRuntimeFile(rootDir, relativePath, content = "test") {
  const filePath = path.join(rootDir, relativePath);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, content);
}

async function createFixture() {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), "noobot-copy-backend-after-pack-"));
  const projectDir = path.join(rootDir, "client", "windows");
  const backendSource = path.join(projectDir, "build", "backend-runtime", "backend");
  const appOutDir = path.join(projectDir, "dist", "win-unpacked");
  const frontendSource = path.join(rootDir, "client", "noobot-chat", "dist");

  await writeRuntimeFile(
    backendSource,
    "package.json",
    JSON.stringify({
      workspaces: runtimeWorkspacePackages.map(([workspacePath]) => workspacePath),
    }),
  );
  for (const [workspacePath, packageName] of runtimeWorkspacePackages) {
    await writeRuntimeFile(
      backendSource,
      path.join(workspacePath, "package.json"),
      JSON.stringify({ name: packageName }),
    );
    await writeRuntimeFile(
      backendSource,
      path.join("node_modules", ...packageName.split("/"), "package.json"),
      "{}",
    );
  }
  await writeRuntimeFile(backendSource, "service/app.js");
  await writeRuntimeFile(backendSource, "service/runtime-params-migration.js");
  await writeRuntimeFile(
    backendSource,
    "node_modules/noobot-agent/src/prompts/base.md",
    "base prompt",
  );
  await writeRuntimeFile(
    backendSource,
    "node_modules/noobot-agent/src/prompts/base.zh-CN.md",
    "zh prompt",
  );
  await writeRuntimeFile(
    backendSource,
    "node_modules/noobot-agent/src/prompts/base.en-US.md",
    "en prompt",
  );
  await writeRuntimeFile(backendSource, "node_modules/express/package.json", "{}");
  for (const plugin of DESKTOP_BACKEND_PLUGIN_WORKSPACES) {
    const from = path.resolve(import.meta.dirname, "../../../..", plugin);
    const to = path.join(backendSource, plugin);
    await mkdir(to, { recursive: true });
    await cp(path.join(from, "manifest.json"), path.join(to, "manifest.json"));
    await cp(path.join(from, "manifest"), path.join(to, "manifest"), { recursive: true });
    const { entries } = await loadPluginManifest(to);
    for (const entry of [entries.agent, entries.service]) {
      await writeRuntimeFile(to, entry, "export function activate() {}\n");
    }
  }
  await writeRuntimeFile(backendSource, "service/config/global.config.example.json", "{}");
  await writeRuntimeFile(backendSource, "user-template/default-user/services/handler.js", "");
  await writeRuntimeFile(backendSource, "user-template/default-user/skills/demo/SKILL.md", "");
  await writeRuntimeFile(frontendSource, "index.html", "<html></html>");

  const context = {
    appOutDir,
    electronPlatformName: "win32",
    packager: {
      projectDir,
    },
  };

  return { rootDir, context, backendSource, appOutDir };
}

test("copyBackendAfterPack copies backend plugins into packaged resources", async () => {
  const fixture = await createFixture();
  try {
    await copyBackendAfterPack(fixture.context);

    const backendDestination = path.join(fixture.appOutDir, "resources", "backend");
    for (const plugin of DESKTOP_BACKEND_PLUGIN_WORKSPACES) {
      assert.deepEqual(
        await loadPluginManifest(path.join(backendDestination, plugin)),
        await loadPluginManifest(path.join(fixture.backendSource, plugin)),
      );
    }
  } finally {
    await rm(fixture.rootDir, { recursive: true, force: true });
  }
});

test("copyBackendAfterPack rejects a prepared plugin with a missing fragment", async () => {
  const fixture = await createFixture();
  try {
    await rm(
      path.join(
        fixture.backendSource,
        "plugin/noobot-plugin-harness/manifest/runtime-params/quick-settings.json",
      ),
    );
    await assert.rejects(
      () => copyBackendAfterPack(fixture.context),
      /quick-settings\.json.*ENOENT/,
    );
  } finally {
    await rm(fixture.rootDir, { recursive: true, force: true });
  }
});

test("copyBackendAfterPack rejects a plugin with a missing service entry", async (t) => {
  const fixture = await createFixture();
  t.after(() => rm(fixture.rootDir, { recursive: true, force: true }));
  const plugin = path.join(fixture.backendSource, "plugin", "noobot-plugin-harness");
  const { entries } = await loadPluginManifest(plugin);
  await rm(path.join(plugin, entries.service));
  await assert.rejects(
    () => copyBackendAfterPack(fixture.context),
    /invalid plugin module: .*service\.js.*ENOENT/,
  );
});

test("copyBackendAfterPack rejects duplicate identities in the packaged plugin catalog", async (t) => {
  const fixture = await createFixture();
  t.after(() => rm(fixture.rootDir, { recursive: true, force: true }));
  const pluginRoot = path.join(fixture.backendSource, "plugin");
  await cp(path.join(pluginRoot, "noobot-plugin-harness"), path.join(pluginRoot, "extra"), {
    recursive: true,
  });
  await assert.rejects(() => copyBackendAfterPack(fixture.context), /duplicate plugin id: harness/);
});

test("copyBackendAfterPack copies bundled agent system prompts into packaged resources", async () => {
  const fixture = await createFixture();
  try {
    await copyBackendAfterPack(fixture.context);

    const backendDestination = path.join(fixture.appOutDir, "resources", "backend");
    const systemPromptDir = path.join(
      backendDestination,
      "node_modules",
      "noobot-agent",
      "src",
      "prompts",
    );
    assert.equal(await readFile(path.join(systemPromptDir, "base.md"), "utf8"), "base prompt");
    assert.equal(await readFile(path.join(systemPromptDir, "base.zh-CN.md"), "utf8"), "zh prompt");
    assert.equal(await readFile(path.join(systemPromptDir, "base.en-US.md"), "utf8"), "en prompt");
  } finally {
    await rm(fixture.rootDir, { recursive: true, force: true });
  }
});

test("copyBackendAfterPack copies the sanitize workspace into packaged resources", async () => {
  const fixture = await createFixture();
  try {
    await copyBackendAfterPack(fixture.context);

    const backendDestination = path.join(fixture.appOutDir, "resources", "backend");
    assert.equal(
      await readFile(
        path.join(backendDestination, "node_modules", "@noobot", "sanitize", "package.json"),
        "utf8",
      ),
      "{}",
    );
  } finally {
    await rm(fixture.rootDir, { recursive: true, force: true });
  }
});

test("copyBackendAfterPack copies plugin-runtime into packaged resources", async () => {
  const fixture = await createFixture();
  try {
    await copyBackendAfterPack(fixture.context);

    const backendDestination = path.join(fixture.appOutDir, "resources", "backend");
    assert.equal(
      await readFile(
        path.join(backendDestination, "node_modules", "@noobot", "plugin-runtime", "package.json"),
        "utf8",
      ),
      "{}",
    );
  } finally {
    await rm(fixture.rootDir, { recursive: true, force: true });
  }
});

test("copyBackendAfterPack copies required backend protocol packages", async () => {
  const fixture = await createFixture();
  try {
    await copyBackendAfterPack(fixture.context);
    await copyBackendAfterPack({
      ...fixture.context,
      electronPlatformName: "darwin",
      packager: {
        ...fixture.context.packager,
        appInfo: { productFilename: "Noobot" },
      },
    });

    for (const backendDestination of [
      path.join(fixture.appOutDir, "resources", "backend"),
      path.join(fixture.appOutDir, "Noobot.app", "Contents", "Resources", "backend"),
    ]) {
      for (const packageName of [
        "event-protocol",
        "authoritative-state",
        "security-assessment-protocol",
      ]) {
        assert.equal(
          await readFile(
            path.join(backendDestination, "node_modules", "@noobot", packageName, "package.json"),
            "utf8",
          ),
          "{}",
        );
      }
    }
  } finally {
    await rm(fixture.rootDir, { recursive: true, force: true });
  }
});

test("copyBackendAfterPack fails when security assessment protocol is missing", async () => {
  const fixture = await createFixture();
  try {
    await rm(
      path.join(fixture.backendSource, "node_modules", "@noobot", "security-assessment-protocol"),
      { recursive: true, force: true },
    );

    await assert.rejects(() => copyBackendAfterPack(fixture.context), {
      message: `Missing required backend runtime workspace after prepare: ${path.join("node_modules", "@noobot", "security-assessment-protocol", "package.json")}`,
    });
  } finally {
    await rm(fixture.rootDir, { recursive: true, force: true });
  }
});

test("copyBackendAfterPack fails when the prepared runtime is missing plugin-runtime", async () => {
  const fixture = await createFixture();
  try {
    await rm(path.join(fixture.backendSource, "node_modules", "@noobot", "plugin-runtime"), {
      recursive: true,
      force: true,
    });

    await assert.rejects(() => copyBackendAfterPack(fixture.context), {
      message: `Missing required backend runtime workspace after prepare: ${path.join("node_modules", "@noobot", "plugin-runtime", "package.json")}`,
    });
  } finally {
    await rm(fixture.rootDir, { recursive: true, force: true });
  }
});

test("copyBackendAfterPack fails when the prepared runtime is missing sanitize", async () => {
  const fixture = await createFixture();
  try {
    await rm(path.join(fixture.backendSource, "node_modules", "@noobot", "sanitize"), {
      recursive: true,
      force: true,
    });

    await assert.rejects(() => copyBackendAfterPack(fixture.context), {
      message: `Missing required backend runtime workspace after prepare: ${path.join("node_modules", "@noobot", "sanitize", "package.json")}`,
    });
  } finally {
    await rm(fixture.rootDir, { recursive: true, force: true });
  }
});

test("copyBackendAfterPack fails when prepared backend runtime is missing locale system prompts", async () => {
  const fixture = await createFixture();
  try {
    await rm(
      path.join(
        fixture.backendSource,
        "node_modules",
        "noobot-agent",
        "src",
        "prompts",
        "base.en-US.md",
      ),
      { force: true },
    );

    await assert.rejects(
      () => copyBackendAfterPack(fixture.context),
      /^Error: Missing required backend runtime files after prepare: node_modules\/noobot-agent\/src\/prompts\/base\.en-US\.md$/,
    );
  } finally {
    await rm(fixture.rootDir, { recursive: true, force: true });
  }
});

test("copyBackendAfterPack copies bundled agent system prompts into macOS app resources", async () => {
  const fixture = await createFixture();
  try {
    const macContext = {
      ...fixture.context,
      electronPlatformName: "darwin",
      packager: {
        ...fixture.context.packager,
        appInfo: {
          productFilename: "Noobot",
        },
      },
    };
    await copyBackendAfterPack(macContext);

    const systemPromptDir = path.join(
      fixture.appOutDir,
      "Noobot.app",
      "Contents",
      "Resources",
      "backend",
      "node_modules",
      "noobot-agent",
      "src",
      "prompts",
    );
    assert.equal(await readFile(path.join(systemPromptDir, "base.zh-CN.md"), "utf8"), "zh prompt");
    assert.equal(await readFile(path.join(systemPromptDir, "base.en-US.md"), "utf8"), "en prompt");
  } finally {
    await rm(fixture.rootDir, { recursive: true, force: true });
  }
});

test("copyBackendAfterPack keeps legacy bundled agent system prompt required", async () => {
  const fixture = await createFixture();
  try {
    await rm(
      path.join(fixture.backendSource, "node_modules", "noobot-agent", "src", "prompts", "base.md"),
      { force: true },
    );

    await assert.rejects(
      () => copyBackendAfterPack(fixture.context),
      /^Error: Missing required backend runtime files after prepare: node_modules\/noobot-agent\/src\/prompts\/base\.md$/,
    );
  } finally {
    await rm(fixture.rootDir, { recursive: true, force: true });
  }
});

test("copyBackendAfterPack fails when prepared backend runtime is missing bundled agent system prompt directory", async () => {
  const fixture = await createFixture();
  try {
    await rm(path.join(fixture.backendSource, "node_modules", "noobot-agent", "src", "prompts"), {
      recursive: true,
      force: true,
    });

    await assert.rejects(
      () => copyBackendAfterPack(fixture.context),
      /^Error: Missing required backend runtime files after prepare: node_modules\/noobot-agent\/src\/prompts\/base\.md, node_modules\/noobot-agent\/src\/prompts\/base\.zh-CN\.md, node_modules\/noobot-agent\/src\/prompts\/base\.en-US\.md$/,
    );
  } finally {
    await rm(fixture.rootDir, { recursive: true, force: true });
  }
});

test("copyBackendAfterPack fails when prepared backend runtime is missing bundled agent Chinese system prompt", async () => {
  const fixture = await createFixture();
  try {
    await rm(
      path.join(
        fixture.backendSource,
        "node_modules",
        "noobot-agent",
        "src",
        "prompts",
        "base.zh-CN.md",
      ),
      { force: true },
    );

    await assert.rejects(
      () => copyBackendAfterPack(fixture.context),
      /^Error: Missing required backend runtime files after prepare: node_modules\/noobot-agent\/src\/prompts\/base\.zh-CN\.md$/,
    );
  } finally {
    await rm(fixture.rootDir, { recursive: true, force: true });
  }
});

test("copyBackendAfterPack preserves the legacy base prompt content", async () => {
  const fixture = await createFixture();
  try {
    await copyBackendAfterPack(fixture.context);

    const backendDestination = path.join(fixture.appOutDir, "resources", "backend");
    assert.equal(
      await readFile(
        path.join(backendDestination, "node_modules", "noobot-agent", "src", "prompts", "base.md"),
        "utf8",
      ),
      "base prompt",
    );
  } finally {
    await rm(fixture.rootDir, { recursive: true, force: true });
  }
});

test("copyBackendAfterPack fails when prepared backend runtime is missing a required plugin", async () => {
  const fixture = await createFixture();
  try {
    await rm(path.join(fixture.backendSource, "plugin", "noobot-plugin-harness"), {
      recursive: true,
      force: true,
    });

    await assert.rejects(
      () => copyBackendAfterPack(fixture.context),
      /^Error: Missing required desktop plugin manifest after prepare: plugin\/noobot-plugin-harness$/,
    );
  } finally {
    await rm(fixture.rootDir, { recursive: true, force: true });
  }
});

test("copyBackendAfterPack fails when prepared backend runtime is missing default user template", async () => {
  const fixture = await createFixture();
  try {
    await rm(path.join(fixture.backendSource, "user-template"), { recursive: true, force: true });

    await assert.rejects(
      () => copyBackendAfterPack(fixture.context),
      /^Error: Missing required backend runtime files after prepare: user-template\/default-user\/services, user-template\/default-user\/skills$/,
    );
  } finally {
    await rm(fixture.rootDir, { recursive: true, force: true });
  }
});
