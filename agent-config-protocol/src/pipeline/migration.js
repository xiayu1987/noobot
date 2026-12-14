/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { isPlainObject } from "../utils.js";
import { isFunction, text } from "@noobot/shared/value";

const RETIRED_CONFIG_PATHS = Object.freeze(
  [
    ["configParams"],
    ["streaming"],
    ["attachments", "attachment_models"],
    ["attachments", "limits"],
    ["attachments", "storage"],
    ["session", "use_last_running_task_range"],
    ["session", "use_last_completed_task_range"],
    ["session", "executionBundleTimeoutMs"],
    ["tools", "set_skill_task"],
    ["tools", "web_to_data"],
    ["tools", "doc_to_data"],
    ["tools", "media_to_data"],
    ["tools", "process_content_task"],
    ["tools", "execute_script", "sandbox_mode"],
    ["tools", "execute_script", "sandbox_provider"],
  ].map((segments) => Object.freeze(segments)),
);

function deletePath(root, segments) {
  let node = root;
  const parents = [];
  for (let index = 0; index < segments.length - 1; index += 1) {
    if (!isPlainObject(node)) return;
    parents.push({ node, key: segments[index] });
    node = node[segments[index]];
    if (!isPlainObject(node)) return;
  }
  const leafKey = segments[segments.length - 1];
  if (!Object.prototype.hasOwnProperty.call(node, leafKey)) return;
  delete node[leafKey];
  for (let index = parents.length - 1; index >= 0; index -= 1) {
    const parent = parents[index];
    const child = parent.node[parent.key];
    if (!isPlainObject(child) || Object.keys(child).length > 0) break;
    delete parent.node[parent.key];
  }
}

const RETIRED_GENERATOR = "multimodal_generate";
const GENERATORS = Object.freeze(["multimodal_gen_img", "multimodal_gen_vid"]);

function migrateGenerationTools(tools) {
  if (isPlainObject(tools?.bindings) && Object.hasOwn(tools.bindings, RETIRED_GENERATOR)) {
    throw new TypeError(
      `Replace tools.bindings.${RETIRED_GENERATOR} with distinct bindings for ${GENERATORS.join(" and ")}`,
    );
  }
  if (!isPlainObject(tools) || !Object.hasOwn(tools, RETIRED_GENERATOR)) return;
  const enabled = tools[RETIRED_GENERATOR]?.enabled;
  if (typeof enabled !== "boolean")
    throw new TypeError(`tools.${RETIRED_GENERATOR}.enabled must be boolean`);
  for (const name of GENERATORS) {
    if (!Object.hasOwn(tools, name)) tools[name] = { enabled };
  }
  delete tools[RETIRED_GENERATOR];
}

function expandGenerationNames(names) {
  const expanded = new Set();
  for (const name of names) {
    if (name !== RETIRED_GENERATOR) {
      expanded.add(name);
      continue;
    }
    for (const generator of GENERATORS) expanded.add(generator);
  }
  return [...expanded];
}

function migrateScenarioTools(scenarios) {
  if (!isPlainObject(scenarios?.definitions)) return;
  for (const scenario of Object.values(scenarios.definitions)) {
    const names = scenario?.tools;
    if (!Array.isArray(names) || !names.includes(RETIRED_GENERATOR)) continue;
    scenario.tools = expandGenerationNames(names);
  }
}

export function migrateConfigFileToCurrentProtocol(config = {}) {
  if (!isPlainObject(config)) return config;
  const migrated = structuredClone(config);
  migrateGenerationTools(migrated.tools);
  migrateScenarioTools(migrated.scenarios);
  for (const segments of RETIRED_CONFIG_PATHS) deletePath(migrated, segments);
  return migrated;
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

export function normalizeConfigMigrations(migrations) {
  if (!Array.isArray(migrations)) throw new TypeError("config migrations must be an array");
  return migrations.map((entry, index) => {
    const name = text(entry?.name);
    if (!name || !isFunction(entry?.migrate)) {
      throw new TypeError(`config migration at index ${index} requires { name, migrate }`);
    }
    return Object.freeze({ name, migrate: entry.migrate });
  });
}

export async function applyConfigMigrations({ config = {}, migrations, context = {} } = {}) {
  let nextConfig = clone(config) || {};
  const appliedMigrations = [];
  for (const migration of normalizeConfigMigrations(migrations)) {
    const output = await migration.migrate({ config: nextConfig, context });
    if (output !== undefined) nextConfig = output;
    appliedMigrations.push(migration.name);
  }
  return { config: nextConfig, appliedMigrations };
}
