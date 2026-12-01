/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import definitions from "./builtin-config-params.json" with { type: "json" };

function modelParam(key, supplier, modelField, defaultValue = "") {
  const descriptions = Object.fromEntries(
    Object.entries(definitions.model.descriptions[modelField]).map(([language, template]) => [
      language,
      template.replaceAll("{supplier}", supplier).replaceAll("{defaultValue}", defaultValue),
    ]),
  );
  return { key, builtin: true, group: "model", supplier, modelField, defaultValue, descriptions };
}

export function listBuiltinConfigParams() {
  return [
    ...Object.values(definitions.model.suppliers).flatMap(({ supplier, apiKey, addresses }) => [
      modelParam(apiKey, supplier, "api_key"),
      ...Object.entries(addresses).map(([key, value]) =>
        modelParam(key, supplier, "base_url", value),
      ),
    ]),
    ...Object.entries(definitions.general).map(([key, descriptions]) => ({
      key,
      builtin: true,
      group: "general",
      descriptions: { ...descriptions },
    })),
  ];
}

const defaults = new Map(
  listBuiltinConfigParams()
    .filter((item) => item.defaultValue)
    .map((item) => [item.key, item.defaultValue]),
);

export function getBuiltinConfigParamDefault(key) {
  return defaults.get(key);
}
