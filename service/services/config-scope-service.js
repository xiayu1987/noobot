/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { text } from "@noobot/shared/value";
import { applyConfigParamsUpdate, createConfigParamsSnapshot } from "@noobot/agent-config-protocol";

export function createConfigScopeService({
  runBotOperation,
  runConfigWrite,
  readSystemConfigParams,
  readUserConfigParams,
  saveSystemConfigParams,
  writeUserConfigParams,
  collectConfigTemplateKeys,
  collectUserConfigTemplateKeys,
  buildConfigParamCatalog,
  translateText,
} = {}) {
  function resolveConfigParamScope(req = {}) {
    const scope = String(req.query?.scope || req.body?.scope || "user")
      .trim()
      .toLowerCase();
    return scope === "system" ? "system" : "user";
  }

  async function readScopedConfigParams({ req, createIfMissing = true } = {}) {
    const scope = resolveConfigParamScope(req);
    if (scope === "system") {
      return { scope, userId: "", ...readSystemConfigParams() };
    }
    const userId = text(req?.auth?.userId);
    if (!userId) {
      const error = new Error(translateText("auth.missingUserAuth", req?.locale));
      error.statusCode = 400;
      throw error;
    }
    const read = () => readUserConfigParams({ userId, createIfMissing });
    const payload = await (createIfMissing ? runConfigWrite(read) : read());
    return { scope, userId, payload };
  }

  async function writeScopedConfigParams({ req, values, descriptions, revision }) {
    const update = { values, descriptions };
    if (resolveConfigParamScope(req) === "system") {
      const saved = await saveSystemConfigParams({ ...update, revision });
      return { scope: "system", userId: "", ...saved };
    }
    return runConfigWrite(() => runBotOperation(() => updateUserParams(req, update)));
  }

  async function updateUserParams(req, update) {
    const {
      scope,
      userId,
      payload: existingPayload,
    } = await readScopedConfigParams({
      req,
      createIfMissing: false,
    });
    let nextPayload;
    try {
      nextPayload = applyConfigParamsUpdate(existingPayload, update);
    } catch (error) {
      error.statusCode = 400;
      throw error;
    }
    const payload = await writeUserConfigParams({ userId, input: nextPayload });
    return { scope, userId, payload };
  }

  async function buildScopedConfigParamsResponse(selection) {
    const snapshot = createConfigParamsSnapshot(selection);
    const { scope, userId, descriptions, values } = snapshot;
    const keys =
      scope === "system"
        ? await collectConfigTemplateKeys()
        : await collectUserConfigTemplateKeys(userId);
    const catalog = buildConfigParamCatalog({
      keys,
      descriptions,
      values,
    });
    return {
      ...snapshot,
      keys,
      catalog,
    };
  }

  return {
    resolveConfigParamScope,
    readScopedConfigParams,
    writeScopedConfigParams,
    buildScopedConfigParamsResponse,
  };
}
