/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { readFile } from "node:fs/promises";
import { filePath as path } from "@noobot/path-resolver";
import { isPlainObject } from "@noobot/shared/value";
import { recoverableToolError } from "../../shared/errors/index.js";
import {
  AgentConfigProtocolError,
  createConfigValueLookup,
  mergeConfigParamLayers,
  MODEL_CONNECTION_FIELDS,
  normalizeConfigParamsDocument,
  parseConfigParamsDocumentText,
  parseConfigDocumentText,
  pickModelConnection,
  resolveConfigTemplates,
  sanitizeUserConfig,
  validateModelEndpoint,
} from "@noobot/agent-config-protocol";
import { ERROR_CODE } from "../../shared/errors/constants.js";

async function readOptionalText(filePath) {
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

function parseParamsDocument(rawText, documentName) {
  if (rawText === null) return normalizeConfigParamsDocument({});
  try {
    return parseConfigParamsDocumentText(rawText);
  } catch (error) {
    if (!(error instanceof AgentConfigProtocolError)) throw error;
    throw recoverableToolError(`${documentName} parse failed: ${error.message}`, {
      code: ERROR_CODE.RECOVERABLE_INVALID_USER_CONFIG,
    });
  }
}

export class ConfigService {
  #systemConfigParams;
  #readActiveConfig;
  #bindings = new WeakMap();
  #userChanges = new Map();

  globalConfigFor(userConfig) {
    if (!this.#readActiveConfig) return undefined;
    const binding = this.#bindings.get(userConfig);
    if (!binding) throw new TypeError("Turn requires its loaded user config");
    return binding.globalConfig;
  }

  publishUserParams(basePath, values, revision) {
    this.#userChanges.set(path.resolve(basePath), {
      values: Object.freeze({ ...values }),
      revision,
    });
  }

  constructor({ env = process.env, systemConfigParams, readActiveConfig } = {}) {
    if (!isPlainObject(systemConfigParams)) {
      throw new TypeError("ConfigService requires the active system configuration parameters");
    }
    this.#systemConfigParams = systemConfigParams;
    this.env = env;
    this.#readActiveConfig = readActiveConfig;
  }

  async loadUserConfig(basePath) {
    const key = path.resolve(basePath);
    const prior = this.#userChanges.get(key);
    const [rawText, userConfigParamsRawText] = await Promise.all([
      readFile(path.join(basePath, "config.json"), "utf8"),
      readOptionalText(path.join(basePath, "config-params.json")),
    ]);
    let raw = {};
    try {
      raw = parseConfigDocumentText(rawText);
    } catch (error) {
      if (!(error instanceof AgentConfigProtocolError)) throw error;
      throw recoverableToolError(`config.json parse failed: ${error.message}`, {
        code: ERROR_CODE.RECOVERABLE_INVALID_USER_CONFIG,
      });
    }

    const userConfigParams = parseParamsDocument(
      userConfigParamsRawText,
      "user config-params.json",
    );
    const change = this.#userChanges.get(key);
    const params = change && change !== prior ? change.values : userConfigParams.values;
    const snapshot = this.#readActiveConfig?.();
    const systemParams = this.#readActiveConfig ? snapshot.values : this.#systemConfigParams;
    const mergedConfigParams = mergeConfigParamLayers(systemParams, params);
    const resolvedRaw = resolveConfigTemplates(raw, {
      lookup: createConfigValueLookup(mergedConfigParams, this.env),
    });
    const user = sanitizeUserConfig(resolvedRaw);
    if (!snapshot) return user;
    this.#bindings.set(user, {
      templates: user.providers && sanitizeUserConfig(raw).providers,
      params,
      key,
      change,
      globalConfig: snapshot.globalConfig,
    });
    if (user.providers && snapshot.modelRevision !== snapshot.revision) {
      for (const [alias, provider] of Object.entries(user.providers)) {
        Object.assign(provider, this.#userConnection(snapshot, user, alias));
      }
    }
    return user;
  }

  #userConnection(snapshot, userConfig, alias) {
    if (!userConfig?.providers?.[alias]) return {};
    const binding = this.#bindings.get(userConfig);
    const template = binding?.templates?.[alias];
    if (!template) throw new TypeError("Model provider requires its loaded user config");
    const connection = pickModelConnection(template);
    const change = this.#userChanges.get(binding.key);
    const values = mergeConfigParamLayers(
      snapshot.modelValues,
      change && change !== binding.change ? change.values : binding.params,
    );
    return resolveConfigTemplates(connection, {
      lookup: createConfigValueLookup(values, this.env),
    });
  }

  resolveModelConnection(spec, userConfig) {
    const snapshot = this.#readActiveConfig?.();
    if (!snapshot || !spec.alias) return null;
    const global = snapshot.globalConfig.providers?.[spec.alias];
    const user = this.#userConnection(snapshot, userConfig, spec.alias);
    if (!global && !userConfig?.providers?.[spec.alias]) return null;
    const model = { ...spec };
    for (const field of MODEL_CONNECTION_FIELDS) {
      if (Object.hasOwn(user, field)) model[field] = user[field];
      else if (global && Object.hasOwn(global, field)) model[field] = global[field];
      else delete model[field];
    }
    const binding = userConfig?.providers?.[spec.alias] && this.#bindings.get(userConfig);
    const userRevision = binding && this.#userChanges.get(binding.key)?.revision;
    if (model.base_url !== spec.base_url) validateModelEndpoint(model.base_url);
    return { model, revision: snapshot.modelRevision, userRevision };
  }
}
