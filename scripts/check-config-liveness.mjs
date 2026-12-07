#!/usr/bin/env node
/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import path from "node:path";
import { readPluginRuntimeParamCatalog } from "@noobot/plugin-runtime";
import { RUNTIME_PARAM_CATALOG } from "@noobot/shared/runtime-params";
import { messages } from "../i18n/src/client/messages.js";
import {
  addHit,
  defineCheck,
  emptyRuleMeasurements,
  runCheckWhenMain,
} from "./quality/check-protocol.mjs";
import { readRepositoryText, repositoryRoot } from "./quality/repository-files.mjs";
import { getFirstPartyCodeFiles } from "./quality/source-inventory.mjs";
import { parseSource } from "./quality/source-ast.mjs";
import {
  flattenMessages,
  matchesMessageReference,
  matchesThresholdReference,
  messageReferences,
  thresholdReferences,
} from "./quality/config-liveness.mjs";

const DECLARATIONS = /^shared\/(?:time|turn|quantity|length)-thresholds\.js$/;

function invalidLocaleMessages(locale, dictionary, keys) {
  const expected = new Set(
    RUNTIME_PARAM_CATALOG.flatMap((entry) => [entry.nameKey, entry.descriptionKey]),
  );
  const missing = keys
    .filter((key) => !dictionary.has(key))
    .map((key) => `${locale}: missing ${key}`);
  const labels = [...expected]
    .filter((key) => typeof dictionary.get(key) !== "string" || !dictionary.get(key).trim())
    .map((key) => `${locale}: missing parameter label ${key}`);
  const orphans = [...dictionary.keys()]
    .filter((key) => key.startsWith("runtimeParams.parameters.") && !expected.has(key))
    .map((key) => `${locale}: orphan parameter label ${key}`);
  return [...missing, ...labels, ...orphans];
}

export async function auditConfigLiveness() {
  const thresholdReads = [];
  const fixedThresholdReads = [];
  const messageReads = RUNTIME_PARAM_CATALOG.flatMap((entry) => [
    [entry.nameKey],
    [entry.descriptionKey],
  ]);
  for (const file of await getFirstPartyCodeFiles({ repositoryRoot, includeTests: false })) {
    if (file.startsWith("i18n/") || file.startsWith("scripts/") || DECLARATIONS.test(file))
      continue;
    const source = await readRepositoryText(file);
    if (!source.includes(".")) continue;
    const tree = parseSource(source, file);
    if (source.includes("-thresholds")) {
      thresholdReads.push(...thresholdReferences(tree));
      fixedThresholdReads.push(...thresholdReferences(tree, true));
    }
    messageReads.push(...messageReferences(tree));
  }
  const pluginCatalog = await readPluginRuntimeParamCatalog(path.join(repositoryRoot, "plugin"));
  const constrainedKeys = new Set(
    pluginCatalog.map(({ atLeastCore }) => atLeastCore).filter(Boolean),
  );
  const unusedRuntimeParams = RUNTIME_PARAM_CATALOG.filter(
    (entry) =>
      !constrainedKeys.has(entry.key) &&
      !(entry.editable ? thresholdReads : fixedThresholdReads).some((reference) =>
        matchesThresholdReference(entry.key, reference),
      ),
  )
    .map((entry) => entry.key)
    .sort();
  const locales = Object.fromEntries(
    Object.entries(messages).map(([locale, value]) => [locale, flattenMessages(value)]),
  );
  const keys = [...new Set(Object.values(locales).flatMap((locale) => [...locale.keys()]))].sort();
  const unusedClientMessages = keys.filter(
    (key) => !messageReads.some((reference) => matchesMessageReference(key, reference)),
  );
  const invalidMessages = Object.entries(locales).flatMap(([locale, dictionary]) =>
    invalidLocaleMessages(locale, dictionary, keys),
  );
  return { unusedRuntimeParams, unusedClientMessages, invalidMessages };
}

export const CHECK = defineCheck({
  id: "config-liveness",
  description:
    "Runtime parameters have production consumers and client translations remain referenced and synchronized",
  rules: {
    unusedRuntimeParams: {
      description: "a runtime parameter has no production reader",
      hint: "remove the parameter with a versioned document migration, or restore its production reader",
    },
    unusedClientMessages: {
      description: "a client translation has no static or patterned reference",
      hint: "remove the unused translation from both locales or add its production reference",
    },
    invalidMessages: {
      description: "client locales or runtime parameter labels are inconsistent",
      hint: "keep both locales and the runtime parameter catalog synchronized",
    },
  },
  exemptions: [],
  baseline: {
    unusedRuntimeParams: 0,
    unusedClientMessages: 0,
    invalidMessages: 0,
    exemptions: 0,
  },
  measure: async () => {
    const measured = emptyRuleMeasurements(CHECK);
    const audit = await auditConfigLiveness();
    for (const rule of ["unusedRuntimeParams", "unusedClientMessages"]) {
      for (const key of audit[rule])
        addHit(measured[rule], {
          file:
            rule === "unusedRuntimeParams" ? "shared/runtime-params.js" : "i18n/src/client/locales",
          message: key,
        });
    }
    for (const message of audit.invalidMessages)
      addHit(measured.invalidMessages, { file: "i18n/src/client/locales", message });
    return measured;
  },
});

await runCheckWhenMain(CHECK, import.meta.url);
