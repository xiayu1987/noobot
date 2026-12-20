/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { mergeDuplicationIgnoreGlobs } from "./duplication-config.mjs";

test("duplication ignore rules retain configured file types and source exclusions", () => {
  assert.deepEqual(
    mergeDuplicationIgnoreGlobs(
      ["**/*.md", "**/node_modules/**"],
      ["**/generated/**", "**/node_modules/**"],
    ),
    ["**/*.md", "**/node_modules/**", "**/generated/**"],
  );
});

test("duplication scans skip package and import declarations while retaining Kotlin implementation clones", async () => {
  const root = path.resolve(import.meta.dirname, "../..");
  const config = JSON.parse(await readFile(path.join(root, "jscpd-config.json"), "utf8"));
  const require = createRequire(import.meta.url);
  const cli = path.resolve(
    path.dirname(require.resolve("jscpd/package.json")),
    require("jscpd/package.json").bin.jscpd,
  );
  const temporary = await mkdtemp(path.join(os.tmpdir(), "noobot-duplication-config-"));
  try {
    const declarations = [
      "package dev.noobot.mobile",
      ...Array.from({ length: 24 }, (_, index) => `import androidx.compose.module${index}.Widget`),
      "import androidx.compose.runtime.getValue as getStateValue",
    ].join("\n");
    const source = path.join(temporary, "source");
    const output = path.join(temporary, "report");
    const configFile = path.join(temporary, "config.json");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(source);
    await writeFile(
      configFile,
      JSON.stringify({
        ...config,
        ignore: [],
        output,
        reporters: ["json"],
        silent: true,
        threshold: 100,
      }),
    );
    const scan = async () => {
      execFileSync(process.execPath, [cli, source, "--config", configFile], { stdio: "pipe" });
      return JSON.parse(await readFile(path.join(output, "jscpd-report.json"), "utf8"));
    };
    await writeFile(path.join(source, "First.kt"), `${declarations}\nclass First\n`);
    await writeFile(path.join(source, "Second.kt"), `${declarations}\nclass Second\n`);
    assert.equal((await scan()).statistics.total.clones, 0);
    const implementation = Array.from(
      { length: 24 },
      (_, index) => `    println("operation ${index}")`,
    ).join("\n");
    await writeFile(
      path.join(source, "First.kt"),
      `${declarations}\nfun first() {\n${implementation}\n}\n`,
    );
    await writeFile(
      path.join(source, "Second.kt"),
      `${declarations}\nfun second() {\n${implementation}\n}\n`,
    );
    const report = await scan();
    assert.ok(report.statistics.total.clones > 0);
    assert.ok(
      report.duplicates.every(
        ({ firstFile, secondFile }) => firstFile.start > 26 && secondFile.start > 26,
      ),
    );
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});
