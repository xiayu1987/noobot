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
  normalizeConfigParamsDocument,
  parseConfigParamsDocumentText,
  parseConfigDocumentText,
  resolveConfigTemplates,
  sanitizeUserConfig,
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

  constructor({ env = process.env, systemConfigParams } = {}) {
    if (!isPlainObject(systemConfigParams)) {
      throw new TypeError("ConfigService requires the active system configuration parameters");
    }
    this.#systemConfigParams = systemConfigParams;
    this.env = env;
  }

  async loadUserConfig(basePath) {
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
    const mergedConfigParams = mergeConfigParamLayers(
      this.#systemConfigParams,
      userConfigParams.values,
    );
    const resolvedRaw = resolveConfigTemplates(raw, {
      lookup: createConfigValueLookup(mergedConfigParams, this.env),
    });
    return sanitizeUserConfig(resolvedRaw);
  }
}
