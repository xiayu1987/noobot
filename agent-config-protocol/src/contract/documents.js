/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isPlainObject } from "../utils.js";
import { AgentConfigProtocolError, CONFIG_ERROR_CODE } from "./errors.js";
import { createConfigIssue } from "./issues.js";

export const GLOBAL_CONFIG_DOCUMENT_API = "/internal/admin/global-config";
export const CONFIG_PARAMS_API = "/internal/config-params";
export const CONFIG_PARAMS_CATALOG_API = `${CONFIG_PARAMS_API}/catalog`;
export const SYSTEM_CONFIG_PARAMS_ACTIVATION_API = `${CONFIG_PARAMS_API}/activation`;
export const SYSTEM_CONFIG_PARAMS_REVISION_CONFLICT = "SYSTEM_CONFIG_PARAMS_REVISION_CONFLICT";

export const SYSTEM_CONFIG_PARAMS_ACTIVATION = Object.freeze({
  PENDING: "pending",
  APPLIED: "applied",
  FAILED: "failed",
  RETIREMENT_FAILED: "retirement_failed",
});

const activationStates = new Set(Object.values(SYSTEM_CONFIG_PARAMS_ACTIVATION));

export function requireSystemConfigParamsRevision(revision) {
  if (typeof revision !== "string" || !revision.trim()) {
    throw new AgentConfigProtocolError("A system parameter revision is required", {
      code: CONFIG_ERROR_CODE.INVALID_PARAM_DOCUMENT,
    });
  }
  return revision;
}

export function requireSystemConfigParamsActivation({
  revision,
  state,
  modelRevision,
  activeRevision,
}) {
  requireSystemConfigParamsRevision(revision);
  if (!activationStates.has(state))
    throw new TypeError("Invalid system parameter activation state");
  return {
    revision,
    state,
    modelRevision: requireSystemConfigParamsRevision(modelRevision),
    activeRevision: requireSystemConfigParamsRevision(activeRevision),
  };
}

export function createConfigParamsSnapshot({ scope, userId, payload, revision }) {
  return {
    scope,
    userId,
    ...(scope === "system" ? { revision } : {}),
    values: payload.values,
    descriptions: payload.descriptions,
  };
}

export function requireConfigDocument(document) {
  if (!isPlainObject(document)) {
    throw new AgentConfigProtocolError("config document root must be an object", {
      details: createConfigIssue(CONFIG_ERROR_CODE.INVALID_DOCUMENT, { path: "$" }),
    });
  }
  return document;
}

export function parseConfigDocumentText(source) {
  if (typeof source !== "string") throw new TypeError("config source must be text");
  let document;
  try {
    document = JSON.parse(source);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new AgentConfigProtocolError("config document contains invalid JSON", {
      details: createConfigIssue(CONFIG_ERROR_CODE.INVALID_DOCUMENT, { path: "$" }),
    });
  }
  return requireConfigDocument(document);
}

export function createConfigBuildResult({
  rawConfig = {},
  persistedConfig = rawConfig,
  resolvedConfig = {},
  metadata = {},
} = {}) {
  if (
    !isPlainObject(rawConfig) ||
    !isPlainObject(persistedConfig) ||
    !isPlainObject(resolvedConfig)
  ) {
    throw new TypeError("config build documents must be objects");
  }
  if (
    Object.prototype.hasOwnProperty.call(rawConfig, "configParams") ||
    Object.prototype.hasOwnProperty.call(persistedConfig, "configParams") ||
    Object.prototype.hasOwnProperty.call(resolvedConfig, "configParams")
  ) {
    throw new TypeError(
      "configParams must be supplied through resolution context, not config documents",
    );
  }
  return {
    rawConfig,
    persistedConfig,
    resolvedConfig,
    metadata: {
      ...metadata,
      migrations: [...(Array.isArray(metadata.migrations) ? metadata.migrations : [])],
      warnings: [...(Array.isArray(metadata.warnings) ? metadata.warnings : [])],
    },
  };
}
