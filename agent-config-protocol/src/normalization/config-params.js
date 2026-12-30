/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { isPlainObject } from "../utils.js";
import { AgentConfigProtocolError, CONFIG_ERROR_CODE } from "../contract/errors.js";
import { createConfigIssue } from "../contract/issues.js";
import { parseConfigDocumentText } from "../contract/documents.js";
import { text } from "@noobot/shared/value";
import { listBuiltinConfigParams } from "./builtin-config-params.js";

export const MODEL_CONNECTION_FIELDS = Object.freeze(["api_key", "base_url"]);

export function pickModelConnection(provider) {
  return Object.fromEntries(
    MODEL_CONNECTION_FIELDS.filter((field) => Object.hasOwn(provider, field)).map((field) => [
      field,
      provider[field],
    ]),
  );
}

const endpointKeys = listBuiltinConfigParams()
  .filter(({ modelField }) => modelField === "base_url")
  .map(({ key }) => key);

const CONFIG_PARAM_KEY_PATTERN = /^[A-Z0-9_]+$/;

export function validateModelEndpoint(value) {
  if (!value) return;
  const url = URL.parse(value);
  if (!url || !["http:", "https:"].includes(url.protocol) || !url.hostname) {
    throw new AgentConfigProtocolError("Model endpoint must be an absolute HTTP(S) URL", {
      code: CONFIG_ERROR_CODE.INVALID_PARAM_DOCUMENT,
    });
  }
}

export function normalizeConfigParamKey(value = "") {
  return text(value).toUpperCase();
}

function normalizeConfigParamMap(input, { field, omitEmptyValues }) {
  if (!isPlainObject(input)) {
    throw new AgentConfigProtocolError(`config params ${field} must be an object`, {
      code: CONFIG_ERROR_CODE.INVALID_PARAM_DOCUMENT,
      details: createConfigIssue(CONFIG_ERROR_CODE.INVALID_PARAM_DOCUMENT, { field }),
    });
  }
  const normalized = {};
  const sourceKeys = new Map();
  for (const [rawKey, rawValue] of Object.entries(input)) {
    const key = normalizeConfigParamKey(rawKey);
    if (typeof rawValue !== "string") {
      throw new AgentConfigProtocolError(`config params ${field} entry must be a string`, {
        code: CONFIG_ERROR_CODE.INVALID_PARAM_DOCUMENT,
        details: createConfigIssue(CONFIG_ERROR_CODE.INVALID_PARAM_DOCUMENT, {
          field,
          key,
        }),
      });
    }
    const value = rawValue.trim();
    if (!CONFIG_PARAM_KEY_PATTERN.test(key)) {
      throw new AgentConfigProtocolError(`invalid config param key: ${rawKey}`, {
        code: CONFIG_ERROR_CODE.INVALID_PARAM_DOCUMENT,
        details: createConfigIssue(CONFIG_ERROR_CODE.INVALID_PARAM_DOCUMENT, {
          field,
          key: rawKey,
        }),
      });
    }
    if (sourceKeys.has(key) && sourceKeys.get(key) !== rawKey) {
      throw new AgentConfigProtocolError(`ambiguous config param key: ${key}`, {
        code: CONFIG_ERROR_CODE.INVALID_PARAM_DOCUMENT,
        details: createConfigIssue(CONFIG_ERROR_CODE.INVALID_PARAM_DOCUMENT, {
          field,
          key,
          sourceKeys: [sourceKeys.get(key), rawKey],
        }),
      });
    }
    sourceKeys.set(key, rawKey);
    if (omitEmptyValues && !value) continue;
    normalized[key] = value;
  }
  return normalized;
}

export function normalizeConfigParamValues(input = {}) {
  return normalizeConfigParamMap(input, { field: "values", omitEmptyValues: false });
}

function normalizeConfigParamDescriptions(input = {}) {
  return normalizeConfigParamMap(input, { field: "descriptions", omitEmptyValues: false });
}

export function normalizeConfigParamsDocument(document = {}) {
  if (!isPlainObject(document)) {
    throw new AgentConfigProtocolError("config params document must be an object", {
      code: CONFIG_ERROR_CODE.INVALID_PARAM_DOCUMENT,
      details: createConfigIssue(CONFIG_ERROR_CODE.INVALID_PARAM_DOCUMENT, { path: "$" }),
    });
  }
  const unknownFields = Object.keys(document).filter(
    (field) => field !== "values" && field !== "descriptions",
  );
  if (unknownFields.length) {
    throw new AgentConfigProtocolError(
      `unknown config params document field: ${unknownFields[0]}`,
      {
        code: CONFIG_ERROR_CODE.INVALID_PARAM_DOCUMENT,
        details: createConfigIssue(CONFIG_ERROR_CODE.INVALID_PARAM_DOCUMENT, {
          fields: unknownFields,
        }),
      },
    );
  }
  const values = normalizeConfigParamValues(
    Object.hasOwn(document, "values") ? document.values : {},
  );
  const descriptions = normalizeConfigParamDescriptions(
    Object.hasOwn(document, "descriptions") ? document.descriptions : {},
  );
  for (const key of Object.keys(values)) {
    if (!Object.prototype.hasOwnProperty.call(descriptions, key)) descriptions[key] = "";
  }
  return { values, descriptions };
}

export function applyConfigParamsUpdate(current, { values, descriptions }) {
  const next = normalizeConfigParamsDocument({
    values: values === undefined ? current.values : values,
    descriptions: descriptions === undefined ? current.descriptions : descriptions,
  });
  for (const key of endpointKeys) {
    if (next.values[key] !== current.values[key]) validateModelEndpoint(next.values[key]);
  }
  return next;
}

export function parseConfigParamsDocumentText(source) {
  return normalizeConfigParamsDocument(parseConfigDocumentText(source));
}

export function mergeConfigParamLayers(...layers) {
  return Object.assign(
    {},
    ...layers.map((layer) =>
      Object.fromEntries(
        Object.entries(normalizeConfigParamValues(layer)).filter(([, value]) => Boolean(value)),
      ),
    ),
  );
}

function normalizeExplicitConfigParamKeys(keys = []) {
  const normalizedKeys = (Array.isArray(keys) ? keys : []).map(normalizeConfigParamKey);
  for (const key of normalizedKeys) {
    if (!CONFIG_PARAM_KEY_PATTERN.test(key)) {
      throw new AgentConfigProtocolError(`invalid config param key: ${key}`, {
        code: CONFIG_ERROR_CODE.INVALID_PARAM_DOCUMENT,
        details: createConfigIssue(CONFIG_ERROR_CODE.INVALID_PARAM_DOCUMENT, {
          field: "keys",
          key,
        }),
      });
    }
  }
  return Array.from(new Set(normalizedKeys));
}

export function synchronizeConfigParamsDocument({ document = {}, keys = [] } = {}) {
  const normalizedDocument = normalizeConfigParamsDocument(document);
  const authoritativeKeys = normalizeExplicitConfigParamKeys(keys).sort((left, right) =>
    left.localeCompare(right),
  );
  const knownKeys = new Set([
    ...Object.keys(normalizedDocument.values),
    ...Object.keys(normalizedDocument.descriptions),
  ]);
  const outputKeys = [...new Set([...authoritativeKeys, ...knownKeys])].sort((left, right) =>
    left.localeCompare(right),
  );
  return {
    values: Object.fromEntries(
      outputKeys.map((key) => [key, normalizedDocument.values[key] || ""]),
    ),
    descriptions: Object.fromEntries(
      outputKeys.map((key) => [key, normalizedDocument.descriptions[key] || ""]),
    ),
  };
}

export function buildConfigParamCatalog({
  keys = [],
  descriptions = {},
  values = {},
  extraKeys = [],
} = {}) {
  const document = normalizeConfigParamsDocument({ values, descriptions });
  const explicitKeys = normalizeExplicitConfigParamKeys([
    ...(Array.isArray(keys) ? keys : []),
    ...(Array.isArray(extraKeys) ? extraKeys : []),
  ]);
  return Array.from(
    new Set([
      ...explicitKeys,
      ...Object.keys(document.values),
      ...Object.keys(document.descriptions),
    ]),
  )
    .sort((left, right) => left.localeCompare(right))
    .map((key) => ({ key, description: document.descriptions[key] || "" }));
}
