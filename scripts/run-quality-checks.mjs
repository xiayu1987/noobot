#!/usr/bin/env node
/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { QUALITY_STEPS } from "./quality/quality-steps.mjs";
import { repositoryRoot } from "./quality/repository-files.mjs";

const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error("Run quality checks through npm run check:quality");

const { values } = parseArgs({ options: { "skip-format": { type: "boolean" } } });
const steps = QUALITY_STEPS.filter((step) => !values["skip-format"] || step !== "format:check");

function runStep(step) {
  const result = spawnSync(process.execPath, [npmCli, "run", "-s", step], {
    cwd: repositoryRoot,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

const failures = [];
for (const step of steps) {
  const exitCode = runStep(step);
  if (exitCode !== 0) failures.push({ step, exitCode });
}

if (failures.length === 0) {
  process.stdout.write(`[quality] passed ${steps.length}/${steps.length}\n`);
} else {
  process.stderr.write(`[quality] failed ${failures.length}/${steps.length}\n`);
  for (const { step, exitCode } of failures) {
    process.stderr.write(`[quality] failed step ${step} exit=${exitCode}\n`);
  }
  process.exitCode = 1;
}
