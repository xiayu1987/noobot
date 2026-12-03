/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  localizeBuiltinScenarios,
  localizeScenarioProfile,
  mergeConfig,
  resolveBuiltinScenarios,
  RunConfigResolver,
  sanitizeUserConfig,
} from "../src/index.js";

const localizations = {
  "zh-CN": { name: "审阅", description: "审阅代码" },
  "en-US": { name: "Review", description: "Review code" },
};
const custom = {
  localizations,
  model: "",
  tools: ["read_file"],
  context: ["scenario"],
  services: [],
  mcpServers: [],
};
const translate = (key, locale) => `${locale}:${key}`;

test("builtin response includes both languages independently of request locale", () => {
  const scenarios = resolveBuiltinScenarios();
  const chinese = localizeBuiltinScenarios(scenarios, { locale: "zh-CN", translate });
  const english = localizeBuiltinScenarios(scenarios, { locale: "en-US", translate });
  for (const key of Object.keys(scenarios.definitions)) {
    assert.deepEqual(
      chinese.definitions[key].localizations,
      english.definitions[key].localizations,
    );
    assert.equal(Object.keys(chinese.definitions[key].localizations).length, 2);
  }
  assert.equal(scenarios.definitions.full.localizations, undefined);
});

test("custom bilingual metadata survives user projection, merge, response and runtime", () => {
  const config = { scenarios: { default: "review", definitions: { review: custom } } };
  assert.deepEqual(sanitizeUserConfig(config), config);
  const merged = mergeConfig({}, config);
  assert.equal(merged.scenarios.default, "review");
  assert.deepEqual(merged.scenarios.definitions.review.localizations, localizations);
  const response = localizeBuiltinScenarios(merged.scenarios, { locale: "en-US", translate });
  assert.equal(response.definitions.review.name, "Review");
  const run = new RunConfigResolver().resolveScenarioRunConfig({ locale: "zh-CN" }, config);
  assert.equal(run.scenario, "review");
  assert.deepEqual(run.scenarioProfile.tools, ["read_file"]);
  const profile = localizeScenarioProfile(run.scenarioProfile, { locale: "zh-CN", translate });
  assert.equal(profile.name, "审阅");
  assert.equal(profile.description, "审阅代码");
});

test("custom definitions replace by key while builtin capabilities and labels remain authoritative", () => {
  const globalScenarios = { definitions: { review: custom } };
  const overridden = { ...custom, tools: ["search"] };
  const resolved = resolveBuiltinScenarios(globalScenarios, {
    default: "review",
    definitions: {
      review: overridden,
      programming: { localizations, tools: ["*"], model: "coder" },
    },
  });
  assert.deepEqual(resolved.definitions.review.tools, ["search"]);
  assert.equal(resolved.definitions.programming.model, "coder");
  assert.notDeepEqual(resolved.definitions.programming.tools, ["*"]);
  const localized = localizeBuiltinScenarios(resolved, { locale: "en-US", translate });
  assert.equal(localized.definitions.programming.name, "en-US:scenarios.programming.name");
  assert.deepEqual(globalScenarios.definitions.review, custom);
});

test("incomplete custom translations are excluded and unknown defaults cannot become effective", () => {
  const resolved = resolveBuiltinScenarios(
    {},
    {
      default: "incomplete",
      definitions: { incomplete: { localizations: { "en-US": localizations["en-US"] } } },
    },
  );
  assert.equal(resolved.default, "full");
  assert.equal(resolved.definitions.incomplete, undefined);
});
