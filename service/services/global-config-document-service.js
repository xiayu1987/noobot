/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createHash } from "node:crypto";
import {
  requireConfigDocument,
  toPersistedConfigDocument,
  CONFIG_PATH_REPRESENTATION,
  diagnoseConfigDocument,
  resolveToolBindingSettings,
} from "@noobot/agent-config-protocol";
import { BUILTIN_TOOL_IDS } from "noobot-agent/tools";

function versionOf(document) {
  return createHash("sha256").update(JSON.stringify(document)).digest("hex");
}

function invalidInput(message, code = "INVALID_GLOBAL_CONFIG") {
  return Object.assign(new Error(message), { statusCode: 400, code });
}

export function createGlobalConfigDocumentService({ source, builder, readWorkspaceConfigParams }) {
  let pending = Promise.resolve();

  async function read() {
    const document = requireConfigDocument(await source.loadRawConfig());
    return {
      document: toPersistedConfigDocument(document),
      version: versionOf(document),
      filePath: source.getResolvedPath(),
      declarations: { toolBindings: { toolIds: BUILTIN_TOOL_IDS, bindings: {} } },
    };
  }

  async function saveDocument({ document, version } = {}) {
    try {
      requireConfigDocument(document);
      document = toPersistedConfigDocument(document);
    } catch (error) {
      throw invalidInput(error.message);
    }
    if (typeof version !== "string" || !version) {
      throw invalidInput("A global config document version is required");
    }
    const current = await read();
    if (version !== current.version) {
      throw Object.assign(new Error("Global config changed; reload before saving"), {
        statusCode: 409,
        code: "GLOBAL_CONFIG_CONFLICT",
      });
    }
    const { values } = await readWorkspaceConfigParams({ createIfMissing: false });
    try {
      resolveToolBindingSettings(current.declarations.toolBindings, document.tools?.bindings);
      const built = await builder.build({
        document,
        configParams: values,
        requirePartitionStorage: true,
      });
      const issues = diagnoseConfigDocument(built.resolvedConfig, {
        representation: CONFIG_PATH_REPRESENTATION.RUNTIME,
      });
      if (issues.length)
        throw invalidInput(issues.map((issue) => `${issue.path}: ${issue.code}`).join("; "));
    } catch (error) {
      if (error.statusCode) throw error;
      throw invalidInput(error.message);
    }
    const latest = await read();
    if (current.version !== latest.version) {
      throw Object.assign(new Error("Global config changed; reload before saving"), {
        statusCode: 409,
        code: "GLOBAL_CONFIG_CONFLICT",
      });
    }
    await source.saveRawConfig(document);
    return { ...current, document, version: versionOf(document), restartRequired: true };
  }

  function save(input) {
    const result = pending.then(() => saveDocument(input));
    pending = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  return { read, save };
}
