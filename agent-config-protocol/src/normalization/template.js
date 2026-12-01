/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { isPlainObject } from "../utils.js";
import { normalizeConfigParamKey } from "./config-params.js";
import { AgentConfigProtocolError, CONFIG_ERROR_CODE } from "../contract/errors.js";
import { isFunction } from "@noobot/shared/value";
import { getBuiltinConfigParamDefault } from "./builtin-config-params.js";

export const UNRESOLVED_TEMPLATE_POLICY = Object.freeze({
  EMPTY: "empty",
  PRESERVE: "preserve",
  ERROR: "error",
});

export function collectConfigTemplateKeys(...documents) {
  const keys = new Set();
  const collect = (value) => {
    if (typeof value === "string") {
      for (const match of value.matchAll(/\$\{([A-Z0-9_]+)\}/g)) keys.add(match[1]);
      return;
    }
    if (Array.isArray(value)) {
      value.forEach(collect);
      return;
    }
    if (isPlainObject(value)) Object.values(value).forEach(collect);
  };
  documents.forEach(collect);
  return Array.from(keys).sort((left, right) => left.localeCompare(right));
}

export function createConfigValueLookup(...sources) {
  const normalizedSources = sources.map((source) => {
    const values = isPlainObject(source) ? source : {};
    return new Map(
      Object.entries(values).map(([key, value]) => [normalizeConfigParamKey(key), value]),
    );
  });
  return (key) => {
    const normalizedKey = normalizeConfigParamKey(key);
    for (const source of normalizedSources) {
      const value = source.get(normalizedKey);
      if (value !== undefined && value !== null && String(value) !== "") return String(value);
    }
    return getBuiltinConfigParamDefault(normalizedKey);
  };
}

export function resolveConfigTemplates(
  input,
  { lookup, unresolved = UNRESOLVED_TEMPLATE_POLICY.EMPTY } = {},
) {
  if (!isFunction(lookup)) throw new TypeError("config template lookup is required");
  if (!Object.values(UNRESOLVED_TEMPLATE_POLICY).includes(unresolved)) {
    throw new TypeError(`unsupported unresolved config template policy: ${unresolved}`);
  }
  const resolve = (value) => {
    if (typeof value === "string") {
      return value.replace(/\$\{([A-Z0-9_]+)\}/g, (token, key) => {
        const resolved = lookup(key);
        if (resolved !== undefined) return String(resolved);
        if (unresolved === UNRESOLVED_TEMPLATE_POLICY.PRESERVE) return token;
        if (unresolved === UNRESOLVED_TEMPLATE_POLICY.EMPTY) return "";
        throw new AgentConfigProtocolError(`unresolved config template: ${key}`, {
          code: CONFIG_ERROR_CODE.UNRESOLVED_TEMPLATE,
          details: { key },
        });
      });
    }
    if (Array.isArray(value)) return value.map(resolve);
    if (isPlainObject(value)) {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolve(item)]));
    }
    return value;
  };
  return resolve(input);
}
