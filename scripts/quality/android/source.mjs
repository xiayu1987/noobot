/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { execFileSync } from "node:child_process";
import { DEVELOPMENT_THRESHOLDS } from "../../lib/development-thresholds.mjs";
import { countEffectiveCodeLines } from "../effective-line-count.mjs";
import { androidSources, checkAndroidContracts } from "./contracts.mjs";
import { findForbiddenComments } from "../source-comments.mjs";
import { licenseHeaderViolation } from "../../check-source-license-headers.mjs";
const sources = androidSources();
checkAndroidContracts(sources);
const errors = [];
const limit = DEVELOPMENT_THRESHOLDS.quantity.maxEffectiveLines;
for (const [file, source] of sources) {
  const violation = licenseHeaderViolation(source, file);
  if (violation) errors.push(file + ": " + violation);
  for (const comment of findForbiddenComments(source, file)) {
    errors.push(`${file}:${comment.loc.start.line}: source comment`);
  }
  if (!/\.(?:[cm]?js|ts)$/u.test(file)) continue;
  const lines = countEffectiveCodeLines(source);
  if (lines > limit) errors.push(`${file}: ${lines} effective lines exceed ${limit}`);
  if (/\.[cm]?js$/u.test(file))
    execFileSync(process.execPath, ["--check", file], { stdio: "inherit" });
}
if (errors.length) throw new Error(errors.join("\n"));
console.log(`Android: ${sources.size} source files checked`);
