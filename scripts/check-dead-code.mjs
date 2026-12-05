/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { DEVELOPMENT_THRESHOLDS } from "./lib/development-thresholds.mjs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import {
  addHit,
  createExemptionUsage,
  defineCheck,
  emptyRuleMeasurements,
  EXEMPTION_KINDS,
  NO_EXEMPTIONS,
  runCheckWhenMain,
} from "./quality/check-protocol.mjs";
import { repositoryRoot } from "./quality/repository-files.mjs";
import { isProductionAuditPath } from "./quality/dead-code-config.mjs";
import { isFirstPartyProductionPath } from "./quality/source-inventory.mjs";

const require = createRequire(import.meta.url);
const knipCli = path.resolve(path.dirname(require.resolve("knip")), "../bin/knip.js");
const ISSUE_RULES = Object.freeze({
  files: "unusedFiles",
  exports: "unusedExports",
  nsExports: "unusedExports",
  dependencies: "unusedDependencies",
  devDependencies: "unusedDependencies",
});

function validateIssueGroup(file, type, issues) {
  if (!Array.isArray(issues)) {
    throw new TypeError(`Knip issue group must be an array: ${file}#${type}`);
  }
  for (const issue of issues) {
    if (!issue || typeof issue.name !== "string" || !issue.name.trim()) {
      throw new TypeError(`Knip issue must contain a name: ${file}#${type}`);
    }
  }
}

function validateReportRow(row) {
  if (!row || typeof row.file !== "string" || !row.file.trim()) {
    throw new TypeError("Knip issue row must contain a file path");
  }
  for (const type of Object.keys(ISSUE_RULES)) {
    if (!Object.hasOwn(row, type)) continue;
    validateIssueGroup(row.file, type, row[type]);
  }
}

function* deadCodeFindings(report) {
  if (!report || !Array.isArray(report.issues)) {
    throw new TypeError("Knip report must contain issues");
  }
  for (const row of report.issues) {
    validateReportRow(row);
    if (!isFirstPartyProductionPath(row.file)) continue;
    for (const [type, rule] of Object.entries(ISSUE_RULES)) {
      const issues = row[type] ?? [];
      yield* issues.map(({ name, line }) => ({ file: row.file, line, name, rule, type }));
    }
  }
}

function isExempt({ file, name, rule }, usage) {
  return usage.exempts(rule, EXEMPTION_KINDS.PROPERTY_NAME, `${file}#${name}`);
}

export function measureDeadCodeReport(report, usage = NO_EXEMPTIONS) {
  const measured = emptyRuleMeasurements(CHECK);
  for (const finding of deadCodeFindings(report)) {
    if (isExempt(finding, usage)) continue;
    const { file, line, name, rule, type } = finding;
    addHit(measured[rule], { file, line, message: `${type}: ${name}` });
  }
  return measured;
}

function findingKey({ file, name, rule }) {
  return JSON.stringify([rule, file, name]);
}

export function compareDeadCodeReports(allEntriesReport, productionReport) {
  const usage = createExemptionUsage(CHECK);
  const allEntries = [...deadCodeFindings(allEntriesReport)].filter(
    (finding) => !isExempt(finding, usage),
  );
  const knownFindings = new Set(allEntries.map(findingKey));
  const productionOnly = [...deadCodeFindings(productionReport)].filter(
    (finding) =>
      isProductionAuditPath(finding.file) &&
      !isExempt(finding, usage) &&
      !knownFindings.has(findingKey(finding)),
  );
  return { allEntries, productionOnly };
}

export function scanDeadCode(root, configPath, { production = false } = {}) {
  const args = [knipCli, "--directory", root, "--config", configPath];
  if (production) args.push("--production");
  const result = spawnSync(process.execPath, [...args, "--reporter", "json", "--no-progress"], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: DEVELOPMENT_THRESHOLDS.length.deadCodeOutputBytes,
  });
  if (result.error) throw result.error;
  if (result.status !== 0 && result.status !== 1) {
    throw new Error(`Knip failed (exit ${result.status}): ${result.stderr}\n${result.stdout}`);
  }
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(`Knip returned an invalid report: ${result.stderr}\n${result.stdout}`, {
      cause: error,
    });
  }
}

export const CHECK = defineCheck({
  id: "dead-code",
  description: "First-party production files, exports and dependencies remain reachable",
  rules: {
    unusedFiles: {
      description:
        "Source files unreachable from application, package, plugin, script and test entries",
      hint: "delete the unused file or declare its verified runtime entry",
    },
    unusedExports: {
      description: "Exports that no other reachable module imports",
      hint: "remove the unused export or converge its consumer; keep package exports as public entries",
    },
    unusedDependencies: {
      description: "Declared dependencies without a reachable consumer",
      hint: "remove the unused dependency or document a verified dynamic loader exemption",
    },
  },
  exemptions: [
    {
      id: "connector-dynamic-drivers",
      kind: EXEMPTION_KINDS.PROPERTY_NAME,
      rules: ["unusedDependencies"],
      reason:
        "Connector channels pass these package names to loadDriverModule, which imports a variable",
      match: ["connector-instances/package.json#mysql2", "connector-instances/package.json#pg"],
    },
  ],
  baseline: { unusedFiles: 0, unusedExports: 0, unusedDependencies: 0, exemptions: 2 },
  measure: async (usage) =>
    measureDeadCodeReport(scanDeadCode(repositoryRoot, "knip.config.mjs"), usage),
});

if (import.meta.main && process.argv[2] === "--report") {
  const config = "knip.config.mjs";
  const allEntries = scanDeadCode(repositoryRoot, config);
  const production = scanDeadCode(repositoryRoot, config, { production: true });
  process.stdout.write(
    `${JSON.stringify(compareDeadCodeReports(allEntries, production), null, 2)}\n`,
  );
} else {
  await runCheckWhenMain(CHECK, import.meta.url);
}
