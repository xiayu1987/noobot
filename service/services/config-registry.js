/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isDeepStrictEqual } from "node:util";
import { deepFreeze } from "@noobot/shared/deep-freeze";
import {
  collectConfigTemplateKeys,
  listBuiltinConfigParams,
  MODEL_CONNECTION_FIELDS,
  pickModelConnection,
  validateModelEndpoint,
} from "@noobot/agent-config-protocol";

const connectionKeys = new Set(
  listBuiltinConfigParams()
    .filter(({ group }) => group === "model")
    .map(({ key }) => key),
);

const turnSnapshotSections = new Set([
  "defaultProvider",
  "scenarios",
  "plugins",
  "mcpServers",
  "tools",
  "multimodal",
]);
function infrastructure({ providers = {}, ...rest }) {
  for (const section of turnSnapshotSections) delete rest[section];
  return {
    ...rest,
    providers: Object.fromEntries(
      Object.entries(providers).map(([alias, provider]) => {
        const copy = { ...provider };
        for (const field of MODEL_CONNECTION_FIELDS) delete copy[field];
        return [alias, copy];
      }),
    ),
  };
}

function overlayConnections(current, next) {
  const providers = Object.fromEntries(
    Object.entries(current.providers ?? {}).map(([alias, provider]) => {
      const copy = { ...provider };
      for (const key of MODEL_CONNECTION_FIELDS) {
        if (Object.hasOwn(next.providers[alias], key)) copy[key] = next.providers[alias][key];
        else delete copy[key];
      }
      return [alias, copy];
    }),
  );
  return { ...current, providers };
}

export function createConfigRegistry(config, values, revision) {
  let active = deepFreeze({
    globalConfig: config.resolvedConfig,
    values,
    modelValues: values,
    revision,
    modelRevision: revision,
  });
  const templates = config.rawConfig;
  const modelKeys = new Set([
    ...connectionKeys,
    ...collectConfigTemplateKeys(Object.values(templates.providers ?? {}).map(pickModelConnection)),
  ]);
  const turnKeys = new Set(
    collectConfigTemplateKeys([...turnSnapshotSections].map((key) => templates[key])),
  );
  const otherKeys = new Set(collectConfigTemplateKeys(infrastructure(templates)));
  function plan(next, params, version) {
    const changed = [...new Set([...Object.keys(active.values), ...Object.keys(params)])].filter(
      (key) => (active.values[key] ?? "") !== (params[key] ?? ""),
    );
    for (const [alias, provider] of Object.entries(next.resolvedConfig.providers ?? {})) {
      if (provider.base_url !== active.globalConfig.providers?.[alias]?.base_url)
        validateModelEndpoint(provider.base_url);
    }
    const hot =
      changed.every((key) => (modelKeys.has(key) || turnKeys.has(key)) && !otherKeys.has(key)) &&
      isDeepStrictEqual(infrastructure(active.globalConfig), infrastructure(next.resolvedConfig));
    if (hot)
      return deepFreeze({
        globalConfig: next.resolvedConfig,
        values: params,
        modelValues: params,
        revision: version,
        modelRevision: version,
      });
    const touchesModel = [
      ...new Set([...Object.keys(active.modelValues), ...Object.keys(params)]),
    ].some((key) => modelKeys.has(key) && (active.modelValues[key] ?? "") !== (params[key] ?? ""));
    if (!touchesModel && active.revision === active.modelRevision) return null;
    if (
      !isDeepStrictEqual(
        infrastructure({ providers: active.globalConfig.providers }),
        infrastructure({ providers: next.resolvedConfig.providers }),
      )
    )
      return null;
    return deepFreeze({
      ...active,
      modelValues: params,
      modelRevision: version,
      globalConfig: overlayConnections(active.globalConfig, next.resolvedConfig),
    });
  }
  return Object.freeze({
    current: () => active,
    plan,
    publish(snapshot) {
      active = snapshot;
    },
  });
}
