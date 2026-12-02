/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { QUALITY_STEPS } from "./quality-steps.mjs";
import { readRepositoryJson, repositoryPathExists } from "./repository-files.mjs";

const QUALITY_ENTRY = "check:quality";
const QUALITY_RUNNER = "node ./scripts/run-quality-checks.mjs";
const HOOK_ENTRIES = Object.freeze({
  "check-commit-identity.mjs": {
    hook: "hooks/pre-push",
    reason: "validates git identities and pushed revision ranges, not repository sources",
  },
  "check-commit-message.mjs": {
    hook: "hooks/commit-msg",
    reason: "validates a commit message file passed by git, not repository sources",
  },
});

async function rootScripts() {
  return (await readRepositoryJson("package.json")).scripts;
}

async function checkScriptFiles() {
  const entries = await readdir(new URL("..", import.meta.url));
  return entries.filter((name) => /^check-[\w-]+\.mjs$/.test(name) && !name.endsWith(".test.mjs"));
}

test("check:quality delegates to the quality runner", async () => {
  const scripts = await rootScripts();
  assert.equal(scripts[QUALITY_ENTRY], QUALITY_RUNNER);
});

test("quality runner skips only formatting when explicitly requested by CI", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "quality-runner-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const npmCli = join(directory, "npm.mjs");
  await writeFile(
    npmCli,
    "const step = process.argv[4]; process.stdout.write(step + '\\n'); if (step === process.env.FAIL_STEP) process.exitCode = 1;\n",
  );
  for (const skipFormat of [false, true]) {
    for (const failStep of ["", "lint"]) {
      const result = spawnSync(
        process.execPath,
        [
          fileURLToPath(new URL("../run-quality-checks.mjs", import.meta.url)),
          ...(skipFormat ? ["--skip-format"] : []),
        ],
        { encoding: "utf8", env: { ...process.env, npm_execpath: npmCli, FAIL_STEP: failStep } },
      );
      assert.ifError(result.error);
      assert.equal(result.status, failStep ? 1 : 0, result.stderr);
      const expected = QUALITY_STEPS.filter((step) => !skipFormat || step !== "format:check");
      const output = result.stdout.trim().split("\n");
      assert.deepEqual(
        output.filter((line) => !line.startsWith("[quality]")),
        expected,
      );
      if (failStep) {
        assert.match(result.stderr, new RegExp(`failed 1/${expected.length}`));
        assert.match(result.stderr, /failed step lint exit=1/);
      } else {
        assert.equal(output.at(-1), `[quality] passed ${expected.length}/${expected.length}`);
      }
    }
  }
});

test("GitHub quality workflow explicitly excludes formatting", async () => {
  const source = await readFile(
    new URL("../../.github/workflows/quality-checks.yml", import.meta.url),
    "utf8",
  );
  assert.match(source, /run: npm run check:quality -- --skip-format\s/);
});

test("every check script runs from check:quality exactly once", async () => {
  const scripts = await rootScripts();
  const steps = QUALITY_STEPS;
  assert.deepEqual(
    steps.filter((step, index) => steps.indexOf(step) !== index),
    [],
  );
  const reached = [];
  for (const step of steps) {
    assert.ok(scripts[step], `${QUALITY_ENTRY} references missing script ${step}`);
    const match = /^node \.\/scripts\/(check-[\w-]+\.mjs)$/.exec(scripts[step]);
    if (match) reached.push(match[1]);
  }
  const missing = [];
  for (const file of await checkScriptFiles()) {
    if (HOOK_ENTRIES[file]) {
      assert.equal(reached.includes(file), false, `${file} is a hook entry, not a quality step`);
      continue;
    }
    if (reached.filter((name) => name === file).length !== 1) missing.push(file);
  }
  assert.deepEqual(missing, []);
});

test("hook entry exemptions name an existing hook and a reason", async () => {
  const files = await checkScriptFiles();
  for (const [file, entry] of Object.entries(HOOK_ENTRIES)) {
    assert.ok(files.includes(file), `${file} no longer exists; drop its exemption`);
    assert.ok(entry.reason.trim());
    assert.equal(await repositoryPathExists(entry.hook), true, `${entry.hook} is missing`);
  }
});

test("test:all runs tests only and leaves repository checks to check:quality", async () => {
  const scripts = await rootScripts();
  assert.doesNotMatch(scripts["test:all"], /\bcheck:|scripts\/check-/);
});

test("MCP test service tests run only from test:all with its own installed dependencies", async () => {
  const scripts = await rootScripts();
  assert.match(scripts["test:all"], /npm --prefix scripts\/mcp-test-service test/);
  assert.match(scripts["test:quality-config"], /!\(mcp-test-service\)/);
  assert.match(scripts["install:all"], /npm run -s install:mcp-test-service/);
});

test("CI native runtime contracts use the initialized isolated test runner", async () => {
  for (const workflow of ["quality-checks.yml", "release-desktop-assets.yml"]) {
    const source = await readFile(
      new URL(`../../.github/workflows/${workflow}`, import.meta.url),
      "utf8",
    );
    const commands = source
      .split("\n")
      .filter((line) => line.includes("run:") && line.includes("native-script-platform.test.js"));
    assert.equal(commands.length, workflow === "quality-checks.yml" ? 1 : 2);
    for (const command of commands) {
      assert.equal(
        command.trim(),
        "run: node scripts/run-with-isolated-tmp.mjs node --test agent/__tests__/tools/native-script-platform.test.js",
      );
    }
  }
});
