/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { WORKSPACE_LAYOUT } from "./layout.js";

export const WORKSPACE_OPERATION = Object.freeze({
  CREATE: "create",
  REPAIR: "repair",
  SYNC: "sync",
  RESET: "reset",
});

export const WORKSPACE_SECTION = Object.freeze({
  MEMORY: "memory",
  RUNTIME: "runtime",
  SERVICE: "service",
  SKILL: "skill",
  CONFIG: "config",
  USER_FILES: "user-files",
});

const WORKSPACE_SECTION_OWNER = Object.freeze({
  MEMORY_PROTOCOL: "memory-protocol",
  CONFIG_PROTOCOL: "agent-config-protocol",
  WORKSPACE_LAYOUT: "workspace-layout",
  ASSET_PACKAGE: "asset-package",
  USER: "user",
});

export const WORKSPACE_SECTIONS = Object.freeze({
  [WORKSPACE_SECTION.MEMORY]: Object.freeze({
    owner: WORKSPACE_SECTION_OWNER.MEMORY_PROTOCOL,
    paths: Object.freeze([WORKSPACE_LAYOUT.MEMORY_DIR]),
    backupOnReset: true,
    preserveOnReset: Object.freeze([]),
  }),
  [WORKSPACE_SECTION.RUNTIME]: Object.freeze({
    owner: WORKSPACE_SECTION_OWNER.WORKSPACE_LAYOUT,
    paths: Object.freeze([WORKSPACE_LAYOUT.RUNTIME_DIR]),
    backupOnReset: false,
    preserveOnReset: Object.freeze([
      WORKSPACE_LAYOUT.MEMORY_REPAIR_BACKUPS_DIR,
      WORKSPACE_LAYOUT.WORKSPACE_BACKUPS_DIR,
      WORKSPACE_LAYOUT.MIGRATION_QUARANTINE_DIR,
      WORKSPACE_LAYOUT.ASSET_STATE_FILE,
      WORKSPACE_LAYOUT.LAYOUT_STATE_FILE,
    ]),
  }),
  [WORKSPACE_SECTION.SERVICE]: Object.freeze({
    owner: WORKSPACE_SECTION_OWNER.ASSET_PACKAGE,
    paths: Object.freeze([WORKSPACE_LAYOUT.SERVICES_DIR]),
    backupOnReset: true,
    preserveOnReset: Object.freeze([]),
  }),
  [WORKSPACE_SECTION.SKILL]: Object.freeze({
    owner: WORKSPACE_SECTION_OWNER.ASSET_PACKAGE,
    paths: Object.freeze([WORKSPACE_LAYOUT.SKILLS_DIR]),
    backupOnReset: true,
    preserveOnReset: Object.freeze([]),
  }),
  [WORKSPACE_SECTION.CONFIG]: Object.freeze({
    owner: WORKSPACE_SECTION_OWNER.CONFIG_PROTOCOL,
    paths: Object.freeze([WORKSPACE_LAYOUT.CONFIG_FILE]),
    retiredPaths: Object.freeze([WORKSPACE_LAYOUT.RETIRED_CONFIG_EXAMPLE_FILE]),
    backupOnReset: true,
    preserveOnReset: Object.freeze([]),
  }),
  [WORKSPACE_SECTION.USER_FILES]: Object.freeze({
    owner: WORKSPACE_SECTION_OWNER.USER,
    paths: Object.freeze([]),
    backupOnReset: true,
    preserveOnReset: Object.freeze([]),
  }),
});

export const WORKSPACE_ASSET_SECTIONS = Object.freeze(
  Object.entries(WORKSPACE_SECTIONS)
    .filter(([, section]) => section.owner === WORKSPACE_SECTION_OWNER.ASSET_PACKAGE)
    .map(([name]) => name),
);

export const WORKSPACE_RESET_SECTIONS = Object.freeze(Object.keys(WORKSPACE_SECTIONS));
export const WORKSPACE_SYSTEM_SECTIONS = Object.freeze(
  WORKSPACE_RESET_SECTIONS.filter(
    (key) => WORKSPACE_SECTIONS[key].owner !== WORKSPACE_SECTION_OWNER.USER,
  ),
);
export const WORKSPACE_MANAGED_ROOTS = Object.freeze([
  ...new Set(Object.values(WORKSPACE_LAYOUT).map((entry) => entry.split("/")[0])),
]);

export const WORKSPACE_RESET_PRESELECTION = Object.freeze([
  WORKSPACE_SECTION.SERVICE,
  WORKSPACE_SECTION.CONFIG,
]);

export function workspaceResetResult(userId, { base, sections, report }) {
  const ok = !sections.includes(WORKSPACE_SECTION.USER_FILES) || report.userFiles.failed === 0;
  return { userId, root: base, sections, report, ok };
}

export function normalizeWorkspaceSections(input = []) {
  if (Array.isArray(input) && !input.length) return [...WORKSPACE_SYSTEM_SECTIONS];
  const normalized = Array.isArray(input)
    ? [
        ...new Set(
          Array.from(input, (item) => (typeof item === "string" ? item.trim().toLowerCase() : "")),
        ),
      ]
    : [""];
  const invalid = normalized.filter((item) => !WORKSPACE_RESET_SECTIONS.includes(item));
  if (invalid.length) {
    const error = new TypeError("Expected an array of registered workspace section names");
    error.code = "WORKSPACE_SECTIONS_INVALID";
    error.details = { invalid, allowed: WORKSPACE_RESET_SECTIONS };
    throw error;
  }
  return normalized;
}
