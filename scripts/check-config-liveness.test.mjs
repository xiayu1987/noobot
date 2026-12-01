/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { parseSource } from "./quality/source-ast.mjs";
import {
  flattenMessages,
  matchesMessageReference,
  matchesThresholdReference,
  messageReferences,
  thresholdReferences,
} from "./quality/config-liveness.mjs";
import { auditConfigLiveness, CHECK } from "./check-config-liveness.mjs";

const thresholdImport =
  'import { TURN_THRESHOLDS as turns } from "@noobot/shared/turn-thresholds";';

test("threshold readers support import aliases, destructuring and computed members", () => {
  const references = thresholdReferences(
    parseSource(
      `${thresholdImport}
    const { first, second: renamed } = turns.agent;
    const fallback = turns.harness.modeThresholds[mode].analysisTurns;
    const literal = turns.agent["third"];
  `,
      "test.js",
    ),
  );
  for (const key of [
    "turn.agent.first",
    "turn.agent.second",
    "turn.agent.third",
    "turn.harness.modeThresholds.full.analysisTurns",
  ])
    assert.ok(
      references.some((reference) => matchesThresholdReference(key, reference)),
      key,
    );
  for (const key of ["turn.agent.unused", "turn.harness.modeThresholds.full.summaryTurns"])
    assert.ok(!references.some((reference) => matchesThresholdReference(key, reference)), key);
});

test("comments, defaults and string mentions cannot keep a threshold alive", () => {
  assert.deepEqual(
    thresholdReferences(
      parseSource(
        `${thresholdImport}
    // turns.agent.dead
    const text = "turns.agent.dead";
  `,
        "test.js",
      ),
    ),
    [],
  );
  assert.deepEqual(
    thresholdReferences(
      parseSource(
        'import { DEFAULT_TURN_THRESHOLDS } from "@noobot/shared/turn-thresholds"; const x = DEFAULT_TURN_THRESHOLDS.agent.dead;',
        "test.js",
      ),
    ),
    [],
  );
});

test("message references support templates, constants, concatenation and indexed dictionaries", () => {
  const references = messageReferences(
    parseSource(
      'const NS = "configFields"; const a = `${NS}.${field}`; const b = `runtimeParams.units.${unit}`; const c = "toolNames." + id; const d = dictionary.desktop[key];',
      "test.js",
    ),
  );
  for (const key of [
    "configFields.model",
    "runtimeParams.units.bytes",
    "toolNames.help",
    "desktop.trayQuit",
  ])
    assert.ok(
      references.some((reference) => matchesMessageReference(key, reference)),
      key,
    );
  assert.ok(!references.some((reference) => matchesMessageReference("chat.unused", reference)));
});

test("Vue template translations are scanned", () => {
  const references = messageReferences(
    parseSource(
      '<template><span>{{ translate("chat.used") }}</span></template><script setup>const x = 1;</script>',
      "test.vue",
    ),
  );
  assert.ok(references.some((reference) => matchesMessageReference("chat.used", reference)));
});

test("generic dotted templates never mark every message as used", () => {
  const references = messageReferences(
    parseSource('const x = `${first}.${second}`; // "chat.unused"', "test.js"),
  );
  assert.deepEqual(references, []);
});

test("template references use cooked escapes and never substitute raw invalid escapes", () => {
  const tree = parseSource(
    String.raw`const a = \`chat.\u0075sed\`; const b = tag\`chat.\unicode\`;`.replaceAll(
      "\\`",
      "`",
    ),
    "test.js",
  );
  const references = messageReferences(tree);
  assert.ok(references.some((reference) => matchesMessageReference("chat.used", reference)));
  assert.ok(!references.some((reference) => matchesMessageReference("chat.\\unicode", reference)));
});

test("dynamic key matching respects literal suffixes and punctuation", () => {
  assert.equal(matchesMessageReference("tools.help.name", ["tools.", null, ".name"]), true);
  assert.equal(matchesMessageReference("tools.help.description", ["tools.", null, ".name"]), false);
  assert.equal(matchesMessageReference("toolsXhelpXname", ["tools.", null, ".name"]), false);
});

test("fixed default readers are recognized only when explicitly requested", () => {
  const source =
    'import { DEFAULT_QUANTITY_THRESHOLDS as defaults } from "@noobot/shared/quantity-thresholds"; const x = defaults.eventProtocol.limit;';
  const tree = parseSource(source, "test.js");
  assert.deepEqual(thresholdReferences(tree), []);
  assert.deepEqual(thresholdReferences(tree, true), [["quantity", "eventProtocol", "limit"]]);
});

test("locale flattening retains leaves including invalid empty values", () => {
  assert.deepEqual(
    [...flattenMessages({ group: { used: "text", empty: "" } })],
    [
      ["group.used", "text"],
      ["group.empty", ""],
    ],
  );
});

test("repository has synchronized parameter labels and no untracked liveness debt", async () => {
  const audit = await auditConfigLiveness();
  assert.deepEqual(audit.invalidMessages, []);
  const measured = await CHECK.measure();
  for (const [rule, measurement] of Object.entries(measured))
    assert.ok(
      measurement.total <= CHECK.baseline[rule],
      `${rule}: ${JSON.stringify(measurement.samples)}`,
    );
});
